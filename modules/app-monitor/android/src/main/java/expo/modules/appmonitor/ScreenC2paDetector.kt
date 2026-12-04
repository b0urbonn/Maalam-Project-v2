package expo.modules.appmonitor

import android.content.Context
import android.net.Uri
import java.io.File

/**
 * Lightweight C2PA / Content Credentials scanner for captured frames.
 *
 * AI generators (OpenAI, Adobe Firefly, Google, Midjourney, Kling, etc.) embed
 * a signed JUMBF manifest in JPEG APP11 segments or PNG c2pa chunks. Full CBOR
 * parsing is out of scope on-device, so we scan the raw bytes for the manifest
 * markers and known generative-tool signatures — enough to warn "this file
 * carries AI-generation credentials" without verifying signatures.
 */
object ScreenC2paDetector {

  private val MANIFEST_MARKERS = listOf(
    "c2pa".toByteArray(),
    "JUMBF".toByteArray(),
    "cawg".toByteArray()
  )

  private val AI_MARKERS = listOf(
    "trainedalgorithmicmedia",
    "algorithmicmedia",
    "com.openai",
    "openai.com",
    "gpt-image",
    "dall-e",
    "dalle",
    "firefly",
    "midjourney",
    "stability.ai",
    "stable diffusion",
    "stablediffusion",
    "leonardo.ai",
    "ideogram",
    "recraft",
    "flux",
    "black-forest-labs",
    "runwayml",
    "runway",
    "pika",
    "luma",
    "kling",
    "hailuo",
    "minimax",
    "vidu",
    "sora",
    "veo",
    "deepmind",
    "synthid",
    "aigenerated",
    "ai_generated",
    "c2pa.ai"
  ).map { it.toByteArray() }

  private val AI_MARKER_NAMES = listOf(
    "trainedAlgorithmicMedia", "algorithmicMedia", "com.openai", "openai.com",
    "gpt-image", "dall-e", "dalle", "firefly", "midjourney", "stability.ai",
    "stable diffusion", "stablediffusion", "leonardo.ai", "ideogram", "recraft",
    "flux", "black-forest-labs", "runwayml", "runway", "pika", "luma", "kling",
    "hailuo", "minimax", "vidu", "sora", "veo", "deepmind", "synthid",
    "aiGenerated", "ai_generated", "c2pa.ai"
  )

  private const val MAX_SCAN_BYTES = 20L * 1024 * 1024

  /**
   * Returns a map with:
   *  - hasManifest: a C2PA manifest was found in the file
   *  - aiGenerated: manifest strings indicate AI/synthetic generation
   *  - markers: matched AI marker names (for display/debug)
   */
  fun detect(context: Context, uri: String): Map<String, Any?> {
    val parsed = Uri.parse(uri)
    if (parsed.scheme != "file") return emptyMap()
    val source = File(parsed.path ?: return emptyMap()).canonicalFile
    val cache = context.cacheDir.canonicalFile.path + File.separator
    val documents = context.filesDir.canonicalFile.path + File.separator
    if (!source.path.startsWith(cache) && !source.path.startsWith(documents)) return emptyMap()
    if (!source.isFile || source.length() > MAX_SCAN_BYTES) return emptyMap()

    val bytes = source.readBytes()
    if (bytes.size < 32) return emptyMap()

    val hasManifest = MANIFEST_MARKERS.any { contains(bytes, it) }
    if (!hasManifest) return mapOf("hasManifest" to false)

    val matched = mutableListOf<String>()
    for (i in AI_MARKERS.indices) {
      if (containsCaseInsensitive(bytes, AI_MARKERS[i])) {
        matched.add(AI_MARKER_NAMES[i])
        if (matched.size >= 6) break
      }
    }
    return mapOf(
      "hasManifest" to true,
      "aiGenerated" to matched.isNotEmpty(),
      "markers" to matched
    )
  }

  /** Case-insensitive substring search over raw bytes. */
  private fun containsCaseInsensitive(haystack: ByteArray, needle: ByteArray): Boolean {
    if (needle.isEmpty() || haystack.size < needle.size) return false
    outer@ for (i in 0..haystack.size - needle.size) {
      for (j in needle.indices) {
        val a = haystack[i + j].toInt() and 0xFF
        val b = needle[j].toInt() and 0xFF
        val lower = if (a in 65..90) a + 32 else a
        if (lower != b) continue@outer
      }
      return true
    }
    return false
  }

  private fun contains(haystack: ByteArray, needle: ByteArray): Boolean {
    if (needle.isEmpty() || haystack.size < needle.size) return false
    outer@ for (i in 0..haystack.size - needle.size) {
      for (j in needle.indices) {
        if (haystack[i + j] != needle[j]) continue@outer
      }
      return true
    }
    return false
  }
}
