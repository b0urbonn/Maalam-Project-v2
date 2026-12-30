package expo.modules.appmonitor

import android.app.Activity
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.accessibilityservice.AccessibilityServiceInfo
import android.view.accessibility.AccessibilityManager
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.activityresult.AppContextActivityResultContract
import expo.modules.kotlin.activityresult.AppContextActivityResultLauncher
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import androidx.activity.result.ActivityResult
import java.io.File
import java.io.FileOutputStream

class AppMonitorModule : Module() {
  private lateinit var screenCaptureLauncher: AppContextActivityResultLauncher<String, ActivityResult>

  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("AppMonitor")

    Events("onTranscript")

    AsyncFunction("getInstalledApps") {
      val pm = context.packageManager
      val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
      val apps = pm.queryIntentActivities(intent, 0)
        .map { it.activityInfo }
        .filter { it.packageName != context.packageName }
        .distinctBy { it.packageName }
        .map { info ->
          mapOf(
            "packageName" to info.packageName,
            "label" to info.loadLabel(pm).toString(),
            "iconUri" to cacheIcon(pm, info.packageName,
              runCatching { info.loadIcon(pm) }.getOrNull())
          )
        }
        .sortedBy { (it["label"] as String).lowercase() }
      apps
    }

    AsyncFunction("launchApp") { packageName: String ->
      val launch = context.packageManager.getLaunchIntentForPackage(packageName)
      launch?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      if (launch != null) {
        runCatching { context.startActivity(launch) }
        true
      } else false
    }

    Function("isMonitorServiceEnabled") { monitorServiceEnabled() }

    Function("getMonitorServiceStatus") {
      MaalamMonitorService.ensureKeptAlive()
      mapOf("enabled" to monitorServiceEnabled(),
        "connected" to (MaalamMonitorService.instance?.get() != null),
        "sharing" to MaalamProjectionService.isRunning())
    }

    AsyncFunction("readClipboardText") {
      val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
      val clip = clipboard.primaryClip
      if (clip != null && clip.itemCount > 0) clip.getItemAt(0).coerceToText(context)?.toString()?.take(5000) ?: "" else ""
    }

    AsyncFunction("cropDetectedRegions") { uri: String, regions: List<Map<String, Double>> ->
      ScreenRegionCropper.crop(context, uri, regions)
    }

    AsyncFunction("annotateDetectedRegions") { uri: String, regions: List<Map<String, Double>> ->
      ScreenRegionCropper.annotate(context, uri, regions)
    }

    AsyncFunction("detectContentCredentials") { uri: String ->
      ScreenC2paDetector.detect(context, uri)
    }

    AsyncFunction("extractImageSignals") { uri: String, includeOcr: Boolean ->
      ScrollShieldMediaExtractor.extractImageSignals(context, uri, includeOcr)
    }

    AsyncFunction("extractLiveFrames") { uris: List<String> ->
      ScrollShieldMediaExtractor.extractLiveFrames(context, uris)
    }

    AsyncFunction("extractVideoSignals") { uri: String ->
      ScrollShieldMediaExtractor.extractVideoSignals(context, uri)
    }

    // Its own thread: a long transcription must not hold up other calls.
    AsyncFunction("extractAudioSignals") { uri: String, promise: Promise ->
      val appContext = context
      kotlin.concurrent.thread(name = "MaalamTranscribe") {
        runCatching {
          ScrollShieldMediaExtractor.extractAudioSignals(appContext, uri) { part ->
            sendEvent("onTranscript", mapOf(
              "uri" to uri,
              "text" to part.text,
              "audioMs" to part.audioMs.toDouble(),
              "tookMs" to part.tookMs.toDouble()
            ))
          }
        }.onSuccess { promise.resolve(it) }.onFailure {
          promise.reject("AUDIO_READ_FAILED", it.message ?: "Could not read the sound.", it)
        }
      }
    }

    AsyncFunction("clipThumbnails") { clipBase64: String ->
      ScrollShieldMediaExtractor.clipThumbnails(clipBase64)
    }

    Function("isSpeechModelInstalled") { SpeechTranscriber.isInstalled(context) }

    AsyncFunction("installSpeechModel") { uri: String ->
      SpeechTranscriber.install(context, File(requireNotNull(Uri.parse(uri).path)))
    }

    AsyncFunction("removeSpeechModel") { SpeechTranscriber.remove(context) }

    Function("getLiveSpeech") { LiveSpeech.snapshot() }

    // The latest live check, step by step, as JSON. Shown in the bubble and on Scan.
    Function("reportProcess") { process: String -> MaalamMonitorService.reportProcess(process) }

    Function("getLiveProcess") { MaalamMonitorService.latestProcess }

    Function("supportsScreenshots") { Build.VERSION.SDK_INT >= 30 }

    Function("openAccessibilitySettings") {
      context.startActivity(
        Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
    }

    AsyncFunction("requestScreenShare") { promise: Promise ->
      if (!::screenCaptureLauncher.isInitialized) {
        promise.reject("SCREEN_SHARE_UNAVAILABLE", "The screen sharing prompt is not ready.", null)
        return@AsyncFunction
      }
      screenCaptureLauncher.launch("screen-share") { result ->
        val data = result.data
        if (result.resultCode != Activity.RESULT_OK || data == null) {
          promise.resolve(false)
          return@launch
        }
        runCatching {
          MaalamProjectionService.start(context, result.resultCode, data)
        }.onSuccess {
          promise.resolve(true)
        }.onFailure { error ->
          promise.reject("SCREEN_SHARE_START_FAILED", error.message ?: "Could not start screen sharing.", error)
        }
      }
    }

    AsyncFunction("captureScreenOnce") { promise: Promise ->
      if (!::screenCaptureLauncher.isInitialized) {
        promise.reject("SCREEN_CAPTURE_UNAVAILABLE", "Open Maalam before taking a screenshot.", null)
        return@AsyncFunction
      }
      if (MaalamProjectionService.isRunning()) {
        promise.reject("SCREEN_SHARE_ACTIVE", "Stop the live screen share before taking a single screenshot.", null)
        return@AsyncFunction
      }
      screenCaptureLauncher.launch("single-capture") { result ->
        val data = result.data
        if (result.resultCode != Activity.RESULT_OK || data == null) {
          promise.resolve(null)
          return@launch
        }
        android.widget.Toast.makeText(context, "Open the content to check. Screenshot in 4 seconds.", android.widget.Toast.LENGTH_LONG).show()
        MaalamProjectionService.startSingleCapture(context, result.resultCode, data) { capture ->
          capture.onSuccess { promise.resolve(it) }.onFailure {
            promise.reject("SCREEN_CAPTURE_FAILED", it.message ?: "Screen capture failed.", it)
          }
        }
      }
    }

    Function("stopScreenShare") {
      MaalamProjectionService.stop(context)
    }

    Function("supportsAudioCaptureTest") { Build.VERSION.SDK_INT >= 29 }

    // Resolves true once measuring starts, false when the user declines.
    AsyncFunction("startAudioCaptureTest") { packageName: String, promise: Promise ->
      if (Build.VERSION.SDK_INT < 29) {
        promise.reject("AUDIO_TEST_UNSUPPORTED", "Audio capture needs Android 10 or later.", null)
        return@AsyncFunction
      }
      if (!::screenCaptureLauncher.isInitialized) {
        promise.reject("AUDIO_TEST_UNAVAILABLE", "The capture prompt is not ready.", null)
        return@AsyncFunction
      }
      if (MaalamProjectionService.isRunning() || MaalamAudioTestService.runningPackage != null) {
        promise.reject("AUDIO_TEST_BUSY", "Stop the current screen share or audio test first.", null)
        return@AsyncFunction
      }
      screenCaptureLauncher.launch(AUDIO_TEST) { result ->
        val data = result.data
        if (result.resultCode != Activity.RESULT_OK || data == null) {
          promise.resolve(false)
          return@launch
        }
        runCatching {
          MaalamAudioTestService.start(context, result.resultCode, data, packageName)
        }.onSuccess {
          promise.resolve(true)
        }.onFailure { error ->
          promise.reject("AUDIO_TEST_START_FAILED", error.message ?: "Could not start the audio test.", error)
        }
      }
    }

    Function("stopAudioCaptureTest") {
      if (Build.VERSION.SDK_INT >= 29) MaalamAudioTestService.stop(context)
    }

    Function("getAudioCaptureTestState") {
      if (Build.VERSION.SDK_INT < 29) mapOf("running" to null, "results" to "{}")
      else mapOf(
        "running" to MaalamAudioTestService.runningPackage,
        "results" to MaalamAudioTestService.resultsJson(context)
      )
    }

    Function("setConfig") { config: Map<String, Any?> ->
      val prefs = context.getSharedPreferences(
        MaalamMonitorService.PREFS, Context.MODE_PRIVATE)
      val labelMap = (config["labels"] as? Map<*, *>)
        ?.mapNotNull { (k, v) -> if (k is String && v is String) k to v else null }
        ?.toMap() ?: emptyMap()
      prefs.edit()
        .putBoolean("enabled", config["enabled"] as? Boolean ?: false)
        .putStringSet("packages",
          (config["packages"] as? List<*>)?.filterIsInstance<String>()?.toSet()
            ?: emptySet())
        .putString("labels", org.json.JSONObject(labelMap).toString())
        .putLong("minIntervalMs",
          (config["minIntervalMs"] as? Number)?.toLong() ?: 8000L)
        .putBoolean("darkTheme", config["darkTheme"] as? Boolean ?: false)
        .apply()
    }

    Function("reportResult") { frameId: String, result: Map<String, Any?>?, error: String? ->
      MaalamMonitorService.reportResult(frameId, result, error)
      MaalamProjectionService.reportResult(frameId, result, error)
    }

    Function("reportQuickReply") { requestId: String, reply: String?, error: String? ->
      android.os.Handler(android.os.Looper.getMainLooper()).post {
        MaalamMonitorService.instance?.get()?.onQuickReply(requestId, reply, error)
      }
    }

    RegisterActivityContracts {
      screenCaptureLauncher = registerForActivityResult(ScreenCaptureContract()) { _, _ -> }
    }
  }

  private class ScreenCaptureContract : AppContextActivityResultContract<String, ActivityResult> {
    override fun createIntent(context: Context, input: String): Intent {
      val manager = context.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      // Offer only the full display for audio tests: sharing one app could
      // limit which audio is captured and confuse the result.
      return if (input == AUDIO_TEST && Build.VERSION.SDK_INT >= 34) {
        manager.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
      } else manager.createScreenCaptureIntent()
    }

    override fun parseResult(input: String, resultCode: Int, intent: Intent?) =
      ActivityResult(resultCode, intent)
  }

  /** Compare parsed components: Android can store full or shortened class names.
   * Enabled permission and an actually bound service are separate states. */
  private fun monitorServiceEnabled(): Boolean {
    if (MaalamMonitorService.instance?.get() != null) return true
    val expected = ComponentName(context, MaalamMonitorService::class.java)
    val manager = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as AccessibilityManager
    val listed = runCatching {
      manager.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK).any {
        val info = it.resolveInfo.serviceInfo
        ComponentName(info.packageName, info.name) == expected
      }
    }.getOrDefault(false)
    if (listed) return true
    return runCatching {
      Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES)
        ?.split(':')?.any { ComponentName.unflattenFromString(it.trim()) == expected } == true
    }.getOrDefault(false)
  }

  private companion object {
    const val AUDIO_TEST = "audio-test"
  }

  private fun cacheIcon(pm: PackageManager, pkg: String, drawable: Drawable?): String {
    val dir = File(context.cacheDir, "app-icons").apply { mkdirs() }
    val file = File(dir, "$pkg.png")
    if (!file.exists() && drawable != null) {
      val bitmap = drawableToBitmap(drawable)
      FileOutputStream(file).use {
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)
      }
      bitmap.recycle()
    }
    return Uri.fromFile(file).toString()
  }

  private fun drawableToBitmap(drawable: Drawable): Bitmap {
    if (drawable is BitmapDrawable && drawable.bitmap != null) {
      return Bitmap.createScaledBitmap(drawable.bitmap, 96, 96, true)
    }
    val bitmap = Bitmap.createBitmap(96, 96, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    drawable.setBounds(0, 0, 96, 96)
    drawable.draw(canvas)
    return bitmap
  }
}
