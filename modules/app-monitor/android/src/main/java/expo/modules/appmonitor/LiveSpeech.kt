package expo.modules.appmonitor

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.os.Build
import android.os.SystemClock
import android.util.Log
import androidx.annotation.RequiresApi
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * Turns the sound of the shared screen into text while a live scan runs. Audio
 * stays in memory and is dropped once transcribed; only the last seconds of text
 * are kept.
 */
object LiveSpeech {
  private const val TAG = "MaalamLiveSpeech"
  private const val CHUNK = SPEECH_RATE * 6
  /** How long a spoken line stays part of the current check. */
  private const val KEEP_MS = 30_000L

  private class Line(val text: String, val at: Long)

  private class Session(val context: Context) {
    @Volatile var stopped = false
    /** One waiting chunk: when the phone is too slow, old sound is skipped. */
    val queue = ArrayBlockingQueue<ShortArray>(1)
  }

  private var session: Session? = null
  private val lines = ArrayDeque<Line>()
  private var state = "off"
  private var message = ""
  private var lastAudioMs = 0L
  private var lastTookMs = 0L
  private var skippedMs = 0L

  @Synchronized
  fun start(context: Context, projection: MediaProjection) {
    stop()
    lines.clear()
    lastAudioMs = 0; lastTookMs = 0; skippedMs = 0; message = ""
    state = when {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.Q -> "unsupported"
      !SpeechTranscriber.isInstalled(context) -> "no_model"
      context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED -> "no_permission"
      else -> "loading"
    }
    if (state != "loading" || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
    val next = Session(context.applicationContext)
    session = next
    thread(name = "MaalamLiveAudio") { capture(next, projection) }
    thread(name = "MaalamLiveSpeech") { transcribe(next) }
  }

  @Synchronized
  fun stop() {
    session?.stopped = true
    session = null
    state = "off"
  }

  @Synchronized
  fun snapshot(): Map<String, Any> {
    val cutoff = SystemClock.elapsedRealtime() - KEEP_MS
    while (lines.isNotEmpty() && lines.first().at < cutoff) lines.removeFirst()
    return mapOf(
      "state" to state,
      "message" to message,
      "text" to lines.joinToString(" ") { it.text },
      "audioMs" to lastAudioMs.toDouble(),
      "tookMs" to lastTookMs.toDouble(),
      "skippedMs" to skippedMs.toDouble()
    )
  }

  @Synchronized
  private fun update(owner: Session, next: String, detail: String = "") {
    if (session !== owner) return
    state = next
    message = detail
  }

  private fun fail(owner: Session, error: Throwable) {
    Log.e(TAG, "Live speech stopped", error)
    update(owner, "error", error.message ?: "Live transcription stopped.")
    owner.stopped = true
  }

  @RequiresApi(Build.VERSION_CODES.Q)
  @SuppressLint("MissingPermission") // Checked in start().
  private fun capture(owner: Session, projection: MediaProjection) {
    var record: AudioRecord? = null
    try {
      val config = AudioPlaybackCaptureConfiguration.Builder(projection)
        .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
        .addMatchingUsage(AudioAttributes.USAGE_GAME)
        .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
        .build()
      val format = AudioFormat.Builder()
        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
        .setSampleRate(SPEECH_RATE)
        .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
        .build()
      record = AudioRecord.Builder()
        .setAudioFormat(format)
        .setBufferSizeInBytes(SPEECH_RATE * 4)
        .setAudioPlaybackCaptureConfig(config)
        .build()
      record.startRecording()
      check(record.recordingState == AudioRecord.RECORDSTATE_RECORDING) { "Android did not start audio capture." }

      val pending = ShortArray(CHUNK)
      var filled = 0
      while (!owner.stopped) {
        // Non-blocking, so a source that delivers nothing cannot hang the stop.
        val count = record.read(pending, filled, pending.size - filled, AudioRecord.READ_NON_BLOCKING)
        check(count >= 0) { "Audio capture failed (code $count)." }
        filled += count
        if (filled < pending.size) { Thread.sleep(40); continue }
        // Look one sample short of the end so the quietest-point search always runs.
        val cut = quietestCut(pending, 0, pending.size - 1)
        val chunk = pending.copyOfRange(0, cut)
        pending.copyInto(pending, 0, cut, filled)
        filled -= cut
        if (rms(chunk) < SpeechTranscriber.SILENCE_RMS) {
          if (owner.queue.isEmpty()) markSilent(owner)
          continue
        }
        while (!owner.queue.offer(chunk)) {
          owner.queue.poll()?.let { addSkipped(it.size * 1000L / SPEECH_RATE) }
        }
      }
    } catch (error: Throwable) {
      fail(owner, error)
    } finally {
      runCatching { record?.stop() }
      runCatching { record?.release() }
    }
  }

  @Synchronized
  private fun markSilent(owner: Session) {
    if (session === owner && state == "listening") state = "silent"
  }

  @Synchronized
  private fun addSkipped(ms: Long) { skippedMs += ms }

  private fun transcribe(owner: Session) {
    var held = false
    try {
      SpeechTranscriber.acquire(owner.context)
      held = true
      update(owner, "listening")
      while (!owner.stopped) {
        val chunk = owner.queue.poll(250, TimeUnit.MILLISECONDS) ?: continue
        update(owner, "transcribing")
        val result = SpeechTranscriber.transcribe(chunk)
        add(owner, result)
      }
    } catch (error: Throwable) {
      fail(owner, error)
    } finally {
      if (held) SpeechTranscriber.release()
    }
  }

  @Synchronized
  private fun add(owner: Session, result: Transcription) {
    if (session !== owner) return
    state = "listening"
    lastAudioMs = result.audioMs
    lastTookMs = result.tookMs
    if (result.text.isNotEmpty()) lines.addLast(Line(result.text, SystemClock.elapsedRealtime()))
  }
}
