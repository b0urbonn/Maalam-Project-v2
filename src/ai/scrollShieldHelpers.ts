import { toByteArray } from 'base64-js';
import type { MonitorFinding } from '@/monitor/native';

export type Stage1Class =
  | 'Real'
  | 'AI_Generated_Video'
  | 'Face_Deepfake'
  | 'NonVideo_UI_Scroll';

export type Stage2HarmClass =
  | 'Harmless'
  | 'Scam_Financial_Fraud'
  | 'Phishing_Malicious_Link'
  | 'Social_Engineering_Manipulation';

export type AlertSeverity =
  | 'SAFE_AUTHENTIC'
  | 'INFO_HARMLESS_AI'
  | 'WARNING_HARMFUL_AI'
  | 'CRITICAL_DEEPFAKE_SCAM';

export interface ScrollShieldResult {
  stage1: {
    label: Stage1Class;
    fakeConfidence: number; // 1 - P(Real)
    probabilities: Record<Stage1Class, number>;
  };
  stage2Triggered: boolean;
  stage2?: {
    harmLabel: Stage2HarmClass;
    isHarmful: boolean;
    harmConfidence: number; // 1 - P(Harmless)
    extractedSignalsPreview: string;
    probabilities: Record<Stage2HarmClass, number>;
  };
  severity: AlertSeverity;
  latencyMs: number;
}

export interface MultimodalSignals {
  speechTranscript?: string;
  ocrScreenText?: string;
  visibleUrls?: string[];
}

export type MultimodalExtractorFn = () => Promise<MultimodalSignals>;

export const IMG_SIZE = 192;
export const CLIP_LEN = 4;
export const FRAME_FLOATS = IMG_SIZE * IMG_SIZE * 3;
export const MAX_UTF8_BYTES = 512;

export const STAGE1_CLASSES: Stage1Class[] = [
  'Real',
  'AI_Generated_Video',
  'Face_Deepfake',
  'NonVideo_UI_Scroll',
];

export const STAGE2_CLASSES: Stage2HarmClass[] = [
  'Harmless',
  'Scam_Financial_Fraud',
  'Phishing_Malicious_Link',
  'Social_Engineering_Manipulation',
];

const URL_PATTERN =
  /\b(?:https?:\/\/[^\s"'<>]+|www\.[^\s"'<>]+|[a-z0-9][a-z0-9-]{1,61}\.(?:com|net|org|ph|gov|edu|io|co|me|app|dev|top|xyz|info|site|online|vip|link|click|shop|live|win|bet|cc|tk|ml|ga|cf)(?:\/[^\s"'<>]*)?)/gi;

/**
 * Zero-dependency UTF-8 encoder into fixed Int32Array(512) [0..255].
 * Handles English, Tagalog/Taglish, emojis, punycode URLs, and symbols natively.
 */
export function encodeUtf8Bytes(text: string): Int32Array {
  const out = new Int32Array(MAX_UTF8_BYTES);
  const trimmed = (text || '').trim();
  if (!trimmed) return out;

  let writeIdx = 0;
  for (let i = 0; i < trimmed.length && writeIdx < MAX_UTF8_BYTES; i++) {
    const code = trimmed.charCodeAt(i);
    if (code < 0x80) {
      out[writeIdx++] = code;
    } else if (code < 0x800 && writeIdx + 1 < MAX_UTF8_BYTES) {
      out[writeIdx++] = 0xc0 | (code >> 6);
      out[writeIdx++] = 0x80 | (code & 0x3f);
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < trimmed.length) {
      const next = trimmed.charCodeAt(++i);
      const cp = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
      if (writeIdx + 3 < MAX_UTF8_BYTES) {
        out[writeIdx++] = 0xf0 | (cp >> 18);
        out[writeIdx++] = 0x80 | ((cp >> 12) & 0x3f);
        out[writeIdx++] = 0x80 | ((cp >> 6) & 0x3f);
        out[writeIdx++] = 0x80 | (cp & 0x3f);
      }
    } else if (writeIdx + 2 < MAX_UTF8_BYTES) {
      out[writeIdx++] = 0xe0 | (code >> 12);
      out[writeIdx++] = 0x80 | ((code >> 6) & 0x3f);
      out[writeIdx++] = 0x80 | (code & 0x3f);
    }
  }
  return out;
}

export function decodeBase64Bytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  return toByteArray(clean);
}

export function extractUrlsFromText(text: string): string[] {
  if (!text || !text.trim()) return [];
  const matches = text.match(URL_PATTERN) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;)\]!?]+$/, '');
    if (cleaned.length >= 5 && !seen.has(cleaned.toLowerCase())) {
      seen.add(cleaned.toLowerCase());
      out.push(cleaned);
      if (out.length >= 8) break;
    }
  }
  return out;
}

export function combineSignalsText(signals: MultimodalSignals): string {
  const parts = [
    signals.speechTranscript?.trim() || '',
    signals.ocrScreenText?.trim() || '',
    ...(signals.visibleUrls ?? []).map((u) => u.trim()),
  ].filter(Boolean);
  return parts.join('\n').trim();
}

const HARM_META: Record<
  Exclude<Stage2HarmClass, 'Harmless'>,
  { label: string; description: string }
> = {
  Scam_Financial_Fraud: {
    label: 'Scam / Financial Fraud',
    description:
      'ScrollShield Stage 2 detected financial scam, investment lure, or social-engineering fraud patterns.',
  },
  Phishing_Malicious_Link: {
    label: 'Phishing / Malicious Link',
    description:
      'ScrollShield Stage 2 detected deceptive login UI, credential harvesting, or malicious links.',
  },
  Social_Engineering_Manipulation: {
    label: 'Social Engineering / Impersonation',
    description:
      'ScrollShield Stage 2 detected impersonation, urgency pressure, or manipulation tactics.',
  },
};

function clampPct(prob: number, min = 1, max = 99): number {
  if (!Number.isFinite(prob)) return min;
  return Math.max(min, Math.min(max, Math.round(prob * 100)));
}

export interface VerdictMappingOptions {
  kind: 'live' | 'image' | 'video' | 'audio' | 'text';
  syntheticAudioScore?: number;
  audioArtifacts?: string[];
  hasSpeechTranscript?: boolean;
}

export interface MappedVerdict {
  flagged: boolean;
  verdict: 'deepfake' | 'ai_generated' | 'harmful' | 'safe';
  confidence: number;
  summary: string;
  findings: MonitorFinding[];
}

/**
 * Maps ScrollShield's 2-stage cascade probabilities + optional acoustic voice checks
 * into Maalam's persisted VerdictReport structure.
 */
export function mapScrollShieldToVerdict(
  result: ScrollShieldResult,
  opts: VerdictMappingOptions
): MappedVerdict {
  const findings: MonitorFinding[] = [];
  const { stage1, stage2 } = result;
  const visualModality =
    opts.kind === 'live' || opts.kind === 'image' || opts.kind === 'video';

  // 1. Stage 1 Visual Authenticity Findings
  const stage1Breakdown = visualModality
    ? `Stage 1 scores — AI ${Math.round((stage1.probabilities.AI_Generated_Video ?? 0) * 100)}%, Deepfake ${Math.round((stage1.probabilities.Face_Deepfake ?? 0) * 100)}%, Real ${Math.round((stage1.probabilities.Real ?? 0) * 100)}%, UI ${Math.round((stage1.probabilities.NonVideo_UI_Scroll ?? 0) * 100)}%.`
    : '';
  if (visualModality && stage1.label !== 'Real') {
    if (stage1.label === 'Face_Deepfake') {
      const conf = clampPct(
        Math.max(stage1.probabilities.Face_Deepfake, stage1.fakeConfidence)
      );
      findings.push({
        category: 'deepfake',
        label: 'Face Swap / Deepfake',
        confidence: conf,
        description:
          'Frame analysis detected facial manipulation artifacts — synthetic face swap, re-enactment, or lip-sync inconsistency in the captured frames. ' +
          stage1Breakdown,
      });
    } else if (stage1.label === 'AI_Generated_Video') {
      const conf = clampPct(
        Math.max(stage1.probabilities.AI_Generated_Video, stage1.fakeConfidence)
      );
      findings.push({
        category: 'ai_generated',
        label:
          opts.kind === 'image'
            ? 'AI-Generated Image'
            : 'AI-Generated Content',
        confidence: conf,
        description:
          'Frame analysis detected synthetic visual artifacts consistent with AI generation (diffusion textures, unnatural detail). Note: this analyzes captured frames, not the full video. ' +
          stage1Breakdown,
      });
    }
  }

  // 2. Acoustic Voice Synthesis Findings (for Audio & Video clips)
  const voiceScore = opts.syntheticAudioScore ?? 0;
  if ((opts.kind === 'audio' || opts.kind === 'video') && voiceScore >= 0.52) {
    const detail =
      opts.audioArtifacts && opts.audioArtifacts.length > 0
        ? opts.audioArtifacts.join('; ') + '.'
        : 'Acoustic waveform inspection detected unnatural pitch stability and synthetic prosody.';
    findings.push({
      category: 'deepfake',
      label: 'Synthetic / Cloned Voice',
      confidence: clampPct(voiceScore),
      description: detail,
    });
  }

  // 3. Stage 2 Multimodal Harm / Threat Findings
  if (
    stage2 &&
    stage2.isHarmful &&
    stage2.harmLabel !== 'Harmless'
  ) {
    const meta = HARM_META[stage2.harmLabel];
    const classProb = stage2.probabilities[stage2.harmLabel] ?? stage2.harmConfidence;
    const conf = clampPct(Math.max(classProb, stage2.harmConfidence));
    findings.push({
      category: 'harmful',
      label: meta.label,
      confidence: conf,
      evidence: stage2.extractedSignalsPreview || undefined,
      description: stage2.extractedSignalsPreview
        ? `${meta.description} Extracted text: "${stage2.extractedSignalsPreview}"`
        : meta.description,
    });
  }

  // Nothing flagged -> Safe
  if (findings.length === 0) {
    let safeProb = stage1.probabilities.Real;
    if (!visualModality && stage2) {
      safeProb = stage2.probabilities.Harmless;
    } else if (visualModality && stage2) {
      safeProb = Math.min(
        stage1.probabilities.Real,
        stage2.probabilities.Harmless
      );
    }
    if (opts.kind === 'audio' && !stage2) {
      safeProb = Math.max(0.55, 1 - voiceScore);
    }
    const safeConfidence = clampPct(Math.max(0.55, safeProb));

    let summary = 'ScrollShield found no signs of deepfake manipulation or harmful content.';
    if (opts.kind === 'text') {
      summary =
        'ScrollShield Stage 2 found no scam, phishing, disinformation, or harmful threat patterns in this text.';
    } else if (opts.kind === 'audio') {
      summary = opts.hasSpeechTranscript
        ? 'Voice prosody appears natural and the transcribed speech showed no scam or harmful threat indicators.'
        : 'Voice acoustic cadence appears natural with no synthetic vocoder splices detected.';
    }
    return {
      flagged: false,
      verdict: 'safe',
      confidence: safeConfidence,
      summary,
      findings: [],
    };
  }

  // Determine overall primary verdict & summary when flagged
  const hasDeepfake = findings.some((f) => f.category === 'deepfake');
  const hasHarmful = findings.some((f) => f.category === 'harmful');
  const hasAiGen = findings.some((f) => f.category === 'ai_generated');

  let verdict: MappedVerdict['verdict'] = 'harmful';
  if (hasDeepfake) {
    verdict = 'deepfake';
  } else if (hasHarmful) {
    verdict = 'harmful';
  } else if (hasAiGen) {
    verdict = 'ai_generated';
  }

  const topConfidence = Math.max(...findings.map((f) => f.confidence));
  const harmLabelText =
    stage2?.isHarmful && stage2.harmLabel !== 'Harmless'
      ? HARM_META[stage2.harmLabel].label.toLowerCase()
      : null;

  let summary: string;
  if (hasDeepfake && harmLabelText) {
    summary = `Critical alert: ScrollShield detected synthetic deepfake media combined with ${harmLabelText} indicators.`;
  } else if (hasAiGen && harmLabelText) {
    summary = `Warning: AI-generated media paired with ${harmLabelText} indicators detected by ScrollShield.`;
  } else if (hasDeepfake) {
    summary =
      opts.kind === 'audio'
        ? 'ScrollShield detected synthetic or cloned voice artifacts in this audio recording.'
        : 'ScrollShield Stage 1 detected likely facial deepfake manipulation — synthetic face swap or re-enactment artifacts.';
  } else if (hasAiGen) {
    summary =
      'AI-generated content detected in the captured frames — synthetic visuals consistent with AI generation (diffusion textures, unnatural detail). No scam, phishing, or manipulation indicators found. Treat as a content warning, not an alert.';
  } else {
    summary = `ScrollShield Stage 2 flagged ${harmLabelText ?? 'harmful content'} in the analyzed content.`;
  }

  return {
    flagged: true,
    verdict,
    confidence: topConfidence,
    summary,
    findings,
  };
}
