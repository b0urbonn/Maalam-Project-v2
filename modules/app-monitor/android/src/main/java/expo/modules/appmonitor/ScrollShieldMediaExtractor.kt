package expo.modules.appmonitor

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.AudioFormat
import android.media.ExifInterface
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Base64
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread
import kotlin.math.abs
import kotlin.math.ln
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * Native multimodal signal extractor for ScrollShield's 2-stage TFLite cascade:
 *  - Decodes images and video clips into 192x192 RGB24 frames (exact training layout)
 *  - Runs bundled Google ML Kit Text Recognition v2 on frames/images (EN + Tagalog/Taglish + URLs)
 *  - Decodes audio tracks to 16 kHz mono PCM and transcribes them with Maalam's speech model,
 *    or the phone's offline recognizer when the model is not installed (API 33+)
 *  - Extracts rule-based acoustic voice-synthesis hints
 */
object ScrollShieldMediaExtractor {
  private const val IMG_SIZE = 192
  private const val CLIP_LEN = 4
  private const val FRAME_BYTES = IMG_SIZE * IMG_SIZE * 3
  private const val MAX_AUDIO_SECONDS = 60
  private const val PHONE_RECOGNIZER_SECONDS = 16

  private val URL_REGEX = Regex(
    """(?i)\b(?:https?://[^\s"'<>]+|www\.[^\s"'<>]+|[a-z0-9][a-z0-9-]{1,61}\.(?:com|net|org|ph|gov|edu|io|co|me|app|dev|top|xyz|info|site|online|vip|link|click|shop|live|win|bet|cc|tk|ml|ga|cf)(?:/[^\s"'<>]*)?)"""
  )

  private val textRecognizer by lazy {
    TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
  }

  private fun resolveSafeFile(context: Context, uri: String, maxBytes: Long): File {
    val rawPath = if (uri.startsWith("file:")) {
      Uri.parse(uri).path ?: error("Invalid media URI.")
    } else {
      uri
    }
    val file = File(rawPath).canonicalFile
    val cacheRoot = context.cacheDir.canonicalFile.path + File.separator
    val filesRoot = context.filesDir.canonicalFile.path + File.separator
    require(file.path.startsWith(cacheRoot) || file.path.startsWith(filesRoot)) {
      "Media file must reside in private app storage."
    }
    require(file.isFile) { "Media file is missing." }
    require(file.length() <= maxBytes) { "Media file exceeds size limit." }
    return file
  }

  fun extractUrls(text: String): List<String> {
    if (text.isBlank()) return emptyList()
    return URL_REGEX.findAll(text)
      .map { it.value.trimEnd('.', ',', ';', ')', ']', '!', '?') }
      .filter { it.length >= 5 }
      .distinct()
      .take(8)
      .toList()
  }

  private fun bitmapToRgb192(source: Bitmap): ByteArray {
    val scaled = if (source.width == IMG_SIZE && source.height == IMG_SIZE) {
      source
    } else {
      Bitmap.createScaledBitmap(source, IMG_SIZE, IMG_SIZE, true)
    }
    val pixels = IntArray(IMG_SIZE * IMG_SIZE)
    scaled.getPixels(pixels, 0, IMG_SIZE, 0, 0, IMG_SIZE, IMG_SIZE)
    if (scaled !== source) scaled.recycle()

    val rgb = ByteArray(FRAME_BYTES)
    var outIdx = 0
    for (px in pixels) {
      rgb[outIdx++] = ((px shr 16) and 0xFF).toByte()
      rgb[outIdx++] = ((px shr 8) and 0xFF).toByte()
      rgb[outIdx++] = (px and 0xFF).toByte()
    }
    return rgb
  }

  private fun buildTallScrollClipRgb(source: Bitmap): ByteArray? {
    val w = source.width
    val h = source.height
    if (w <= 0 || h <= (w * 0.72f).toInt()) return null
    val winH = maxOf(64, (h * 0.72f).toInt()).coerceAtMost(h)
    val maxY = maxOf(0, h - winH)
    if (maxY == 0) return null

    val clip = ByteArray(CLIP_LEN * FRAME_BYTES)
    for (t in 0 until CLIP_LEN) {
      val y = ((maxY.toLong() * t) / (CLIP_LEN - 1)).toInt().coerceIn(0, maxY)
      val windowBmp = Bitmap.createBitmap(source, 0, y, w, winH)
      val frameRgb = try {
        bitmapToRgb192(windowBmp)
      } finally {
        if (windowBmp !== source) windowBmp.recycle()
      }
      System.arraycopy(frameRgb, 0, clip, t * FRAME_BYTES, FRAME_BYTES)
    }
    return clip
  }

  private fun applyExifRotation(file: File, bitmap: Bitmap): Bitmap {
    val degrees = runCatching {
      when (ExifInterface(file.absolutePath).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
        ExifInterface.ORIENTATION_ROTATE_90 -> 90f
        ExifInterface.ORIENTATION_ROTATE_180 -> 180f
        ExifInterface.ORIENTATION_ROTATE_270 -> 270f
        else -> 0f
      }
    }.getOrDefault(0f)
    if (degrees == 0f) return bitmap
    val matrix = Matrix().apply { postRotate(degrees) }
    val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
    if (rotated !== bitmap) bitmap.recycle()
    return rotated
  }

  private fun decodeBoundedBitmap(file: File, maxPixels: Long = 2_000_000L): Bitmap {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.absolutePath, bounds)
    require(bounds.outWidth > 0 && bounds.outHeight > 0) { "Image could not be decoded." }

    var sampleSize = 1
    while ((bounds.outWidth / sampleSize).toLong() * (bounds.outHeight / sampleSize).toLong() > maxPixels) {
      sampleSize *= 2
    }
    val decodeOpts = BitmapFactory.Options().apply {
      inSampleSize = sampleSize
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    val raw = requireNotNull(BitmapFactory.decodeFile(file.absolutePath, decodeOpts)) {
      "Image could not be decoded."
    }
    return applyExifRotation(file, raw)
  }

  private fun runOcrOnBitmap(bitmap: Bitmap): String = runOcrBlocksOnBitmap(bitmap).first

  /** Returns OCR text plus per-block normalized bounds (0..1 of the source
   *  bitmap) so JS can localize which on-screen text triggered a finding. */
  private fun runOcrBlocksOnBitmap(bitmap: Bitmap): Pair<String, List<Map<String, Any>>> {
    return runCatching {
      val longEdge = maxOf(bitmap.width, bitmap.height)
      val ocrBmp = if (longEdge > 1280) {
        val scale = 1280f / longEdge
        Bitmap.createScaledBitmap(
          bitmap,
          (bitmap.width * scale).roundToInt().coerceAtLeast(1),
          (bitmap.height * scale).roundToInt().coerceAtLeast(1),
          true
        )
      } else {
        bitmap
      }
      try {
        val input = InputImage.fromBitmap(ocrBmp, 0)
        val result = Tasks.await(textRecognizer.process(input), 6, TimeUnit.SECONDS)
        val blocks = result.textBlocks.mapNotNull { block ->
          val box = block.boundingBox ?: return@mapNotNull null
          mapOf(
            "text" to block.text,
            "x" to (box.left.toFloat() / ocrBmp.width),
            "y" to (box.top.toFloat() / ocrBmp.height),
            "width" to (box.width().toFloat() / ocrBmp.width),
            "height" to (box.height().toFloat() / ocrBmp.height)
          )
        }
        (result.text?.trim().orEmpty()) to blocks
      } finally {
        if (ocrBmp !== bitmap) ocrBmp.recycle()
      }
    }.getOrDefault("" to emptyList())
  }

  fun extractImageSignals(context: Context, uri: String, includeOcr: Boolean): Map<String, Any?> {
    val file = resolveSafeFile(context, uri, 20L * 1024 * 1024)
    val bitmap = decodeBoundedBitmap(file)
    try {
      val width = bitmap.width
      val height = bitmap.height
      val rgbBytes = bitmapToRgb192(bitmap)
      val scrollClip = buildTallScrollClipRgb(bitmap)
      val ocrBlocks = if (includeOcr) runOcrBlocksOnBitmap(bitmap).second else emptyList()
      val ocrText = if (includeOcr) runOcrOnBitmap(bitmap) else ""
      val urls = extractUrls(ocrText)
      return mapOf(
        "rgbBase64" to Base64.encodeToString(rgbBytes, Base64.NO_WRAP),
        "scrollClipBase64" to scrollClip?.let { Base64.encodeToString(it, Base64.NO_WRAP) },
        "ocrText" to ocrText,
        "ocrBlocks" to ocrBlocks,
        "urls" to urls,
        "width" to width,
        "height" to height
      )
    } finally {
      bitmap.recycle()
    }
  }

  /** Live screen frames only: crops each frame to its video area, then resizes it
   *  to 192x192 RGB. Returns one base64 frame per URI; repeats are decoded once. */
  fun extractLiveFrames(context: Context, uris: List<String>): List<String> {
    val decoded = HashMap<String, String>()
    return uris.take(CLIP_LEN).map { uri ->
      decoded.getOrPut(uri) {
        val bitmap = decodeBoundedBitmap(resolveSafeFile(context, uri, 20L * 1024 * 1024))
        try {
          val crop = liveFrameCrop(bitmap.width, bitmap.height)
          val area = Bitmap.createBitmap(bitmap, crop.x, crop.y, crop.side, crop.side)
          try {
            Base64.encodeToString(bitmapToRgb192(area), Base64.NO_WRAP)
          } finally {
            if (area !== bitmap) area.recycle()
          }
        } finally {
          bitmap.recycle()
        }
      }
    }
  }

  fun extractVideoSignals(context: Context, uri: String): Map<String, Any?> {
    val file = resolveSafeFile(context, uri, 85L * 1024 * 1024)
    val retriever = MediaMetadataRetriever()
    val clipsBase64 = mutableListOf<String>()
    val ocrSnippets = LinkedHashSet<String>()
    var durationMs = 0L

    try {
      retriever.setDataSource(file.absolutePath)
      durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
        ?.toLongOrNull()?.coerceAtLeast(0L) ?: 0L

      val effectiveDurationUs = (if (durationMs > 0) durationMs * 1000L else 4_000_000L)
        .coerceAtLeast(400_000L)

      // Match training window (first 5s at 4 frames) + second window for longer clips (>6s)
      val windowsUs = mutableListOf<LongArray>()
      val firstSpanUs = minOf(effectiveDurationUs, 5_000_000L)
      windowsUs.add(LongArray(CLIP_LEN) { i -> (firstSpanUs * i) / CLIP_LEN.coerceAtLeast(1) })
      if (effectiveDurationUs > 6_500_000L) {
        val midStartUs = effectiveDurationUs / 2
        val midSpanUs = minOf(effectiveDurationUs - midStartUs, 5_000_000L)
        windowsUs.add(LongArray(CLIP_LEN) { i -> midStartUs + (midSpanUs * i) / CLIP_LEN })
      }

      for ((wIdx, timestamps) in windowsUs.withIndex()) {
        val clipBytes = ByteArray(CLIP_LEN * FRAME_BYTES)
        var lastValidRgb: ByteArray? = null

        for ((fIdx, tsUs) in timestamps.withIndex()) {
          val frameBmp = extractVideoFrame(retriever, tsUs)
          if (frameBmp != null) {
            try {
              // Run OCR on the first & middle frame of the primary clip to catch burned-in captions/URLs
              if (wIdx == 0 && (fIdx == 0 || fIdx == 2)) {
                val text = runOcrOnBitmap(frameBmp)
                if (text.isNotBlank()) ocrSnippets.add(text)
              }
              val rgb = bitmapToRgb192(frameBmp)
              lastValidRgb = rgb
              System.arraycopy(rgb, 0, clipBytes, fIdx * FRAME_BYTES, FRAME_BYTES)
            } finally {
              frameBmp.recycle()
            }
          } else if (lastValidRgb != null) {
            System.arraycopy(lastValidRgb, 0, clipBytes, fIdx * FRAME_BYTES, FRAME_BYTES)
          }
        }
        if (lastValidRgb != null) {
          clipsBase64.add(Base64.encodeToString(clipBytes, Base64.NO_WRAP))
        }
      }
    } finally {
      runCatching { retriever.release() }
    }

    require(clipsBase64.isNotEmpty()) { "Could not decode frames from this video clip." }

    val ocrText = ocrSnippets.joinToString("\n").trim()

    return mapOf(
      "clipsBase64" to clipsBase64,
      "ocrText" to ocrText,
      "urls" to extractUrls(ocrText),
      "durationMs" to durationMs.toDouble()
    )
  }

  private fun extractVideoFrame(retriever: MediaMetadataRetriever, timeUs: Long): Bitmap? {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      runCatching {
        retriever.getScaledFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST, 640, 640)
      }.getOrNull()?.let { return it }
    }
    return runCatching {
      retriever.getFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
        ?: retriever.getFrameAtTime(timeUs)
    }.getOrNull()
  }

  /** The 192x192 frames of a clip as small JPEG data URIs: what the detector sees. */
  fun clipThumbnails(clipBase64: String): List<String> {
    val bytes = Base64.decode(clipBase64, Base64.DEFAULT)
    return List(bytes.size / FRAME_BYTES) { frame ->
      val pixels = IntArray(IMG_SIZE * IMG_SIZE) { index ->
        val at = frame * FRAME_BYTES + index * 3
        (0xFF shl 24) or ((bytes[at].toInt() and 0xFF) shl 16) or
          ((bytes[at + 1].toInt() and 0xFF) shl 8) or (bytes[at + 2].toInt() and 0xFF)
      }
      val bitmap = Bitmap.createBitmap(pixels, IMG_SIZE, IMG_SIZE, Bitmap.Config.ARGB_8888)
      val jpeg = ByteArrayOutputStream()
      bitmap.compress(Bitmap.CompressFormat.JPEG, 70, jpeg)
      bitmap.recycle()
      "data:image/jpeg;base64," + Base64.encodeToString(jpeg.toByteArray(), Base64.NO_WRAP)
    }
  }

  /** Reads the sound of an audio or video file. [onProgress] gets the text so far. */
  fun extractAudioSignals(context: Context, uri: String, onProgress: (Transcription) -> Unit): Map<String, Any?> {
    val file = resolveSafeFile(context, uri, 85L * 1024 * 1024)
    if (!hasAudioTrack(file)) return audioSignals("no_audio")
    val samples = decodeMono16kPcm(file, MAX_AUDIO_SECONDS)
    if (samples.size <= 800) return audioSignals("no_audio")
    val (syntheticScore, artifacts) = analyzeVoiceAcoustics(samples)
    val durationMs = samples.size * 1000L / SPEECH_RATE
    if (SpeechTranscriber.isInstalled(context)) {
      val result = SpeechTranscriber.transcribeAll(context, samples, onProgress)
      return audioSignals("maalam", result.text, durationMs, result.tookMs, syntheticScore, artifacts)
    }
    if (!phoneRecognizerAvailable(context)) {
      return audioSignals("none", "", durationMs, 0, syntheticScore, artifacts)
    }
    val started = SystemClock.elapsedRealtime()
    val part = samples.copyOf(minOf(samples.size, PHONE_RECOGNIZER_SECONDS * SPEECH_RATE))
    val text = transcribePcm16k(context, part)
    return audioSignals("phone", text, part.size * 1000L / SPEECH_RATE,
      SystemClock.elapsedRealtime() - started, syntheticScore, artifacts)
  }

  private fun audioSignals(
    engine: String,
    transcript: String = "",
    audioMs: Long = 0,
    tookMs: Long = 0,
    syntheticScore: Double = 0.0,
    artifacts: List<String> = emptyList()
  ): Map<String, Any?> = mapOf(
    "engine" to engine,
    "speechTranscript" to transcript,
    "urls" to extractUrls(transcript),
    "durationMs" to audioMs.toDouble(),
    "tookMs" to tookMs.toDouble(),
    "syntheticAudioScore" to syntheticScore,
    "audioArtifacts" to artifacts
  )

  private fun hasAudioTrack(file: File): Boolean {
    val extractor = MediaExtractor()
    return try {
      extractor.setDataSource(file.absolutePath)
      (0 until extractor.trackCount).any {
        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
      }
    } finally {
      extractor.release()
    }
  }

  /** Only the phone's offline recognizer: audio must never leave the device. */
  private fun phoneRecognizerAvailable(context: Context) =
    Build.VERSION.SDK_INT >= 33 && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)

  /**
   * Decodes any compressed audio track in an audio or video file to 16 kHz mono ShortArray.
   */
  private fun decodeMono16kPcm(file: File, maxSeconds: Int): ShortArray {
    val extractor = MediaExtractor()
    var decoder: MediaCodec? = null
    var started = false
    val rawPcm = ByteArrayOutputStream()
    var sampleRate = 16000
    var channels = 1
    var encoding = AudioFormat.ENCODING_PCM_16BIT

    try {
      extractor.setDataSource(file.absolutePath)
      val trackIdx = (0 until extractor.trackCount).firstOrNull { idx ->
        extractor.getTrackFormat(idx).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
      } ?: error("No audio track found.")

      extractor.selectTrack(trackIdx)
      val format = extractor.getTrackFormat(trackIdx)
      sampleRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
      channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
      format.setInteger(MediaFormat.KEY_PCM_ENCODING, AudioFormat.ENCODING_PCM_16BIT)

      val mime = requireNotNull(format.getString(MediaFormat.KEY_MIME)) { "Missing audio MIME." }
      decoder = MediaCodec.createDecoderByType(mime)
      decoder.configure(format, null, null, 0)
      decoder.start()
      started = true

      val maxInputUs = maxSeconds * 1_000_000L
      val maxRawBytes = maxSeconds * sampleRate.coerceAtLeast(8000) * channels.coerceIn(1, 8) * 4
      var inputDone = false
      var outputDone = false
      val info = MediaCodec.BufferInfo()
      val deadline = SystemClock.elapsedRealtime() + 25_000L

      while (!outputDone && SystemClock.elapsedRealtime() < deadline) {
        if (!inputDone) {
          val inIdx = decoder.dequeueInputBuffer(8_000)
          if (inIdx >= 0) {
            val buf = decoder.getInputBuffer(inIdx)
            buf?.clear()
            val sampleTime = extractor.sampleTime
            val read = if (buf != null && (sampleTime < 0 || sampleTime <= maxInputUs)) {
              extractor.readSampleData(buf, 0)
            } else {
              -1
            }
            if (read < 0) {
              decoder.queueInputBuffer(inIdx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
              inputDone = true
            } else {
              decoder.queueInputBuffer(inIdx, 0, read, sampleTime.coerceAtLeast(0L), 0)
              extractor.advance()
            }
          }
        }

        val outIdx = decoder.dequeueOutputBuffer(info, 8_000)
        if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
          val outFmt = decoder.outputFormat
          if (outFmt.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
            sampleRate = outFmt.getInteger(MediaFormat.KEY_SAMPLE_RATE)
          }
          if (outFmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
            channels = outFmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
          }
          if (outFmt.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
            encoding = outFmt.getInteger(MediaFormat.KEY_PCM_ENCODING)
          }
        } else if (outIdx >= 0) {
          try {
            if (info.size > 0 && rawPcm.size() < maxRawBytes) {
              val outBuf = decoder.getOutputBuffer(outIdx)
              if (outBuf != null) {
                outBuf.position(info.offset)
                outBuf.limit(info.offset + info.size)
                val chunk = ByteArray(info.size)
                outBuf.get(chunk)
                rawPcm.write(chunk)
              }
            }
            if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0 || rawPcm.size() >= maxRawBytes) {
              outputDone = true
            }
          } finally {
            decoder.releaseOutputBuffer(outIdx, false)
          }
        }
      }
    } finally {
      if (started) runCatching { decoder?.stop() }
      runCatching { decoder?.release() }
      runCatching { extractor.release() }
    }

    val bytesPerSample = if (encoding == AudioFormat.ENCODING_PCM_FLOAT) 4 else 2
    val ch = channels.coerceIn(1, 8)
    val srcBytes = rawPcm.toByteArray()
    val srcBuf = ByteBuffer.wrap(srcBytes).order(ByteOrder.LITTLE_ENDIAN)
    val totalFrames = srcBuf.limit() / (bytesPerSample * ch)
    if (totalFrames <= 0) return ShortArray(0)

    val targetFrames = ((totalFrames.toLong() * 16000L) / sampleRate.coerceAtLeast(1))
      .coerceAtMost(16000L * maxSeconds)
      .toInt()
    val out = ShortArray(targetFrames)

    fun monoSample(frame: Int): Float {
      val idx = frame.coerceIn(0, totalFrames - 1) * ch * bytesPerSample
      var acc = 0f
      for (c in 0 until ch) {
        acc += if (bytesPerSample == 4) {
          srcBuf.getFloat(idx + c * 4)
        } else {
          srcBuf.getShort(idx + c * 2) / 32768f
        }
      }
      return acc / ch
    }

    for (i in 0 until targetFrames) {
      val pos = (i.toDouble() * sampleRate) / 16000.0
      val left = pos.toInt()
      val frac = (pos - left).toFloat()
      val v = monoSample(left) * (1f - frac) + monoSample(left + 1) * frac
      out[i] = (v.coerceIn(-1f, 1f) * 32767f).roundToInt().toShort()
    }
    return out
  }

  /**
   * Conservative acoustic forensic check on 16 kHz speech:
   * Checks unnatural zero-floor digital splices, robotic monotone pitch stability (low micro-jitter),
   * and uniform synthetic envelope variance. Ordinary mic recordings remain below threshold (< 0.50).
   */
  private fun analyzeVoiceAcoustics(samples: ShortArray): Pair<Double, List<String>> {
    val frameLen = 320 // 20 ms at 16 kHz
    val numFrames = samples.size / frameLen
    if (numFrames < 25) return 0.08 to emptyList()

    val rmsList = DoubleArray(numFrames)
    val zcrList = DoubleArray(numFrames)
    var exactZeroFrames = 0

    for (f in 0 until numFrames) {
      val base = f * frameLen
      var sumSq = 0.0
      var zc = 0
      var maxAbs = 0
      for (i in 0 until frameLen) {
        val s = samples[base + i].toInt()
        val a = abs(s)
        if (a > maxAbs) maxAbs = a
        val norm = s / 32768.0
        sumSq += norm * norm
        if (i > 0) {
          val prev = samples[base + i - 1].toInt()
          if ((s >= 0 && prev < 0) || (s < 0 && prev >= 0)) zc++
        }
      }
      if (maxAbs <= 1) exactZeroFrames++
      rmsList[f] = sqrt(sumSq / frameLen)
      zcrList[f] = zc.toDouble() / frameLen
    }

    val voicedIndices = rmsList.indices.filter { rmsList[it] > 0.018 }
    if (voicedIndices.size < 12) return 0.10 to emptyList()

    // Measure pitch period stability via autocorrelation on voiced frames (80..320 Hz -> lags 50..200)
    val pitchLags = mutableListOf<Int>()
    for (f in voicedIndices.take(120)) {
      val base = f * frameLen
      var bestLag = 0
      var bestCorr = 0.0
      var energy0 = 0.0
      for (i in 0 until frameLen) {
        val v = samples[base + i] / 32768.0
        energy0 += v * v
      }
      if (energy0 < 1e-5) continue
      for (lag in 50..180 step 2) {
        var corr = 0.0
        val limit = frameLen - lag
        for (i in 0 until limit) {
          corr += (samples[base + i] / 32768.0) * (samples[base + i + lag] / 32768.0)
        }
        val normCorr = corr / energy0
        if (normCorr > bestCorr) {
          bestCorr = normCorr
          bestLag = lag
        }
      }
      if (bestCorr > 0.55 && bestLag > 0) pitchLags.add(bestLag)
    }

    var score = 0.08
    val artifacts = mutableListOf<String>()

    // 1. Digital zero-floor silence gaps (common in TTS concatenation, absent in real room mics)
    val zeroRatio = exactZeroFrames.toDouble() / numFrames
    if (zeroRatio > 0.18 && voicedIndices.size > 20) {
      score += 0.28
      artifacts.add("Digital zero-noise silence gaps between spoken phrases")
    }

    // 2. Unnaturally flat / robotic pitch jitter across consecutive voiced frames
    if (pitchLags.size >= 12) {
      var jitterSum = 0.0
      var pairs = 0
      for (i in 1 until pitchLags.size) {
        val prev = pitchLags[i - 1].toDouble()
        val curr = pitchLags[i].toDouble()
        val relDiff = abs(curr - prev) / maxOf(prev, curr)
        if (relDiff < 0.20) {
          jitterSum += relDiff
          pairs++
        }
      }
      val meanJitter = if (pairs > 0) jitterSum / pairs else 0.03
      if (pairs >= 8 && meanJitter < 0.0045) {
        score += 0.34
        artifacts.add("Robotic monotone pitch contour lacking natural vocal micro-jitter")
      }
    }

    // 3. Compressed / uniform synthetic amplitude envelope across voiced segments
    val voicedRms = voicedIndices.map { ln(rmsList[it] + 1e-4) }
    val meanLogRms = voicedRms.average()
    val stdLogRms = sqrt(voicedRms.sumOf { (it - meanLogRms) * (it - meanLogRms) } / voicedRms.size)
    if (stdLogRms < 0.22 && voicedIndices.size >= 25) {
      score += 0.24
      artifacts.add("Uniform synthetic prosody and compressed syllable dynamics")
    }

    return score.coerceIn(0.0, 0.96) to artifacts
  }

  /**
   * Streams decoded 16 kHz mono 16-bit PCM into Android's SpeechRecognizer (API 33+)
   * to transcribe English / Tagalog / Taglish speech for ScrollShield Stage 2.
   */
  private fun transcribePcm16k(context: Context, samples: ShortArray): String {
    if (Build.VERSION.SDK_INT < 33 || samples.isEmpty()) return ""
    // Prevent deadlocking if accidentally invoked on the main thread
    if (Looper.myLooper() == Looper.getMainLooper()) return ""

    return runCatching {
      val pipe = ParcelFileDescriptor.createPipe()
      val readFd = pipe[0]
      val writeFd = pipe[1]

      // Feed PCM bytes asynchronously so the recognizer can consume from readFd
      val pcmBytes = ByteArray(samples.size * 2)
      ByteBuffer.wrap(pcmBytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().put(samples)

      thread(name = "ScrollShieldPcmFeed", isDaemon = true) {
        runCatching {
          ParcelFileDescriptor.AutoCloseOutputStream(writeFd).use { out ->
            var offset = 0
            val chunk = 6400 // 200 ms of 16 kHz 16-bit mono
            while (offset < pcmBytes.size) {
              val len = minOf(chunk, pcmBytes.size - offset)
              out.write(pcmBytes, offset, len)
              offset += len
            }
            out.flush()
          }
        }.onFailure { runCatching { writeFd.close() } }
      }

      val latch = CountDownLatch(1)
      val transcriptRef = AtomicReference("")
      val mainHandler = Handler(Looper.getMainLooper())
      var recognizer: SpeechRecognizer? = null

      mainHandler.post {
        runCatching {
          val sr = if (SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) {
            SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
          } else {
            null
          }
          if (sr == null) {
            runCatching { readFd.close() }
            latch.countDown()
            return@post
          }
          recognizer = sr
          sr.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(eventType: Int, params: Bundle?) {}

            override fun onPartialResults(partialResults: Bundle?) {
              val partial = partialResults
                ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                ?.firstOrNull()
                ?.trim()
              if (!partial.isNullOrEmpty()) {
                transcriptRef.set(partial)
              }
            }

            override fun onResults(results: Bundle?) {
              val best = results
                ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                ?.firstOrNull()
                ?.trim()
              if (!best.isNullOrEmpty()) {
                transcriptRef.set(best)
              }
              latch.countDown()
            }

            override fun onError(error: Int) {
              latch.countDown()
            }
          })

          val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            putExtra("android.speech.extra.AUDIO_SOURCE", readFd)
            putExtra("android.speech.extra.AUDIO_SOURCE_CHANNEL_COUNT", 1)
            putExtra("android.speech.extra.AUDIO_SOURCE_ENCODING", AudioFormat.ENCODING_PCM_16BIT)
            putExtra("android.speech.extra.AUDIO_SOURCE_SAMPLING_RATE", 16000)
          }
          sr.startListening(intent)
        }.onFailure {
          runCatching { readFd.close() }
          latch.countDown()
        }
      }

      latch.await(8, TimeUnit.SECONDS)
      mainHandler.post {
        runCatching {
          recognizer?.cancel()
          recognizer?.destroy()
        }
        runCatching { readFd.close() }
      }
      transcriptRef.get().trim()
    }.getOrDefault("")
  }
}
