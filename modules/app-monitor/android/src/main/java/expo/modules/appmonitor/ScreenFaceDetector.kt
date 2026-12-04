package expo.modules.appmonitor

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetectorOptions
import com.google.android.gms.tasks.Tasks
import java.io.File
import java.util.concurrent.TimeUnit

/** ML Kit face detection — returns normalized face boxes (0..1) so visual
 *  findings (deepfake / AI-generated people) can point at the actual face. */
object ScreenFaceDetector {
  private val detector by lazy {
    val options = FaceDetectorOptions.Builder()
      .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST)
      .setLandmarkMode(FaceDetectorOptions.LANDMARK_MODE_NONE)
      .setClassificationMode(FaceDetectorOptions.CLASSIFICATION_MODE_NONE)
      .setMinFaceSize(0.08f)
      .build()
    FaceDetection.getClient(options)
  }

  /** Largest faces first, normalized to the source image, max 3. */
  fun detect(context: Context, uri: String): List<Map<String, Double>> {
    val parsed = Uri.parse(uri)
    if (parsed.scheme != "file") return emptyList()
    val source = File(parsed.path ?: return emptyList()).canonicalFile
    val cache = context.cacheDir.canonicalFile.path + File.separator
    val documents = context.filesDir.canonicalFile.path + File.separator
    if (!source.path.startsWith(cache) && !source.path.startsWith(documents)) return emptyList()
    if (source.length() > 14L * 1024 * 1024) return emptyList()
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(source.path, options)
    if (options.outWidth <= 0 || options.outHeight <= 0) return emptyList()
    // Downscale for speed; coordinates are normalized so resolution is safe.
    options.inSampleSize = 1
    while ((options.outWidth / options.inSampleSize).toLong() * (options.outHeight / options.inSampleSize) > 1_000_000) options.inSampleSize *= 2
    options.inJustDecodeBounds = false
    val bitmap = BitmapFactory.decodeFile(source.path, options) ?: return emptyList()
    return try {
      val faces = Tasks.await(
        detector.process(InputImage.fromBitmap(bitmap, 0)),
        5, TimeUnit.SECONDS
      )
      faces
        .map { face ->
          val b = face.boundingBox
          val x = (b.left.toDouble() / bitmap.width).coerceIn(0.0, 1.0)
          val y = (b.top.toDouble() / bitmap.height).coerceIn(0.0, 1.0)
          val w = (b.width().toDouble() / bitmap.width).coerceIn(0.01, 1.0)
          val h = (b.height().toDouble() / bitmap.height).coerceIn(0.01, 1.0)
          mapOf(
            "x" to minOf(x, 1.0 - w),
            "y" to minOf(y, 1.0 - h),
            "width" to w,
            "height" to h
          )
        }
        .sortedByDescending { it["width"]!! * it["height"]!! }
        .take(3)
    } catch (_: Exception) {
      emptyList()
    } finally {
      bitmap.recycle()
    }
  }
}
