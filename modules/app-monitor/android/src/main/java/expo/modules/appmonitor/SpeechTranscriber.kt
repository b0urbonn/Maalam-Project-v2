package expo.modules.appmonitor

import android.content.Context
import android.os.SystemClock
import java.io.File
import java.security.MessageDigest

data class Transcription(val text: String, val audioMs: Long, val tookMs: Long)

/** Owns the optional speech model. It is large, so it is loaded only while used. */
object SpeechTranscriber {
  private const val MODEL_NAME = "omnilingual-300m-ctc-int8.onnx"
  private const val MODEL_BYTES = 365_352_120L
  private const val MODEL_SHA256 = "e7c4e54ee4c4c47829cc6667d5d00ed8ea7bef1dcfeef0fce766f77752a2726c"
  private const val CHUNK = SPEECH_RATE * 8
  /** Below this 16-bit level a chunk is treated as silence. */
  const val SILENCE_RMS = 60.0

  private var model: CtcSpeechModel? = null
  private var users = 0

  private fun modelFile(context: Context) = File(File(context.filesDir, "speech-model"), MODEL_NAME)

  fun isInstalled(context: Context) = modelFile(context).length() == MODEL_BYTES

  /** Checks a finished download, then moves it into place. */
  fun install(context: Context, downloaded: File) {
    check(downloaded.length() == MODEL_BYTES) { "The download is incomplete. Please try again." }
    val digest = MessageDigest.getInstance("SHA-256")
    downloaded.inputStream().use { input ->
      val buffer = ByteArray(1 shl 20)
      while (true) {
        val count = input.read(buffer)
        if (count < 0) break
        digest.update(buffer, 0, count)
      }
    }
    if (digest.digest().joinToString("") { "%02x".format(it) } != MODEL_SHA256) {
      downloaded.delete()
      error("The downloaded file is damaged. Please try again.")
    }
    val target = modelFile(context)
    target.parentFile?.mkdirs()
    check(downloaded.renameTo(target)) { "Could not save the speech model." }
  }

  @Synchronized
  fun remove(context: Context) {
    check(users == 0) { "The speech model is in use. Stop the scan first." }
    modelFile(context).delete()
  }

  /** Keeps the model in memory until the matching [release]. */
  @Synchronized
  fun acquire(context: Context) {
    if (model == null) {
      val lines = context.assets.open("omnilingual_tokens.txt").bufferedReader().use { it.readLines() }
      val threads = (Runtime.getRuntime().availableProcessors() / 2).coerceIn(1, 4)
      model = CtcSpeechModel(modelFile(context).absolutePath, lines, threads)
    }
    users++
  }

  @Synchronized
  fun release() {
    users--
    if (users == 0) { model?.close(); model = null }
  }

  /** Caller must hold the model through [acquire]. */
  @Synchronized
  fun transcribe(samples: ShortArray): Transcription {
    val started = SystemClock.elapsedRealtime()
    val text = requireNotNull(model) { "Speech model is not loaded." }.transcribe(samples)
    return Transcription(text, samples.size * 1000L / SPEECH_RATE, SystemClock.elapsedRealtime() - started)
  }

  /** Transcribes a whole recording in short chunks, reporting the text so far. */
  fun transcribeAll(context: Context, samples: ShortArray, onProgress: (Transcription) -> Unit): Transcription {
    acquire(context)
    try {
      val text = StringBuilder()
      var from = 0
      var took = 0L
      while (from < samples.size) {
        val to = quietestCut(samples, from, CHUNK)
        val chunk = samples.copyOfRange(from, to)
        from = to
        if (rms(chunk) >= SILENCE_RMS) {
          val part = transcribe(chunk)
          took += part.tookMs
          if (part.text.isNotEmpty()) text.append(if (text.isEmpty()) "" else " ").append(part.text)
        }
        onProgress(Transcription(text.toString(), from * 1000L / SPEECH_RATE, took))
      }
      return Transcription(text.toString(), samples.size * 1000L / SPEECH_RATE, took)
    } finally {
      release()
    }
  }
}
