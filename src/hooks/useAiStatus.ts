import { supportsScrollShield } from '@/ai/ScrollShieldEngine';
import { useNetwork } from '@/hooks/useNetwork';
import { useSettings } from '@/settings/SettingsContext';

export interface AiStatus {
  /** Why the Gemini Cloud chatbot can't answer right now, or null if it can. */
  problem: string | null;
  isOnline: boolean;
}

/** Readiness check for the Gemini Cloud Assistant Chatbot. */
export function useAiStatus(): AiStatus {
  const { settings } = useSettings();
  const { isOnline } = useNetwork();

  let problem: string | null = null;
  if (!isOnline) {
    problem =
      "You're offline — Assistant chat uses Gemini Cloud. Use Scan for offline ScrollShield detection.";
  } else if (!settings.geminiApiKey) {
    problem = 'No Gemini API key set for Assistant chat.';
  }

  return { problem, isOnline };
}

/** Readiness check for the built-in on-device ScrollShield TFLite detector. */
export function useDetectorStatus(): { problem: string | null } {
  if (!supportsScrollShield) {
    return {
      problem: 'ScrollShield on-device TFLite runs in the Android app build.',
    };
  }
  return { problem: null };
}
