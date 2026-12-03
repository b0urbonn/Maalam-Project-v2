// Runs captured screen frames and user-staged scans through the built-in
// on-device ScrollShield 2-Stage TFLite pipeline (zero network, zero API key).
import {
  decodeBase64Bytes,
  extractUrlsFromText,
  getScrollShieldEngine,
  mapScrollShieldToVerdict,
  supportsScrollShield,
  type ScrollShieldResult,
} from '@/ai/ScrollShieldEngine';
import {
  extractAudioSignals,
  extractImageSignals,
  extractVideoSignals,
  type DetectedRegion,
  type MonitorFinding,
  type MonitorResult,
} from '@/monitor/native';
import type { Settings } from '@/settings/storage';

export interface MonitorFrame {
  frameId: string;
  packageName: string;
  appLabel: string;
  imageUri?: string;
  screenText?: string;
  capturedAt?: number;
}

export type Verdict = 'deepfake' | 'ai_generated' | 'harmful' | 'safe';

export interface ParsedVerdict {
  flagged: boolean;
  verdict: Verdict;
  confidence: number;
  summary: string;
  findings: MonitorFinding[];
}

type RawResult = Omit<MonitorResult, 'detectionId'>;

const clampConfidence = (v: unknown) =>
  Math.max(0, Math.min(100, Math.round(typeof v === 'number' ? v : 0)));

const VALID_CATEGORIES = new Set(['deepfake', 'ai_generated', 'harmful']);
const VALID_VERDICTS = new Set([...VALID_CATEGORIES, 'safe']);

function parseRegion(value: unknown): DetectedRegion | undefined {
  if (!value || typeof value !== 'object') return;
  const { x, y, width, height } = value as Record<string, unknown>;
  if (![x, y, width, height].every((v) => typeof v === 'number' && Number.isFinite(v))) return;
  const region = { x, y, width, height } as DetectedRegion;
  if (
    region.x < 0 ||
    region.y < 0 ||
    region.width <= 0 ||
    region.height <= 0 ||
    region.x + region.width > 1 ||
    region.y + region.height > 1
  ) {
    return;
  }
  return region;
}

/** Parse a JSON verdict block (retained for helper compatibility). */
export function parseVerdict(text: string): ParsedVerdict | null {
  const cleaned = text.replace(/```(?:json)?/g, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
  const verdict: Verdict = VALID_VERDICTS.has(json.verdict as string)
    ? (json.verdict as Verdict)
    : 'safe';
  const rawFindings = Array.isArray(json.findings) ? json.findings : [];
  const findings: MonitorFinding[] = rawFindings
    .slice(0, 12)
    .filter((f): f is Record<string, unknown> => typeof f === 'object' && f !== null)
    .map((f) => ({
      category: VALID_CATEGORIES.has(f.category as string)
        ? (f.category as MonitorFinding['category'])
        : 'harmful',
      label:
        typeof f.label === 'string' && f.label.trim() ? f.label : 'Flagged content',
      confidence: clampConfidence(f.confidence),
      region: parseRegion(f.region),
      description: typeof f.description === 'string' ? f.description : '',
    }))
    .filter((f) => f.confidence > 0);
  return {
    flagged: json.flagged === true && verdict !== 'safe',
    verdict,
    confidence: clampConfidence(json.confidence),
    summary: typeof json.summary === 'string' ? json.summary : '',
    findings,
  };
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error('Scan cancelled.');
  }
}

/**
 * Analyse one live captured screen frame with ScrollShield's rolling 4-frame cascade.
 * Returns a flagged verdict (>= 60 confidence) or null when safe.
 */
export async function analyzeFrame(
  frame: MonitorFrame,
  settings: Settings,
  signal?: AbortSignal
): Promise<RawResult | null> {
  if (!supportsScrollShield) {
    throw new Error('ScrollShield runs natively in the Android app.');
  }
  throwIfAborted(signal);

  const engine = await getScrollShieldEngine(settings.localBackend);
  const accessibilityText = frame.screenText?.trim() ?? '';
  const accessibilityUrls = extractUrlsFromText(accessibilityText);

  if (frame.imageUri) {
    // Fast Stage-1 pass first: decode 192x192 RGB without OCR unless Stage 2 wakes up!
    const fastSignals = await extractImageSignals(frame.imageUri, false);
    throwIfAborted(signal);

    const rgbBytes = decodeBase64Bytes(fastSignals.rgbBase64);
    engine.pushFrame(rgbBytes, frame.packageName);

    const hasSuspiciousLinks = accessibilityUrls.length > 0;
    const result = await engine.evaluateCurrentScrollClip(
      async () => {
        // Executed ONLY when Stage 1 flags AI/Deepfake OR visible URLs warrant Stage 2 phishing check
        const ocrSignals = frame.imageUri
          ? await extractImageSignals(frame.imageUri, true)
          : { ocrText: '', urls: [] as string[] };
        const mergedText = [accessibilityText, ocrSignals.ocrText]
          .filter(Boolean)
          .join('\n');
        const mergedUrls = [
          ...new Set([...accessibilityUrls, ...(ocrSignals.urls ?? [])]),
        ];
        return {
          ocrScreenText: mergedText,
          visibleUrls: mergedUrls,
        };
      },
      0.55,
      0.52,
      hasSuspiciousLinks
    );

    const mapped = mapScrollShieldToVerdict(result, { kind: 'live' });
    if (!mapped.flagged || mapped.confidence < 60) return null;
    return mapped as RawResult;
  }

  // Fallback if only accessibility text is available on an older Android build (< API 30)
  if (!accessibilityText) return null;
  const textResult = engine.evaluateTextSignals(
    { ocrScreenText: accessibilityText, visibleUrls: accessibilityUrls },
    0.55
  );
  const mapped = mapScrollShieldToVerdict(textResult, { kind: 'text' });
  if (!mapped.flagged || mapped.confidence < 60) return null;
  return mapped as RawResult;
}

export interface ScanInput {
  kind: 'image' | 'video' | 'audio' | 'text';
  uri?: string;
  text?: string;
}

function rankResultThreat(r: ScrollShieldResult): number {
  const s1Fake = r.stage1.label !== 'Real' ? r.stage1.fakeConfidence : 0;
  const s2Harm = r.stage2?.isHarmful ? r.stage2.harmConfidence + 0.25 : 0;
  return Math.max(s1Fake, s2Harm);
}

/**
 * Analyse a user-staged manual scan (Image, Video, Audio, or Text) entirely offline
 * using ScrollShield's 2-stage on-device TFLite models.
 */
export async function analyzeContent(
  input: ScanInput,
  settings: Settings,
  signal?: AbortSignal
): Promise<ParsedVerdict> {
  if (!supportsScrollShield) {
    throw new Error(
      'ScrollShield on-device TFLite runs in the Android app build.'
    );
  }
  throwIfAborted(signal);
  const engine = await getScrollShieldEngine(settings.localBackend);
  throwIfAborted(signal);

  if (input.kind === 'text') {
    const rawText = (input.text ?? '').trim();
    if (!rawText) {
      throw new Error('Enter or paste text to scan.');
    }
    const urls = extractUrlsFromText(rawText);
    const result = engine.evaluateTextSignals(
      { ocrScreenText: rawText, visibleUrls: urls },
      0.50
    );
    return mapScrollShieldToVerdict(result, { kind: 'text' });
  }

  if (!input.uri) {
    throw new Error(`Select a ${input.kind} file to scan.`);
  }

  if (input.kind === 'image') {
    const img = await extractImageSignals(input.uri, true);
    throwIfAborted(signal);
    const keyframeBytes = decodeBase64Bytes(img.rgbBase64);
    const clipBytes = img.scrollClipBase64
      ? decodeBase64Bytes(img.scrollClipBase64)
      : keyframeBytes;

    const result = engine.evaluateClipOnce(
      clipBytes,
      keyframeBytes,
      {
        ocrScreenText: img.ocrText,
        visibleUrls: img.urls,
      },
      0.50,
      0.50,
      true
    );
    return mapScrollShieldToVerdict(result, { kind: 'image' });
  }

  if (input.kind === 'video') {
    const vid = await extractVideoSignals(input.uri);
    throwIfAborted(signal);
    const keyframeBytes = decodeBase64Bytes(vid.keyframeBase64);
    const signals = {
      speechTranscript: vid.speechTranscript,
      ocrScreenText: vid.ocrText,
      visibleUrls: vid.urls,
    };

    let bestResult: ScrollShieldResult | null = null;
    for (const clipB64 of vid.clipsBase64) {
      throwIfAborted(signal);
      const clipBytes = decodeBase64Bytes(clipB64);
      const candidate = engine.evaluateClipOnce(
        clipBytes,
        keyframeBytes,
        signals,
        0.50,
        0.50,
        true
      );
      if (!bestResult || rankResultThreat(candidate) > rankResultThreat(bestResult)) {
        bestResult = candidate;
      }
    }

    if (!bestResult) {
      throw new Error('Could not evaluate frames from this video clip.');
    }

    return mapScrollShieldToVerdict(bestResult, {
      kind: 'video',
      syntheticAudioScore: vid.syntheticAudioScore,
      audioArtifacts: vid.audioArtifacts,
      hasSpeechTranscript: Boolean(vid.speechTranscript?.trim()),
    });
  }

  // input.kind === 'audio'
  const aud = await extractAudioSignals(input.uri);
  throwIfAborted(signal);
  const transcript = aud.speechTranscript?.trim() ?? '';

  const result: ScrollShieldResult = transcript
    ? engine.evaluateTextSignals(
        { speechTranscript: transcript, visibleUrls: aud.urls },
        0.50
      )
    : {
        stage1: {
          label: 'Real',
          fakeConfidence: 0,
          probabilities: { Real: 1, AI_Generated_Video: 0, Face_Deepfake: 0 },
        },
        stage2Triggered: false,
        severity: 'SAFE_AUTHENTIC',
        latencyMs: 0,
      };

  return mapScrollShieldToVerdict(result, {
    kind: 'audio',
    syntheticAudioScore: aud.syntheticAudioScore,
    audioArtifacts: aud.audioArtifacts,
    hasSpeechTranscript: Boolean(transcript),
  });
}
