// Interprets the raw numbers measured by MaalamAudioTestService.

export interface AudioTestResult {
  testedAt: number;
  elapsedMs: number;
  /** Time any app on the device was playing media (Android hides which one). */
  playingMs: number;
  /** Time sound from the tested app was actually captured. */
  soundMs: number;
  /** Loudest captured 16-bit sample (0..32768). */
  peak: number;
  appVersion: string;
  androidVersion: string;
  device: string;
  error?: string;
}

export interface AudioTestState {
  running: string | null;
  results: Record<string, AudioTestResult>;
}

export type AudioTestVerdict = 'captured' | 'silent' | 'inconclusive' | 'error';

const MIN_SOUND_MS = 1_000;
const MIN_PLAYING_MS = 5_000;

/**
 * 'silent' means media was playing but none arrived from the tested app. That
 * is what a blocked app looks like, but it is not proof: another app may have
 * been the one playing, so the UI asks for a repeat.
 */
export function audioTestVerdict(result: AudioTestResult): AudioTestVerdict {
  if (result.soundMs >= MIN_SOUND_MS) return 'captured';
  if (result.error) return 'error';
  return result.playingMs >= MIN_PLAYING_MS ? 'silent' : 'inconclusive';
}

const NUMBERS = ['testedAt', 'elapsedMs', 'playingMs', 'soundMs', 'peak'] as const;

export function parseAudioTestResults(json: string): Record<string, AudioTestResult> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== 'object') return {};
  return Object.fromEntries(
    Object.entries(parsed).filter(
      ([, value]) => value && NUMBERS.every((key) => typeof value[key] === 'number')
    )
  );
}
