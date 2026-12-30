import { supportsScrollShield } from '@/ai/ScrollShieldEngine';

/** Readiness check for the built-in on-device ScrollShield TFLite detector. */
export function useDetectorStatus(): { problem: string | null } {
  if (!supportsScrollShield) {
    return {
      problem: 'ScrollShield on-device TFLite runs in the Android app build.',
    };
  }
  return { problem: null };
}
