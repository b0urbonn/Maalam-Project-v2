// Optional cloud second opinion: sends ONE flagged frame + extracted text to
// a self-hosted Ollama vision model (e.g. Qwen2.5-VL on the user's LAN) and
// returns a structured verdict. The on-device pipeline stays authoritative —
// this only ADDS a finding when the cloud model sees something the small
// TFLite models missed (e.g. a video promoting a scam visually). Any failure
// (offline, timeout, bad JSON) returns null and the on-device verdict stands.
import * as FileSystem from 'expo-file-system/legacy';

export interface CloudVerdict {
  /** Model thinks the media itself is AI-generated/synthetic. */
  aiGenerated: boolean;
  /** Model thinks the content promotes a scam / unsafe offer. */
  scam: boolean;
  /** 0..1 self-reported confidence. */
  confidence: number;
  /** Short Taglish explanation of what looks suspicious. */
  reason: string;
}

const PROMPT = `You are a content-safety analyst reviewing a screenshot/frame captured from a social media app, plus text extracted from it (OCR + any transcript). The on-device scanner already flagged this content — your job is a second opinion focused on what the small models cannot see:

1. Does the VISIBLE content promote anything unsafe or potentially a scam? Look at images, prices, payment instructions (GCash/Maya/bank), urgency tactics, impersonation of banks/government/celebrities, too-good-to-be-true offers, suspicious links.
2. Does the media look AI-generated or manipulated (faces, scenes)?

Reply with ONLY JSON, no markdown:
{"ai_generated": true/false, "scam": true/false, "confidence": 0.0-1.0, "reason": "one short Taglish sentence saying what specifically looks suspicious, or 'walang nakitang issues'"}`;

function parseVerdict(raw: string): CloudVerdict | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const j = JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
    return {
      aiGenerated: j.ai_generated === true,
      scam: j.scam === true,
      confidence: typeof j.confidence === 'number' ? Math.max(0, Math.min(1, j.confidence)) : 0.5,
      reason: typeof j.reason === 'string' ? j.reason.slice(0, 300) : '',
    };
  } catch {
    return null;
  }
}

/** Returns the cloud verdict, or null when unreachable/disabled/failed. */
export async function cloudVerifyFrame(
  imageUri: string | undefined,
  contextText: string,
  endpoint: string,
  model: string,
  signal?: AbortSignal
): Promise<CloudVerdict | null> {
  if (!imageUri || !endpoint.trim()) return null;
  try {
    const b64 = await FileSystem.readAsStringAsync(imageUri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const text =
      `${PROMPT}\n\nExtracted on-screen text (may be partial):\n${contextText.slice(0, 2000) || '(none)'}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort);
    try {
      const res = await fetch(`${endpoint.replace(/\/+$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'user', content: text, images: [b64] },
          ],
          stream: false,
          keep_alive: '30m',
          options: { num_predict: 220, temperature: 0, num_ctx: 8192 },
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { message?: { content?: string } };
      return parseVerdict(json.message?.content ?? '');
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
    }
  } catch {
    return null;
  }
}
