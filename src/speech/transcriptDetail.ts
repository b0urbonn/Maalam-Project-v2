import type { StepState } from '@/detection/process';
import type { ExtractedAudioSignals, LiveSpeech } from '@/monitor/native';

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

const pace = (audioMs: number, tookMs: number) =>
  `${seconds(audioMs)} of sound transcribed in ${seconds(tookMs)} on this phone.`;

/** What the speech step shows for an audio or video file. */
export function fileSpeechDetail(audio: ExtractedAudioSignals): { state: StepState; detail: string } {
  if (audio.engine === 'no_audio') return { state: 'skipped', detail: 'This file has no sound.' };
  if (audio.engine === 'none') {
    return { state: 'skipped', detail: 'Download the speech model to transcribe Filipino and English.' };
  }
  if (!audio.speechTranscript.trim()) return { state: 'done', detail: 'No clear speech was heard.' };
  return {
    state: 'done',
    detail:
      pace(audio.durationMs, audio.tookMs) +
      (audio.engine === 'phone' ? ' Used the phone\'s own recognizer.' : '') +
      ' Some words may be wrong.',
  };
}

/** What the speech step shows during a live scan. */
export function liveSpeechDetail(speech: LiveSpeech): { state: StepState; detail: string } {
  switch (speech.state) {
    case 'off':
      return { state: 'skipped', detail: 'Sound is heard only while you share the screen from Scan > Live.' };
    case 'unsupported':
      return { state: 'skipped', detail: 'Hearing other apps needs Android 10 or later.' };
    case 'no_model':
      return { state: 'skipped', detail: 'Download the speech model in Maalam to transcribe live.' };
    case 'no_permission':
      return { state: 'skipped', detail: 'Allow the microphone permission so Android lets Maalam hear the video.' };
    case 'loading':
      return { state: 'running', detail: 'Loading the speech model.' };
    case 'error':
      return { state: 'failed', detail: speech.message || 'Live transcription stopped.' };
  }
  if (!speech.text) {
    return {
      state: speech.state === 'transcribing' ? 'running' : 'done',
      detail:
        speech.state === 'silent' ? 'No sound is reaching Maalam. The app may block it.' : 'Listening. No clear speech yet.',
    };
  }
  return {
    state: 'done',
    detail:
      'Last 30 seconds. ' +
      pace(speech.audioMs, speech.tookMs) +
      (speech.skippedMs > 0 ? ` ${seconds(speech.skippedMs)} skipped because the phone fell behind.` : ''),
  };
}
