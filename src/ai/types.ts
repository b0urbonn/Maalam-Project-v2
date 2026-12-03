export type ChatRole = 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
  /** Local file URI of an attached image. */
  imageUri?: string;
  /** Local file URI of a voice-message recording. */
  audioUri?: string;
  /** Local file URI of a video clip. */
  videoUri?: string;
}

/** How much of the model's context window the conversation uses. */
export interface ContextUsage {
  usedTokens: number;
  /** Context window size; undefined if the provider doesn't report it. */
  maxTokens?: number;
  /** True when counted locally (chars / 4) rather than by the model. */
  estimated?: boolean;
}

export interface GenerateOptions {
  systemPrompt?: string;
  signal?: AbortSignal;
  /** Called once per streamed token/chunk. */
  onToken: (t: string) => void;
  conversationId: string;
  /** Clear a failed streamed attempt before a retry. */
  onReset?: () => void;
  /** Called after a reply with the provider's real token usage, if known. */
  onContext?: (usage: ContextUsage) => void;
  /** Called with the model that answered once the response starts (cloud). */
  onModel?: (model: string) => void;
}

/**
 * Conversational chatbot provider (Gemini Cloud).
 * Detection & scanning run exclusively on-device via ScrollShieldEngine.
 */
export interface ChatProvider {
  id: 'cloud';
  label: string;
  requiresNetwork: boolean;
  generate(
    history: ChatMessage[],
    opts: GenerateOptions
  ): Promise<string>;
}
