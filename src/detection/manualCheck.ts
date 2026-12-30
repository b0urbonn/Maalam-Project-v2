// Manual mode in the floating bubble: checks pasted text, a public link or an
// attached file with the on-device detector. Only opening a link uses the network.
import { analyzeContent, type ParsedVerdict, type ScanInput } from '@/detection/analyze';
import { readPublicLink } from '@/detection/publicLink';
import type { Settings } from '@/settings/storage';

export interface CheckAttachment {
  kind: 'image' | 'video' | 'audio';
  uri: string;
}

const VERDICT_LABEL: Record<ParsedVerdict['verdict'], string> = {
  deepfake: 'Possible deepfake',
  ai_generated: 'Possibly AI-generated',
  harmful: 'Possible scam or harmful content',
  safe: 'No warning signs found',
};

/** Prefer a flagged result, then the more confident one. */
export function strongestVerdict(results: ParsedVerdict[]): ParsedVerdict {
  return results.reduce((best, next) =>
    next.flagged !== best.flagged
      ? next.flagged ? next : best
      : next.confidence > best.confidence ? next : best
  );
}

export function formatVerdict(result: ParsedVerdict, note = ''): string {
  if (!result.flagged) {
    return ['No warning signs found. This does not prove that the content is safe.', note]
      .filter(Boolean)
      .join('\n\n');
  }
  const signs = result.findings.slice(0, 3).map((f) => `• ${f.label}`).join('\n');
  return [`${VERDICT_LABEL[result.verdict]} · ${result.confidence}%`, result.summary, signs, note]
    .filter(Boolean)
    .join('\n\n');
}

export async function manualCheck(
  text: string,
  settings: Settings,
  signal?: AbortSignal,
  attachment?: CheckAttachment
): Promise<string> {
  const trimmed = text.trim();
  const url = attachment ? undefined : trimmed.match(/(?:https?:\/\/|www\.)[^\s<>]+/i)?.[0];
  const inputs: ScanInput[] = [];
  if (trimmed) inputs.push({ kind: 'text', text: trimmed });
  if (attachment) inputs.push(attachment);
  if (!inputs.length) throw new Error('Paste text or a link, or attach a screenshot.');

  let note = '';
  let dispose = async () => {};
  try {
    if (url) {
      try {
        const page = await readPublicLink(/^www\./i.test(url) ? `https://${url}` : url, signal);
        dispose = page.dispose;
        if (page.text) inputs.push({ kind: 'text', text: page.text });
        if (page.attachment) inputs.push(page.attachment);
        note = page.scope;
      } catch (error) {
        if (signal?.aborted) throw error;
        // The link itself is still checked when its page cannot be opened.
        note = `Only the text and link address were checked. ${error instanceof Error ? error.message : 'The page could not be opened.'}`;
      }
    }
    const results: ParsedVerdict[] = [];
    for (const input of inputs) results.push(await analyzeContent(input, settings, signal));
    return formatVerdict(strongestVerdict(results), note);
  } finally {
    await dispose();
  }
}
