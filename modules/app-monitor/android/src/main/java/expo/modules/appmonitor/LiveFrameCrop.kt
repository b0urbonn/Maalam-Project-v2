package expo.modules.appmonitor

/** Square region of a live screen frame that Stage 1 should see. */
data class LiveFrameCrop(val x: Int, val y: Int, val side: Int)

// Midpoints of the ranges in training/evaluation/v4/VERSION_DETAILS.md:
// status/app bar ~10-12%, nav/caption bar ~15-18%.
private const val TOP_BAR = 0.11
private const val BOTTOM_BAR = 0.165

/**
 * Largest centered 1:1 crop of the video area. Portrait frames lose the top and
 * bottom bars first; landscape frames are treated as full-screen video.
 * Pure geometry, no Android types, so it can be unit tested on the JVM.
 */
fun liveFrameCrop(width: Int, height: Int): LiveFrameCrop {
  require(width > 0 && height > 0) { "Invalid frame size." }
  val portrait = height > width
  val top = if (portrait) (height * TOP_BAR).toInt() else 0
  val bottom = if (portrait) (height * BOTTOM_BAR).toInt() else 0
  val areaHeight = height - top - bottom
  val side = minOf(width, areaHeight)
  return LiveFrameCrop((width - side) / 2, top + (areaHeight - side) / 2, side)
}
