package expo.modules.appmonitor

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.io.Closeable
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.sqrt

const val SPEECH_RATE = 16_000
private const val LEVEL_WINDOW = SPEECH_RATE / 10

/** Omnilingual ASR 300M CTC (int8, Apache-2.0): 16 kHz mono speech to text, fully
 *  offline. It detects no language, so Filipino, English and Taglish share one path. */
class CtcSpeechModel(modelPath: String, tokenLines: List<String>, threads: Int) : Closeable {
  private val environment = OrtEnvironment.getEnvironment()
  private val session: OrtSession = OrtSession.SessionOptions().use { options ->
    options.setIntraOpNumThreads(threads)
    environment.createSession(modelPath, options)
  }
  private val tokens = parseTokens(tokenLines)

  fun transcribe(samples: ShortArray): String {
    if (samples.size < SPEECH_RATE / 4) return ""
    val input = ByteBuffer.allocateDirect(samples.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
    input.put(normalize(samples)).rewind()
    OnnxTensor.createTensor(environment, input, longArrayOf(1, samples.size.toLong())).use { tensor ->
      session.run(mapOf("x" to tensor)).use { output ->
        val logits = output[0] as OnnxTensor
        val shape = logits.info.shape
        val frames = shape[1].toInt()
        val classes = shape[2].toInt()
        val values = logits.floatBuffer
        val best = IntArray(frames) { frame ->
          var top = 0
          var topValue = Float.NEGATIVE_INFINITY
          for (index in 0 until classes) {
            val value = values.get(frame * classes + index)
            if (value > topValue) { topValue = value; top = index }
          }
          top
        }
        return decodeCtc(best, tokens)
      }
    }
  }

  override fun close() = session.close()
}

/** Each line is "<token> <id>"; the token itself may be a space. */
internal fun parseTokens(lines: List<String>): Map<Int, String> =
  lines.filter { it.isNotEmpty() }.associate { line ->
    val split = line.lastIndexOf(' ')
    line.substring(split + 1).toInt() to line.substring(0, split)
  }

/** Greedy CTC: drop repeats, then blanks (id 0) and the other special tokens (1 to 3). */
internal fun decodeCtc(ids: IntArray, tokens: Map<Int, String>): String {
  val text = StringBuilder()
  var previous = -1
  for (id in ids) {
    if (id != previous && id > 3) text.append(tokens[id].orEmpty())
    previous = id
  }
  return text.toString().trim().replace(Regex("\\s+"), " ")
}

/** Zero mean and unit variance per clip, as the model was trained. */
internal fun normalize(samples: ShortArray): FloatArray {
  var sum = 0.0
  for (sample in samples) sum += sample
  val mean = sum / samples.size
  var squares = 0.0
  for (sample in samples) squares += (sample - mean) * (sample - mean)
  // 32768^2 * 1e-5 matches the model's epsilon on -1..1 audio.
  val deviation = sqrt(squares / samples.size + 32768.0 * 32768.0 * 1e-5)
  return FloatArray(samples.size) { ((samples[it] - mean) / deviation).toFloat() }
}

internal fun rms(samples: ShortArray, from: Int = 0, to: Int = samples.size): Double {
  if (to <= from) return 0.0
  var squares = 0.0
  for (index in from until to) squares += samples[index].toDouble() * samples[index]
  return sqrt(squares / (to - from))
}

/** Where to end a chunk: the quietest point in its last third, so that words are
 *  rarely cut in half. */
internal fun quietestCut(samples: ShortArray, from: Int, chunk: Int): Int {
  val end = from + chunk
  if (end >= samples.size) return samples.size
  var cut = end
  var lowest = Double.MAX_VALUE
  var start = end - chunk / 3
  while (start + LEVEL_WINDOW <= end) {
    val level = rms(samples, start, start + LEVEL_WINDOW)
    if (level < lowest) { lowest = level; cut = start + LEVEL_WINDOW / 2 }
    start += LEVEL_WINDOW / 2
  }
  return cut
}
