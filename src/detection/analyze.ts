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
  clipThumbnails,
  detectContentCredentials,
  extractAudioSignals,
  extractImageSignals,
  extractLiveFrames,
  extractVideoSignals,
  getLiveSpeech,
  type ContentCredentialsResult,
  type DetectedRegion,
  type MonitorFinding,
  type MonitorResult,
  type OcrBlock,
} from '@/monitor/native';
import {
  platformAiLabelFinding,
  SCAM_FLAG_THRESHOLD,
  scamRuleFindings,
  scoreScamRules,
} from '@/detection/scamRules';
import { liveFrameUris } from '@/detection/liveFrames';
import { trackProcess, type ProcessListener, type ProcessTracker } from '@/detection/process';
import type { Settings } from '@/settings/storage';
import { fileSpeechDetail, liveSpeechDetail } from '@/speech/transcriptDetail';

export interface MonitorFrame {
  frameId: string;
  packageName: string;
  appLabel: string;
  /** Full frame used for OCR and evidence; the newest frame of a burst. */
  imageUri?: string;
  /** Screen-share burst, oldest first, including imageUri. */
  frameUris?: string[];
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
          'ScrollShield rule engine flagged scam, phishing, or social-engineering markers in the visible text.',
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

/** Lets the screen draw the last step before the next one blocks. */
const nextPaint = () => new Promise<void>((resolve) => setTimeout(resolve, 16));

const percent = (value: number) => Math.round((value || 0) * 100);

function showVisual(process: ProcessTracker, { label, probabilities: p }: ScrollShieldResult['stage1']) {
  process.update('visual', 'done', {
    detail: {
      Real: 'The frames look like normal video.',
      AI_Generated_Video: 'The frames look AI-generated.',
      Face_Deepfake: 'The face looks swapped or changed.',
      NonVideo_UI_Scroll: 'This looks like an app screen, not a video.',
    }[label],
    scores: [
      { label: 'Real', value: percent(p.Real) },
      { label: 'AI-generated', value: percent(p.AI_Generated_Video) },
      { label: 'Face swap', value: percent(p.Face_Deepfake) },
      { label: 'App screen', value: percent(p.NonVideo_UI_Scroll) },
    ],
  });
}

function showText(process: ProcessTracker, text: string) {
  if (text.trim()) process.update('text', 'done', { detail: 'Words found on the screen.', text });
  else process.update('text', 'done', { detail: 'No readable text was found.' });
}

function showScam(process: ProcessTracker, stage2: ScrollShieldResult['stage2'], text: string) {
  if (!text.trim()) {
    process.update('scam', 'skipped', { detail: 'There were no words to check.' });
    return;
  }
  const { score, phrases } = scoreScamRules(text);
  const p = stage2?.probabilities;
  process.update('scam', 'done', {
    detail: phrases.length
      ? `Suspicious words: ${phrases.slice(0, 5).map((phrase) => `"${phrase.slice(0, 40)}"`).join(', ')}`
      : 'No known scam phrases were found.',
    scores: [
      { label: 'Scam', value: percent(p?.Scam_Financial_Fraud ?? 0) },
      { label: 'Phishing', value: percent(p?.Phishing_Malicious_Link ?? 0) },
      { label: 'Manipulation', value: percent(p?.Social_Engineering_Manipulation ?? 0) },
      { label: 'Scam phrases', value: percent(score) },
    ],
  });
}

const VERDICT_TEXT: Record<Verdict, string> = {
  deepfake: 'Possible deepfake',
  ai_generated: 'Possibly AI-generated',
  harmful: 'Possible scam or harmful content',
  safe: 'No warning signs found. This does not prove it is safe.',
};

function showResult<T extends { verdict: Verdict; flagged: boolean; confidence: number }>(process: ProcessTracker, result: T): T {
  process.update('result', 'done', {
    detail: result.flagged ? `${VERDICT_TEXT[result.verdict]} · ${result.confidence}%` : VERDICT_TEXT.safe,
  });
  return result;
}

/** Stage 2 reads 512 bytes, so live speech keeps only its newest words. */
const LIVE_SPEECH_CHARS = 240;

/**
 * Analyse one live captured screen frame with ScrollShield's rolling
 * 4-frame cascade + scam rules + 2-vote confirmation gate.
 * Returns a flagged verdict or null when safe / still accumulating votes.
 */
export async function analyzeFrame(
  frame: MonitorFrame,
  settings: Settings,
  signal?: AbortSignal,
  onProcess?: ProcessListener
): Promise<RawResult | null> {
  if (!supportsScrollShield) {
    throw new Error('ScrollShield runs natively in the Android app.');
  }
  throwIfAborted(signal);

  const engine = await getScrollShieldEngine(settings.localBackend);
  const accessibilityText = frame.screenText?.trim() ?? '';
  const accessibilityUrls = extractUrlsFromText(accessibilityText);

  if (frame.imageUri) {
    const process = trackProcess('live', onProcess);
    process.update('frames', 'running');
    // Fast Stage-1 pass first: decode 192x192 RGB without OCR unless Stage 2 wakes up!
    // A full burst replaces the engine's whole 4-frame buffer.
    const rgbFrames = await extractLiveFrames(liveFrameUris(frame));
    throwIfAborted(signal);
    for (const rgb of rgbFrames) engine.pushFrame(decodeBase64Bytes(rgb), frame.packageName);
    // Each frame is a whole number of base64 groups, so they join into one clip.
    const images = await clipThumbnails([...new Set(rgbFrames)].join('')).catch(() => []);
    process.update('frames', 'done', {
      detail:
        rgbFrames.length > 1
          ? `${rgbFrames.length} frames taken from the video area of the screen.`
          : '1 frame taken from the video area of the screen.',
      images,
    });
    process.update('visual', 'running');

    // Speech is transcribed separately, while the screen is shared.
    const speech = getLiveSpeech();
    const transcript = speech.text;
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
      transcript.length > 0 ||
      accessibilityText.length >= 8 ||
      accessibilityUrls.length > 0;

    // Stage 2 is text-only and cheap — run it whenever any text is visible,
    // even when Stage 1 calls the frame Real/UI (scam text on real footage).
    const result = await engine.evaluateCurrentScrollClip(
      async (stage1) => {
        showVisual(process, stage1);
        process.update('text', 'running');
        const ocrSignals = frame.imageUri
          ? await extractImageSignals(frame.imageUri, true)
          : { ocrText: '', urls: [] as string[], ocrBlocks: undefined };
        ocrBlocks = ocrSignals.ocrBlocks;
        mergedText = [accessibilityText, ocrSignals.ocrText]
          .filter(Boolean)
          .join('\n');
        mergedUrls = [
          ...new Set([
            ...accessibilityUrls,
            ...(ocrSignals.urls ?? []),
            ...extractUrlsFromText(transcript),
          ]),
        ];
        showText(process, stripPlatformUi(mergedText));
        process.update('scam', 'running');
        return {
          speechTranscript: transcript.slice(-LIVE_SPEECH_CHARS),
          ocrScreenText: stripPlatformUi(mergedText),
          visibleUrls: mergedUrls,
        };
      },
      0.50,
      0.70,
      hasTextSignals
    );

    if (!result.stage2Triggered) {
      showVisual(process, result.stage1);
      process.update('text', 'skipped', { detail: 'No text on this screen.' });
    }
    const heard = liveSpeechDetail(speech);
    process.update('speech', heard.state, { detail: heard.detail, text: transcript });
    const scamText = [transcript, stripPlatformUi(mergedText), ...mergedUrls].join('\n');
    showScam(process, result.stage2, scamText);
    const mapped = applyContentCredentials(
      applyScamRules(
        mapScrollShieldToVerdict(vetoUiDominatedStage1(result), { kind: 'live' }),
        scamText,
        ocrBlocks
      ),
      c2pa
    );
    const flagged = mapped.flagged && mapped.confidence >= 60;
    showResult(process, { ...mapped, flagged });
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

const rankVisualThreat = ({ stage1 }: ScrollShieldResult) => stage1.fakeConfidence;

/**
 * Analyse a user-staged manual scan (Image, Video, Audio, or Text) entirely offline
 * using ScrollShield's 2-stage on-device TFLite models + scam rules.
 */
export async function analyzeContent(
  input: ScanInput,
  settings: Settings,
  signal?: AbortSignal,
  onProcess?: ProcessListener
): Promise<ParsedVerdict> {
  if (!supportsScrollShield) {
    throw new Error(
      'ScrollShield on-device TFLite runs in the Android app build.'
    );
  }
  throwIfAborted(signal);
  const process = trackProcess(input.kind, onProcess);
  const engine = await getScrollShieldEngine(settings.localBackend);
  throwIfAborted(signal);

  if (input.kind === 'text') {
    const rawText = (input.text ?? '').trim();
    if (!rawText) {
      throw new Error('Enter or paste text to scan.');
    }
    const urls = extractUrlsFromText(rawText);
    process.update('text', 'done', { detail: 'The text you gave.', text: rawText });
    process.update('scam', 'running');
    await nextPaint();
    const result = engine.evaluateTextSignals(
      { ocrScreenText: rawText, visibleUrls: urls },
      0.65
    );
    const scamText = [rawText, ...urls].join('\n');
    showScam(process, result.stage2, scamText);
    return showResult(process, applyScamRules(mapScrollShieldToVerdict(result, { kind: 'text' }), scamText));
  }

  if (!input.uri) {
    throw new Error(`Select a ${input.kind} file to scan.`);
  }

  if (input.kind === 'image') {
    process.update('frames', 'running');
    const img = await extractImageSignals(input.uri, true);
    const c2pa = await detectContentCredentials(input.uri).catch(() => null);
    throwIfAborted(signal);
    const clip = img.scrollClipBase64 || img.rgbBase64;
    process.update('frames', 'done', {
      detail: 'The picture, resized to what the detector reads.',
      images: await clipThumbnails(clip).catch(() => []),
    });
    process.update('visual', 'running');
    await nextPaint();
    const visual = engine.evaluateClipOnce(decodeBase64Bytes(clip), {}, 0.5, 0.62, false);
    showVisual(process, visual.stage1);

    const ocrText = stripPlatformUi(img.ocrText);
    showText(process, ocrText);
    process.update('scam', 'running');
    await nextPaint();
    const words = engine.evaluateTextSignals({ ocrScreenText: ocrText, visibleUrls: img.urls }, 0.62);
    const scamText = [ocrText, ...img.urls].join('\n');
    showScam(process, words.stage2, scamText);
    return showResult(
      process,
      applyContentCredentials(
        applyScamRules(
          mapScrollShieldToVerdict(vetoUiDominatedStage1({ ...words, stage1: visual.stage1 }), {
            kind: 'image',
          }),
          scamText,
          img.ocrBlocks
        ),
        c2pa
      )
    );
  }

  if (input.kind === 'video') {
    process.update('frames', 'running');
    const vid = await extractVideoSignals(input.uri);
    const c2pa = await detectContentCredentials(input.uri).catch(() => null);
    throwIfAborted(signal);
    const images = (await Promise.all(vid.clipsBase64.map((clip) => clipThumbnails(clip).catch(() => [])))).flat();
    process.update('frames', 'done', {
      detail: `${vid.clipsBase64.length * 4} frames taken from ${Math.max(1, Math.round(vid.durationMs / 1000))} s of video.`,
      images,
    });

    process.update('visual', 'running');
    let visual: ScrollShieldResult | null = null;
    for (const clip of vid.clipsBase64) {
      throwIfAborted(signal);
      await nextPaint();
      const candidate = engine.evaluateClipOnce(decodeBase64Bytes(clip), {}, 0.5, 0.62, false);
      if (!visual || rankVisualThreat(candidate) > rankVisualThreat(visual)) visual = candidate;
    }
    if (!visual) throw new Error('Could not evaluate frames from this video clip.');
    showVisual(process, visual.stage1);

    const ocrText = stripPlatformUi(vid.ocrText);
    showText(process, ocrText);

    const audio = await transcribe(input.uri, process);
    throwIfAborted(signal);
    const transcript = audio?.speechTranscript.trim() ?? '';
    const urls = [...new Set([...(audio?.urls ?? []), ...vid.urls])];

    process.update('scam', 'running');
    await nextPaint();
    const words = engine.evaluateTextSignals(
      { speechTranscript: transcript, ocrScreenText: ocrText, visibleUrls: urls },
      0.62
    );
    const scamText = [transcript, ocrText, ...urls].join('\n');
    showScam(process, words.stage2, scamText);
    return showResult(
      process,
      applyContentCredentials(
        applyScamRules(
          mapScrollShieldToVerdict(vetoUiDominatedStage1({ ...words, stage1: visual.stage1 }), {
            kind: 'video',
            syntheticAudioScore: audio?.syntheticAudioScore,
            audioArtifacts: audio?.audioArtifacts,
            hasSpeechTranscript: Boolean(transcript),
          }),
          scamText
        ),
        c2pa
      )
    );
  }

  // input.kind === 'audio'
  const aud = await transcribe(input.uri, process, true);
  if (aud?.engine === 'no_audio') throw new Error('No sound was found in this file.');
  throwIfAborted(signal);
  const transcript = aud?.speechTranscript.trim() ?? '';
  const urls = aud?.urls ?? [];
  process.update('scam', 'running');
  await nextPaint();

  const result: ScrollShieldResult = transcript
    ? engine.evaluateTextSignals({ speechTranscript: transcript, visibleUrls: urls }, 0.62)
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
  const scamText = [transcript, ...urls].join('\n');
  showScam(process, result.stage2, scamText);

  return showResult(
    process,
    applyScamRules(
      mapScrollShieldToVerdict(result, {
        kind: 'audio',
        syntheticAudioScore: aud?.syntheticAudioScore,
        audioArtifacts: aud?.audioArtifacts,
        hasSpeechTranscript: Boolean(transcript),
      }),
      scamText
    )
  );
}

/** Speech step. A video whose sound cannot be read is still checked by its frames. */
async function transcribe(uri: string, process: ProcessTracker, required = false) {
  process.update('speech', 'running', { detail: 'Listening to the sound.' });
  try {
    const audio = await extractAudioSignals(uri, ({ text }) =>
      process.update('speech', 'running', { detail: 'Transcribing.', text })
    );
    const { state, detail } = fileSpeechDetail(audio);
    process.update('speech', state, { detail, text: audio.speechTranscript });
    return audio;
  } catch (error) {
    if (required) throw error;
    process.update('speech', 'failed', { detail: 'The sound could not be read.' });
    return null;
  }
}
