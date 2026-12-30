package expo.modules.appmonitor

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.widget.Toast
import androidx.annotation.RequiresApi
import org.json.JSONObject
import kotlin.concurrent.thread
import kotlin.math.abs
import kotlin.math.max

/**
 * Measures whether Android lets Maalam hear one chosen app. Only sound levels
 * are kept: audio buffers are never written to disk, transcribed or sent.
 */
@RequiresApi(Build.VERSION_CODES.Q)
class MaalamAudioTestService : Service() {
  companion object {
    private const val TAG = "MaalamAudioTest"
    private const val PREFS = "maalam_audio_test"
    private const val CHANNEL_ID = "audio-test"
    private const val NOTIFICATION_ID = 7303
    private const val ACTION_STOP = "expo.modules.appmonitor.STOP_AUDIO_TEST"
    private const val EXTRA_RESULT_CODE = "resultCode"
    private const val EXTRA_RESULT_DATA = "resultData"
    private const val EXTRA_PACKAGE = "packageName"
    private const val SAMPLE_RATE = 16_000
    private const val DURATION_MS = 30_000L
    private const val POLL_MS = 40L
    /** Peak 16-bit amplitude above which a chunk counts as sound (about -56 dBFS). */
    private const val SOUND_PEAK = 50

    @Volatile var runningPackage: String? = null
      private set

    fun start(context: Context, resultCode: Int, resultData: Intent, packageName: String) {
      check(runningPackage == null) { "An audio test is already running." }
      runningPackage = packageName
      try {
        context.startForegroundService(
          Intent(context, MaalamAudioTestService::class.java)
            .putExtra(EXTRA_RESULT_CODE, resultCode)
            .putExtra(EXTRA_RESULT_DATA, resultData)
            .putExtra(EXTRA_PACKAGE, packageName)
        )
      } catch (error: Exception) {
        runningPackage = null
        throw error
      }
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, MaalamAudioTestService::class.java))
    }

    /** Latest raw measurement per package, as a JSON object string. */
    fun resultsJson(context: Context): String {
      val saved = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).all
      return JSONObject().apply {
        for ((pkg, value) in saved) {
          if (value is String) runCatching { put(pkg, JSONObject(value)) }
        }
      }.toString()
    }
  }

  @Volatile private var stopRequested = false
  private var worker: Thread? = null
  private var projection: MediaProjection? = null
  private val projectionCallback = object : MediaProjection.Callback() {
    override fun onStop() { stopRequested = true }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    startAsForeground()
    if (intent?.action == ACTION_STOP) {
      stopSelf()
      return START_NOT_STICKY
    }
    if (worker != null) return START_NOT_STICKY

    val target = intent?.getStringExtra(EXTRA_PACKAGE)
    val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
      ?: Activity.RESULT_CANCELED
    @Suppress("DEPRECATION")
    val resultData = if (Build.VERSION.SDK_INT >= 33) {
      intent?.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
    } else {
      intent?.getParcelableExtra(EXTRA_RESULT_DATA)
    }
    if (target == null || resultCode != Activity.RESULT_OK || resultData == null) {
      stopSelf()
      return START_NOT_STICKY
    }

    try {
      val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      val granted = manager.getMediaProjection(resultCode, resultData)
        ?: throw IllegalStateException("Android did not grant capture.")
      projection = granted
      granted.registerCallback(projectionCallback, Handler(Looper.getMainLooper()))
      worker = thread(name = "MaalamAudioTest") { measure(granted, target) }
    } catch (error: Exception) {
      Log.e(TAG, "Could not start audio test", error)
      save(target, 0, 0, 0, 0, error.message ?: "Could not start the audio test.")
      stopSelf()
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    stopRequested = true
    // The worker polls every 40 ms, so it saves and releases promptly.
    worker?.let { runCatching { it.join(1_000) } }
    projection?.let {
      runCatching { it.unregisterCallback(projectionCallback) }
      runCatching { it.stop() }
    }
    projection = null
    runningPackage = null
    super.onDestroy()
  }

  @SuppressLint("MissingPermission") // Requested in JS; a denial throws and is reported.
  private fun measure(granted: MediaProjection, target: String) {
    var record: AudioRecord? = null
    var elapsed = 0L
    var playingMs = 0L
    var soundMs = 0L
    var peak = 0
    var error: String? = null
    try {
      val uid = packageManager.getApplicationInfo(target, 0).uid
      // Matching the target's UID keeps other apps' sound out of the result.
      val config = AudioPlaybackCaptureConfiguration.Builder(granted)
        .addMatchingUid(uid)
        .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
        .addMatchingUsage(AudioAttributes.USAGE_GAME)
        .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
        .build()
      val format = AudioFormat.Builder()
        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
        .setSampleRate(SAMPLE_RATE)
        .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
        .build()
      val minBytes = AudioRecord.getMinBufferSize(
        SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
      record = AudioRecord.Builder()
        .setAudioFormat(format)
        .setBufferSizeInBytes(max(minBytes, SAMPLE_RATE * 2))
        .setAudioPlaybackCaptureConfig(config)
        .build()
      record.startRecording()
      check(record.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
        "Android did not start audio capture."
      }

      val audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
      val buffer = ShortArray(SAMPLE_RATE / 10)
      val startedAt = SystemClock.elapsedRealtime()
      var last = startedAt
      while (!stopRequested && elapsed < DURATION_MS) {
        // Non-blocking, so a source that delivers nothing cannot hang the test.
        while (true) {
          val count = record.read(buffer, 0, buffer.size, AudioRecord.READ_NON_BLOCKING)
          check(count >= 0) { "Audio capture failed (code $count)." }
          if (count == 0) break
          var chunkPeak = 0
          for (i in 0 until count) chunkPeak = max(chunkPeak, abs(buffer[i].toInt()))
          peak = max(peak, chunkPeak)
          if (chunkPeak >= SOUND_PEAK) soundMs += count * 1000L / SAMPLE_RATE
          if (count < buffer.size) break
        }
        Thread.sleep(POLL_MS)
        val now = SystemClock.elapsedRealtime()
        // Device-wide: Android does not tell other apps who is playing.
        if (audioManager.isMusicActive) playingMs += now - last
        last = now
        elapsed = now - startedAt
      }
    } catch (failure: Exception) {
      Log.e(TAG, "Audio test failed", failure)
      error = failure.message ?: "Audio capture failed."
    } finally {
      runCatching { record?.stop() }
      runCatching { record?.release() }
    }
    save(target, elapsed, playingMs, soundMs, peak, error)
    Handler(Looper.getMainLooper()).post {
      Toast.makeText(applicationContext, "Audio test finished. Return to Maalam to see the result.", Toast.LENGTH_LONG).show()
      stopSelf()
    }
  }

  private fun save(target: String, elapsedMs: Long, playingMs: Long, soundMs: Long, peak: Int, error: String?) {
    val result = JSONObject()
      .put("testedAt", System.currentTimeMillis())
      .put("elapsedMs", elapsedMs)
      .put("playingMs", playingMs)
      .put("soundMs", soundMs)
      .put("peak", peak)
      .put("appVersion", runCatching { packageManager.getPackageInfo(target, 0).versionName }.getOrNull() ?: "")
      .put("androidVersion", Build.VERSION.RELEASE)
      .put("device", "${Build.MANUFACTURER} ${Build.MODEL}")
    if (error != null) result.put("error", error)
    getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .putString(target, result.toString()).commit()
  }

  private fun startAsForeground() {
    getSystemService(NotificationManager::class.java).createNotificationChannel(
      NotificationChannel(CHANNEL_ID, "Audio capture test", NotificationManager.IMPORTANCE_LOW)
    )
    val stopIntent = PendingIntent.getService(
      this, 2,
      Intent(this, MaalamAudioTestService::class.java).setAction(ACTION_STOP),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val notification = Notification.Builder(this, CHANNEL_ID)
      .setSmallIcon(android.R.drawable.ic_btn_speak_now)
      .setContentTitle("Maalam audio test")
      .setContentText("Play a video with sound for 30 seconds.")
      .setOngoing(true)
      .addAction(android.R.drawable.ic_media_pause, "Stop test", stopIntent)
      .build()
    startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
  }
}
