// Runs captured screen frames and user-staged scans through the built-in
// on-device ScrollShield 2-Stage TFLite pipeline (zero network, zero API key).
import {
  decodeBase64Bytes,
  extractUrlsFromText,
  getScrollShieldEngine,
  mapScrollShieldToVerdict,
  supportsScrollShield,
  type MappedVerdict,
  type ScrollShieldResult,
} from '@/ai/ScrollShieldEngine';
import {
  detectContentCredentials,
  extractAudioSignals,
  extractImageSignals,
  extractVideoSignals,
  type ContentCredentialsResult,
  type DetectedRegion,
  type MonitorFinding,
  type MonitorResult,
  type OcrBlock,
} from '@/monitor/native';
import {
  platformAiLabelFinding,
  SCAM_FLAG_THRESHOLD,
  SCAM_WARN_THRESHOLD,
  scamRuleFindings,
  scoreScamRules,
} from '@/detection/scamRules';
import { cloudVerifyFrame } from '@/detection/cloudVerify';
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
 * Social apps render constant UI chrome ("What's on your mind?", "Go to
 * profile", like/comment/share buttons). OCR picks it up and the text
 * model flags it as manipulation. Strip lines that are pure platform
 * boilerplate before scoring — real scam text never looks like this.
 */
const PLATFORM_UI_LINE = [
  /^what'?s on your mind\??$/i,
  /^go to (your )?profile$/i,
  /^(home|reels?|shop|inbox|notifications?|profile|search|menu|friends|groups?|memories|saved|live|gaming|pages?|events?|watch|marketplace|stories|create|composer)$/i,
  /^(like|love|care|haha|wow|sad|angry|comment|comments|share|send|follow|following|followers?|message|more|see more|view all|translate|original audio|suggested for you|sponsored|promoted|reposted by .+)$/i,
  /^(add a comment|write a comment|leave a comment|reply|report|copy link|copied|pin|mute|block|report post)$/i,
  /^(your story|add to (your )?story|open story|send in messenger|share to your story|not now|see translation|view story|story insights|close friends|create story|add yours)$/i,
  /^(now|\d+\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|week|weeks)\s*ago)$/i,
];

function stripPlatformUi(text: string): string {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !PLATFORM_UI_LINE.some((re) => re.test(line)))
    .join('\n');
}

/**
 * Merge deterministic scam-rule findings into a mapped verdict.
 * Rule findings only surface when they cross the high-risk threshold or
 * the model verdict is already flagged (as supporting evidence).
 */
function applyScamRules(
  mapped: MappedVerdict,
  text: string,
  blocks?: OcrBlock[]
): MappedVerdict {
  const { score } = scoreScamRules(text);
  const ruleFindings = scamRuleFindings(text, blocks);
  const platformLabel = platformAiLabelFinding(text, blocks);
  if (!ruleFindings.length && !platformLabel) return mapped;

  const scamFlagged = score >= SCAM_FLAG_THRESHOLD;
  const findings = [...mapped.findings];
  for (const f of ruleFindings) {
    if (!findings.some((m) => m.label === f.label)) findings.push(f);
  }
  if (platformLabel && !findings.some((m) => m.label === platformLabel.label)) {
    findings.push(platformLabel);
  }

  if (!mapped.flagged) {
    if (scamFlagged) {
      return {
        flagged: true,
        verdict: 'harmful',
        confidence: Math.max(65, Math.min(99, Math.round(score * 100))),
        summary:
          'ScrollShield rule engine flagged potential scam, phishing, or social-engineering markers in the visible text. Verify before engaging.',
        findings,
      };
    }
    if (platformLabel) {
      return {
        flagged: true,
        verdict: 'ai_generated',
        confidence: platformLabel.confidence,
        summary:
          'The platform labels this content as AI-generated. Warning only — no scam or manipulation indicators detected.',
        findings,
      };
    }
    return mapped;
  }
  return {
    ...mapped,
    findings,
    confidence: Math.max(
      mapped.confidence,
      Math.min(99, Math.round(score * 100))
    ),
  };
}

/**
 * Merge a C2PA Content Credentials hit into the verdict. A manifest that
 * declares AI/synthetic generation is strong evidence — surfaces as an
 * ai_generated warning even when the models see nothing suspicious.
 */
function applyContentCredentials(
  mapped: MappedVerdict,
  c2pa: ContentCredentialsResult | null
): MappedVerdict {
  if (!c2pa?.aiGenerated) return mapped;
  const markers = (c2pa.markers ?? []).slice(0, 3).join(', ');
  const finding: MonitorFinding = {
    category: 'ai_generated',
    label: 'C2PA AI-Generated',
    confidence: 85,
    evidence: markers || undefined,
    description:
      'The file carries embedded C2PA Content Credentials declaring AI/synthetic generation' +
      (markers ? ` (matched: ${markers})` : '') +
      '. This is a signed provenance manifest — strong evidence of AI authorship.',
  };
  if (mapped.findings.some((f) => f.label === finding.label)) return mapped;
  if (!mapped.flagged) {
    return {
      flagged: true,
      verdict: 'ai_generated',
      confidence: finding.confidence,
      summary:
        'C2PA Content Credentials embedded in this media declare AI-generated content. Treat as a content warning, not a scam alert.',
      findings: [...mapped.findings, finding],
    };
  }
  return { ...mapped, findings: [...mapped.findings, finding] };
}

/**
 * Merge an optional self-hosted cloud vision verdict (Ollama VLM on the
 * user's LAN) into the on-device result. The cloud model sees the actual
 * frame — catches visually-promoted scams the text pipeline cannot. Its
 * output is advisory: adds findings and can flag borderline content, but
 * never removes an on-device flag.
 */
function applyCloudVerdict(
  mapped: MappedVerdict,
  cloud: { aiGenerated: boolean; scam: boolean; confidence: number; reason: string } | null
): MappedVerdict {
  if (!cloud || (!cloud.scam && !cloud.aiGenerated)) return mapped;
  const findings = [...mapped.findings];
  const conf = clampConfidence(Math.round(cloud.confidence * 100));
  if (cloud.scam) {
    const f: MonitorFinding = {
      category: 'harmful',
      label: 'Cloud AI Second Opinion',
      confidence: Math.max(60, conf),
      description:
        'Self-hosted vision model reviewed the actual frame and flagged potentially scam-promoting or unsafe content. Verify before engaging.',
      evidence: cloud.reason || undefined,
    };
    if (!findings.some((m) => m.label === f.label)) findings.push(f);
  }
  if (cloud.aiGenerated) {
    const f: MonitorFinding = {
      category: 'ai_generated',
      label: 'Cloud AI Visual Check',
      confidence: Math.max(60, conf),
      description:
        'Self-hosted vision model assessed the frame visuals as consistent with AI generation.',
      evidence: cloud.reason || undefined,
    };
    if (!findings.some((m) => m.label === f.label)) findings.push(f);
  }
  if (!mapped.flagged) {
    if (cloud.scam) {
      return {
        flagged: true,
        verdict: 'harmful',
        confidence: Math.max(65, conf),
        summary:
          'Cloud vision model flagged this frame as potentially promoting scam or unsafe content. Verify before engaging.',
        findings,
      };
    }
    return {
      flagged: true,
      verdict: 'ai_generated',
      confidence: Math.max(65, conf),
      summary:
        'Cloud vision model assessed the frame visuals as AI-generated content. Content warning — verify before trusting.',
      findings,
    };
  }
  return { ...mapped, findings };
}

/**
 * Physical sanity veto: when the model's own UI-scroll probability dominates
 * the fake classes, the "frame" is a static screen — it cannot be an
 * AI-generated *video*. Suppress the absurd visual flag while keeping any
 * text-based findings (scam text on a UI screen is still real).
 */
function vetoUiDominatedStage1(result: ScrollShieldResult): ScrollShieldResult {
  const p = result.stage1.probabilities;
  const ui = p.NonVideo_UI_Scroll ?? 0;
  const fake = Math.max(p.AI_Generated_Video ?? 0, p.Face_Deepfake ?? 0);
  if (ui >= 0.5 && ui >= fake && result.stage1.label !== 'Real') {
    return {
      ...result,
      stage1: { ...result.stage1, label: 'Real', fakeConfidence: 0 },
    };
  }
  return result;
}

/**
 * Drop harmful-category findings that rest solely on the Stage-2 text
 * model when nothing else corroborates them (Stage 1 visual flag, scam
 * rules, platform label, C2PA). Recomputes the verdict from what remains.
 */
function suppressUncorroboratedHarm(mapped: MappedVerdict): MappedVerdict {
  if (!mapped.flagged || !mapped.findings.some((f) => f.category === 'harmful')) {
    return mapped;
  }
  const kept = mapped.findings.filter((f) => f.category !== 'harmful');
  if (kept.length === 0) {
    return {
      flagged: false,
      verdict: 'safe',
      confidence: mapped.confidence,
      summary: 'ScrollShield found no signs of deepfake manipulation or harmful content.',
      findings: [],
    };
  }
  const hasDeepfake = kept.some((f) => f.category === 'deepfake');
  const hasAiGen = kept.some((f) => f.category === 'ai_generated');
  return {
    flagged: true,
    verdict: hasDeepfake ? 'deepfake' : hasAiGen ? 'ai_generated' : 'safe',
    confidence: Math.max(...kept.map((f) => f.confidence)),
    summary: mapped.summary,
    findings: kept,
  };
}

/**
 * Analyse one live captured screen frame with ScrollShield's rolling
 * 4-frame cascade + scam rules + 2-vote confirmation gate.
 * Returns a flagged verdict or null when safe / still accumulating votes.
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

    const c2pa = frame.imageUri
      ? await detectContentCredentials(frame.imageUri).catch(() => null)
      : null;

    let mergedText = accessibilityText;
    let mergedUrls = accessibilityUrls;
    let ocrBlocks: OcrBlock[] | undefined;
    // Screen-share frames carry no accessibility text — always OCR them so
    // Stage 2 + scam rules can inspect what's actually on screen.
    const isScreenShare =
      frame.packageName === 'com.maalam.app.sharedscreen';
    const hasTextSignals =
      isScreenShare ||
      accessibilityText.length >= 8 ||
      accessibilityUrls.length > 0;

    // Stage 2 is text-only and cheap — run it whenever any text is visible,
    // even when Stage 1 calls the frame Real/UI (scam text on real footage).
    const result = await engine.evaluateCurrentScrollClip(
      async () => {
        const ocrSignals = frame.imageUri
          ? await extractImageSignals(frame.imageUri, true)
          : { ocrText: '', urls: [] as string[], ocrBlocks: undefined };
        ocrBlocks = ocrSignals.ocrBlocks;
        mergedText = [accessibilityText, ocrSignals.ocrText]
          .filter(Boolean)
          .join('\n');
        mergedUrls = [
          ...new Set([...accessibilityUrls, ...(ocrSignals.urls ?? [])]),
        ];
        return {
          ocrScreenText: stripPlatformUi(mergedText),
          visibleUrls: mergedUrls,
        };
      },
      0.50,
      0.70,
      hasTextSignals
    );

    const scamText = [stripPlatformUi(mergedText), ...mergedUrls].join('\n');
    const scamScore = scoreScamRules(scamText).score;
    const stage1Result = vetoUiDominatedStage1(result);
    let mapped = applyContentCredentials(
      applyScamRules(
        mapScrollShieldToVerdict(stage1Result, { kind: 'live' }),
        scamText,
        ocrBlocks
      ),
      c2pa
    );

    // Stage-2 corroboration gate: the harm model over-fires on generic
    // social text (names, "3 days ago", captions). When Stage 1 calls the
    // frame Real/UI and the deterministic rules found nothing warn-level,
    // a lone Stage-2 text flag is treated as a false positive.
    const stage1Clean =
      stage1Result.stage1.label === 'Real' ||
      stage1Result.stage1.label === 'NonVideo_UI_Scroll';
    if (stage1Clean && scamScore < SCAM_WARN_THRESHOLD) {
      mapped = suppressUncorroboratedHarm(mapped);
    }

    // Optional self-hosted cloud second opinion: the VLM sees the actual
    // frame, so it can catch visually-promoted scams the text pipeline misses.
    // Runs on flagged OR borderline frames only — never every frame.
    if (settings.cloudVerifierEnabled && frame.imageUri) {
      const probs = result.stage1.probabilities;
      const synthetic =
        (probs.AI_Generated_Video ?? 0) + (probs.Face_Deepfake ?? 0);
      if (mapped.flagged || synthetic >= 0.35 || scamScore >= 0.30) {
        const cloud = await cloudVerifyFrame(
          frame.imageUri,
          scamText,
          settings.cloudEndpoint,
          settings.cloudModel,
          signal
        );
        mapped = applyCloudVerdict(mapped, cloud);
      }
    }

    const flagged = mapped.flagged && mapped.confidence >= 60;
    if (!flagged) return null;

    return {
      verdict: mapped.verdict === 'safe' ? 'harmful' : mapped.verdict,
      confidence: mapped.confidence,
      summary: mapped.summary,
      findings: mapped.findings,
    };
  }

  // Fallback if only accessibility text is available on an older Android build (< API 30)
  if (!accessibilityText) return null;
  const textResult = engine.evaluateTextSignals(
    { ocrScreenText: stripPlatformUi(accessibilityText), visibleUrls: accessibilityUrls },
    0.70
  );
  const mapped = applyScamRules(
    mapScrollShieldToVerdict(textResult, { kind: 'text' }),
    [stripPlatformUi(accessibilityText), ...accessibilityUrls].join('\n')
  );
  if (!mapped.flagged || mapped.confidence < 60) return null;
  return {
    verdict: mapped.verdict === 'safe' ? 'harmful' : mapped.verdict,
    confidence: mapped.confidence,
    summary: mapped.summary,
    findings: mapped.findings,
  };
}

export interface ScanInput {
  kind: 'image' | 'video' | 'audio' | 'text';
  uri?: string;
  text?: string;
}

function rankResultThreat(r: ScrollShieldResult): number {
  const s1Fake =
    r.stage1.label === 'AI_Generated_Video' ||
    r.stage1.label === 'Face_Deepfake'
      ? r.stage1.fakeConfidence
      : 0;
  const s2Harm = r.stage2?.isHarmful ? r.stage2.harmConfidence + 0.25 : 0;
  return Math.max(s1Fake, s2Harm);
}

/**
 * Analyse a user-staged manual scan (Image, Video, Audio, or Text) entirely offline
 * using ScrollShield's 2-stage on-device TFLite models + scam rules.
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
      0.65
    );
    return applyScamRules(
      mapScrollShieldToVerdict(result, { kind: 'text' }),
      [rawText, ...urls].join('\n')
    );
  }

  if (!input.uri) {
    throw new Error(`Select a ${input.kind} file to scan.`);
  }

  if (input.kind === 'image') {
    const img = await extractImageSignals(input.uri, true);
    const c2pa = await detectContentCredentials(input.uri).catch(() => null);
    throwIfAborted(signal);
    const clipBytes = img.scrollClipBase64
      ? decodeBase64Bytes(img.scrollClipBase64)
      : decodeBase64Bytes(img.rgbBase64);

    const result = engine.evaluateClipOnce(
      clipBytes,
      {
        ocrScreenText: stripPlatformUi(img.ocrText),
        visibleUrls: img.urls,
      },
      0.50,
      0.62,
      true
    );
    return applyContentCredentials(
      applyScamRules(
        mapScrollShieldToVerdict(vetoUiDominatedStage1(result), { kind: 'image' }),
        [stripPlatformUi(img.ocrText), ...img.urls].join('\n'),
        img.ocrBlocks
      ),
      c2pa
    );
  }

  if (input.kind === 'video') {
    const vid = await extractVideoSignals(input.uri);
    const c2pa = await detectContentCredentials(input.uri).catch(() => null);
    throwIfAborted(signal);
    const signals = {
      speechTranscript: vid.speechTranscript,
      ocrScreenText: stripPlatformUi(vid.ocrText),
      visibleUrls: vid.urls,
    };

    let bestResult: ScrollShieldResult | null = null;
    for (const clipB64 of vid.clipsBase64) {
      throwIfAborted(signal);
      const candidate = engine.evaluateClipOnce(
        decodeBase64Bytes(clipB64),
        signals,
        0.50,
        0.62,
        true
      );
      if (!bestResult || rankResultThreat(candidate) > rankResultThreat(bestResult)) {
        bestResult = candidate;
      }
    }

    if (!bestResult) {
      throw new Error('Could not evaluate frames from this video clip.');
    }

    return applyContentCredentials(
      applyScamRules(
        mapScrollShieldToVerdict(vetoUiDominatedStage1(bestResult), {
          kind: 'video',
          syntheticAudioScore: vid.syntheticAudioScore,
          audioArtifacts: vid.audioArtifacts,
          hasSpeechTranscript: Boolean(vid.speechTranscript?.trim()),
        }),
        [vid.speechTranscript, stripPlatformUi(vid.ocrText), ...vid.urls].join('\n')
      ),
      c2pa
    );
  }

  // input.kind === 'audio'
  const aud = await extractAudioSignals(input.uri);
  throwIfAborted(signal);
  const transcript = aud.speechTranscript?.trim() ?? '';

  const result: ScrollShieldResult = transcript
    ? engine.evaluateTextSignals(
        { speechTranscript: transcript, visibleUrls: aud.urls },
        0.62
      )
    : {
        stage1: {
          label: 'Real',
          fakeConfidence: 0,
          probabilities: {
            Real: 1,
            AI_Generated_Video: 0,
            Face_Deepfake: 0,
            NonVideo_UI_Scroll: 0,
          },
        },
        stage2Triggered: false,
        severity: 'SAFE_AUTHENTIC',
        latencyMs: 0,
      };

  return applyScamRules(
    mapScrollShieldToVerdict(result, {
      kind: 'audio',
      syntheticAudioScore: aud.syntheticAudioScore,
      audioArtifacts: aud.audioArtifacts,
      hasSpeechTranscript: Boolean(transcript),
    }),
    [transcript, ...aud.urls].join('\n')
  );
}
