import type { LocalBackend } from '@/settings/storage';
import type {
  MultimodalExtractorFn,
  MultimodalSignals,
  ScrollShieldResult,
} from './scrollShieldHelpers';

export * from './scrollShieldHelpers';

export const supportsScrollShield = false;

export class ScrollShieldEngine {
  getActiveDelegate(): string {
    return 'unavailable';
  }
  async initialize(): Promise<void> {
    throw new Error('ScrollShield on-device TFLite runs in the Android app.');
  }
  resetScrollState(): void {}
  pushFrame(): void {}
  async evaluateCurrentScrollClip(
    _extractSignals: MultimodalExtractorFn
  ): Promise<ScrollShieldResult> {
    throw new Error('ScrollShield on-device TFLite runs in the Android app.');
  }
  evaluateClipOnce(
    _clipOrFrame: Uint8Array | Float32Array,
    _keyframeRgb: Uint8Array | Float32Array,
    _signals: MultimodalSignals
  ): ScrollShieldResult {
    throw new Error('ScrollShield on-device TFLite runs in the Android app.');
  }
  evaluateTextSignals(_signals: MultimodalSignals): ScrollShieldResult {
    throw new Error('ScrollShield on-device TFLite runs in the Android app.');
  }
}

export async function getScrollShieldEngine(
  _backend: LocalBackend = 'auto'
): Promise<ScrollShieldEngine> {
  throw new Error('ScrollShield on-device TFLite runs in the Android app.');
}

export function preloadScrollShieldEngine(_backend: LocalBackend = 'auto'): void {}
