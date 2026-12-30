package expo.modules.appmonitor

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.net.Uri
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import kotlin.math.ceil
import kotlin.math.floor

/** Crops and highlights model-localized evidence; it does not classify AI authorship. */
object ScreenRegionCropper {
  @Synchronized
  fun crop(context: Context, uri: String, regions: List<Map<String, Double>>): List<String?> {
    val bitmap = decode(privateFile(context, uri))
    try {
      return regions.take(4).map { region ->
        val box = pixelBox(region, bitmap.width, bitmap.height) ?: return@map null
        val crop = Bitmap.createBitmap(bitmap, box.left, box.top, box.width(), box.height())
        try {
          val preview = scaleLongEdge(crop, 512)
          try { save(context, preview, 82) }
          finally { if (preview !== crop) preview.recycle() }
        } finally { if (crop !== bitmap) crop.recycle() }
      }
    } finally { bitmap.recycle() }
  }

  /** Draws a highlight box around each detected region on the full frame and
   *  saves the annotated JPEG, so the alert can show exactly where the flag is. */
  fun annotate(context: Context, uri: String, regions: List<Map<String, Double>>): String? {
    val bitmap = runCatching { decode(privateFile(context, uri)) }.getOrNull() ?: return null
    var preview: Bitmap? = null
    return try {
      val boxes = regions.take(4).mapNotNull { pixelBox(it, bitmap.width, bitmap.height) }
      if (boxes.isEmpty()) return null
      val scaled = scaleLongEdge(bitmap, 768)
      // A Canvas needs a mutable bitmap; decoded ones are not.
      val frame = scaled.copy(Bitmap.Config.ARGB_8888, true)
      if (scaled !== bitmap) scaled.recycle()
      preview = frame
      val scale = frame.width.toFloat() / bitmap.width
      val stroke = maxOf(3f, bitmap.width * 0.006f)
      val canvas = Canvas(frame)
      val paint = Paint().apply { style = Paint.Style.STROKE }
      for (box in boxes) {
        val left = box.left * scale
        val top = box.top * scale
        val right = maxOf(left + 2f, box.right * scale)
        val bottom = maxOf(top + 2f, box.bottom * scale)
        paint.color = Color.BLACK
        paint.strokeWidth = stroke * 3
        canvas.drawRect(left, top, right, bottom, paint)
        paint.color = Color.rgb(0, 217, 255)
        paint.strokeWidth = stroke
        canvas.drawRect(left, top, right, bottom, paint)
      }
      save(context, frame, 80)
    } catch (_: Exception) { null }
    finally { preview?.recycle(); bitmap.recycle() }
  }

  private fun privateFile(context: Context, uri: String): File {
    val parsed = Uri.parse(uri)
    require(parsed.scheme == "file") { "Only private captured files may be cropped." }
    val source = File(requireNotNull(parsed.path)).canonicalFile
    val cache = context.cacheDir.canonicalFile.path + File.separator
    val documents = context.filesDir.canonicalFile.path + File.separator
    require(source.path.startsWith(cache) || source.path.startsWith(documents)) { "Screenshot is outside app storage." }
    require(source.length() <= 14L * 1024 * 1024) { "Screenshot is too large." }
    return source
  }

  /** Decodes to at most roughly 2 megapixels. */
  private fun decode(source: File): Bitmap {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(source.path, options)
    require(options.outWidth > 0 && options.outHeight > 0) { "Invalid screenshot." }
    options.inSampleSize = 1
    while ((options.outWidth / options.inSampleSize).toLong() * (options.outHeight / options.inSampleSize) > 2_000_000) options.inSampleSize *= 2
    options.inJustDecodeBounds = false
    return requireNotNull(BitmapFactory.decodeFile(source.path, options)) { "Screenshot could not be decoded." }
  }

  /** Converts a 0-1 region to pixels, or null when it is not a valid region. */
  private fun pixelBox(region: Map<String, Double>, imageWidth: Int, imageHeight: Int): Rect? {
    val x = region["x"] ?: return null
    val y = region["y"] ?: return null
    val width = region["width"] ?: return null
    val height = region["height"] ?: return null
    if (listOf(x, y, width, height).any { !it.isFinite() } || x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1.001 || y + height > 1.001) return null
    val left = floor(x * imageWidth).toInt().coerceIn(0, imageWidth - 1)
    val top = floor(y * imageHeight).toInt().coerceIn(0, imageHeight - 1)
    val right = ceil((x + width) * imageWidth).toInt().coerceIn(left + 1, imageWidth)
    val bottom = ceil((y + height) * imageHeight).toInt().coerceIn(top + 1, imageHeight)
    return Rect(left, top, right, bottom)
  }

  private fun scaleLongEdge(source: Bitmap, max: Int): Bitmap {
    val scale = max.toDouble() / maxOf(source.width, source.height)
    if (scale >= 1.0) return source
    return Bitmap.createScaledBitmap(
      source,
      (source.width * scale).toInt().coerceAtLeast(1),
      (source.height * scale).toInt().coerceAtLeast(1),
      true
    )
  }

  private fun save(context: Context, bitmap: Bitmap, quality: Int): String? {
    val file = File(File(context.filesDir, "detection-crops").apply { mkdirs() }, "${UUID.randomUUID()}.jpg")
    return try {
      FileOutputStream(file).use { check(bitmap.compress(Bitmap.CompressFormat.JPEG, quality, it)) }
      Uri.fromFile(file).toString()
    } catch (_: Exception) { file.delete(); null }
  }
}
