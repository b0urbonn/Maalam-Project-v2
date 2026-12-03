import type { Settings } from '../settings/storage';
import { createGeminiProvider } from './gemini';
import type { ChatProvider } from './types';

/**
 * Chatbot provider (Gemini Cloud).
 * All scans and live screen/app monitoring use the built-in ScrollShield TFLite engine.
 */
export function getProvider(settings: Settings): ChatProvider {
  return createGeminiProvider({
    apiKey: settings.geminiApiKey,
    model: settings.geminiModel,
  });
}

export type { ChatMessage, ChatProvider, ContextUsage } from './types';
