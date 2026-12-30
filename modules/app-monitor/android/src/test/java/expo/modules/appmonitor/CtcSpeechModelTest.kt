package expo.modules.appmonitor

import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

class CtcSpeechModelTest {
  private val tokenFile = File("src/main/assets/omnilingual_tokens.txt")

  @Test fun parsesTokensIncludingTheSpace() {
    val tokens = parseTokens(tokenFile.readLines())
    assertEquals(9812, tokens.size)
    assertEquals(" ", tokens[4])
  }

  @Test fun decodesRepeatsBlanksAndSpaces() {
    val tokens = mapOf(4 to " ", 5 to "a", 6 to "b")
    assertEquals("aab a", decodeCtc(intArrayOf(0, 5, 5, 0, 5, 6, 6, 4, 0, 4, 5, 2, 0), tokens))
  }

  @Test fun cutsAtTheQuietestPoint() {
    val samples = ShortArray(SPEECH_RATE * 10) { if (it in 80_000..83_200) 0 else 5000 }
    val cut = quietestCut(samples, 0, SPEECH_RATE * 6)
    assertTrue("cut at $cut", cut in 80_000..83_200)
    assertEquals(samples.size, quietestCut(samples, cut, SPEECH_RATE * 8))
  }

  /** Runs only when SPEECH_MODEL and SPEECH_WAV point to local files. */
  @Test fun transcribesRealSpeech() {
    val model = System.getenv("SPEECH_MODEL")
    val wav = System.getenv("SPEECH_WAV")
    assumeTrue(model != null && wav != null)
    val bytes = File(wav!!).readBytes()
    val shorts = ShortArray((bytes.size - 44) / 2)
    ByteBuffer.wrap(bytes, 44, shorts.size * 2).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(shorts)
    CtcSpeechModel(model!!, tokenFile.readLines(), 2).use {
      val text = it.transcribe(shorts)
      println("TRANSCRIPT: $text")
      assertTrue(text, text.contains("hindi iyan totoo"))
    }
  }
}
