/**
 * ScrollShieldEngine.ts
 * Production Two-Stage Real-Time AI Video, Deepfake & Harmful Content Engine
 * for React Native (`react-native-fast-tflite` v3 + Android MediaProjection / AccessibilityMonitor).
 */
import { Asset } from 'expo-asset';
import { Platform } from 'react-native';
import {
  loadTensorflowModel,
  type TensorflowModelDelegate,
  type TfliteModel,
} from 'react-native-fast-tflite';
import type { LocalBackend } from '@/settings/storage';
import {
  CLIP_LEN,
  combineSignalsText,
  encodeUtf8Bytes320,
  FRAME_FLOATS,
  STAGE2_CLASSES,
  type AlertSeverity,
  type MultimodalExtractorFn,
  type MultimodalSignals,
  type ScrollShieldResult,
  type Stage1Class,
  type Stage2HarmClass,
} from './scrollShieldHelpers';

export * from './scrollShieldHelpers';

/* eslint-disable @typescript-eslint/no-require-imports */
const STAGE1_ASSET: number = require('../assets/models/scrollshield_stage1_detector_fp16.tflite');
const STAGE2_ASSET: number = require('../assets/models/scrollshield_stage2_harm_fp16.tflite');
/* eslint-enable @typescript-eslint/no-require-imports */

export const supportsScrollShield = Platform.OS === 'android';

function toExactArrayBuffer(view: Float32Array | Int32Array): ArrayBuffer {
  if (view.byteOffset === 0 && view.byteLength === view.buffer.byteLength) {
    return view.buffer as ArrayBuffer;
  }
  return view.slice().buffer as ArrayBuffer;
}

async function resolveBundledTflite(assetModule: number): Promise<{ url: string }> {
  const asset = Asset.fromModule(assetModule);
  if (!asset.localUri) {
    await asset.downloadAsync();
  }
  const uri = asset.localUri || asset.uri;
  if (!uri) {
    throw new Error('Bundled ScrollShield TFLite model could not be resolved.');
  }
  return { url: uri };
}

function resolveStage1Delegates(backend: LocalBackend): TensorflowModelDelegate[] {
  if (Platform.OS === 'ios') return ['core-ml'];
  if (backend === 'gpu') return ['android-gpu'];
  if (backend === 'npu') return ['nnapi'];
  // 'auto' and 'cpu' use XNNPACK SIMD directly (fastest 5D clip startup & <15ms on ARMv8.2+ FP16)
  return [];
}

export class ScrollShieldEngine {
  private stage1Model: TfliteModel | null = null;
  private stage2Model: TfliteModel | null = null;
  private activeDelegate: string = 'cpu';

  // Pre-allocated buffers for zero-GC real-time scrolling
  private clipBuffer = new Float32Array(CLIP_LEN * FRAME_FLOATS);
  private keyframeBuffer = new Float32Array(FRAME_FLOATS);
  private neutralFrameBuffer = new Float32Array(FRAME_FLOATS).fill(0.5);
  private framesCollected = 0;
  private emaProbs = new Float32Array([1.0, 0.0, 0.0]);
  private lastPackage = '';

  // Confirmed from scrollshield_metadata.json: slot 0 = utf8_bytes [1,320], slot 1 = video_frame [1,192,192,3]
  private stage2FrameFirst = false;

  getActiveDelegate(): string {
    return this.activeDelegate;
  }

  async initialize(
    stage1Asset: number = STAGE1_ASSET,
    stage2Asset: number = STAGE2_ASSET,
    backend: LocalBackend = 'auto'
  ): Promise<void> {
    const [s1Source, s2Source] = await Promise.all([
      resolveBundledTflite(stage1Asset),
      resolveBundledTflite(stage2Asset),
    ]);

    const preferredDelegates = resolveStage1Delegates(backend);
    try {
      this.stage1Model = await loadTensorflowModel(s1Source, preferredDelegates);
      this.activeDelegate =
        preferredDelegates.length > 0 ? preferredDelegates[0] : 'xnnpack-cpu';
    } catch {
      // Fallback to CPU XNNPACK delegate if GPU/NNAPI delegate is unavailable on device
      this.stage1Model = await loadTensorflowModel(s1Source, []);
      this.activeDelegate = 'xnnpack-cpu';
    }

    // Stage 2 uses int32 byte GATHER + SELECT ops (4.2 ms on XNNPACK CPU)
    this.stage2Model = await loadTensorflowModel(s2Source, []);
    const firstInput = this.stage2Model.inputs?.[0];
    this.stage2FrameFirst = firstInput?.dataType === 'float32';
  }

  resetScrollState(): void {
    this.framesCollected = 0;
    this.emaProbs.set([1.0, 0.0, 0.0]);
  }

  /**
   * Push one resized RGB frame (192x192x3, Uint8Array [0..255] or Float32Array [0..1]).
   * Detects abrupt scroll scene cuts or app switches automatically so previous post scores don't bleed over.
   */
  pushFrame(rgbFrame: Uint8Array | Float32Array, packageName?: string): void {
    if (packageName && packageName !== this.lastPackage) {
      this.lastPackage = packageName;
      this.resetScrollState();
    }

    const isUint8 = rgbFrame instanceof Uint8Array;
    const scale = isUint8 ? 1.0 / 255.0 : 1.0;

    if (this.framesCollected > 0) {
      const prevOffset = (CLIP_LEN - 1) * FRAME_FLOATS;
      let diffSum = 0;
      const stride = 97 * 3;
      let count = 0;
      for (let i = 0; i < FRAME_FLOATS; i += stride) {
        diffSum += Math.abs(rgbFrame[i] * scale - this.clipBuffer[prevOffset + i]);
        count++;
      }
      if (diffSum / Math.max(1, count) > 0.28) {
        this.resetScrollState();
      }
    }

    if (this.framesCollected === 0) {
      for (let t = 0; t < CLIP_LEN; t++) {
        const base = t * FRAME_FLOATS;
        for (let i = 0; i < FRAME_FLOATS; i++) {
          this.clipBuffer[base + i] = rgbFrame[i] * scale;
        }
      }
      this.framesCollected = 1;
    } else {
      this.clipBuffer.copyWithin(0, FRAME_FLOATS, CLIP_LEN * FRAME_FLOATS);
      const lastOffset = (CLIP_LEN - 1) * FRAME_FLOATS;
      for (let i = 0; i < FRAME_FLOATS; i++) {
        this.clipBuffer[lastOffset + i] = rgbFrame[i] * scale;
      }
      this.framesCollected = Math.min(CLIP_LEN, this.framesCollected + 1);
    }
  }

  private runStage2(
    keyframeFloats: Float32Array,
    signals: MultimodalSignals,
    harmThreshold: number
  ): NonNullable<ScrollShieldResult['stage2']> {
    if (!this.stage2Model) {
      throw new Error('ScrollShieldEngine Stage 2 not initialized');
    }
    const combinedText = combineSignalsText(signals);
    const utf8Bytes = encodeUtf8Bytes320(combinedText);
    const frameBuf = toExactArrayBuffer(keyframeFloats);
    const byteBuf = toExactArrayBuffer(utf8Bytes);

    const s2Inputs = this.stage2FrameFirst ? [frameBuf, byteBuf] : [byteBuf, frameBuf];
    const s2Out = this.stage2Model.runSync(s2Inputs);
    const pS2 = new Float32Array(s2Out[0]);

    let bestIdx = 0;
    for (let i = 1; i < 5; i++) {
      if (pS2[i] > pS2[bestIdx]) bestIdx = i;
    }
    const harmConfidence = 1.0 - pS2[0];
    const isHarmful = harmConfidence >= harmThreshold && bestIdx !== 0;
    const harmLabel: Stage2HarmClass = isHarmful
      ? STAGE2_CLASSES[bestIdx]
      : 'Harmless_AI_Entertainment';

    return {
      harmLabel,
      isHarmful,
      harmConfidence,
      extractedSignalsPreview: combinedText.slice(0, 140),
      probabilities: {
        Harmless_AI_Entertainment: pS2[0],
        Scam_Financial_Fraud: pS2[1],
        Phishing_Malicious_Link: pS2[2],
        Impersonation_FakeNews: pS2[3],
        Unsafe_Harmful_Content: pS2[4],
      },
    };
  }

  /**
   * Executes the 2-Stage Cascade on the rolling live scroll buffer.
   */
  async evaluateCurrentScrollClip(
    extractSignals: MultimodalExtractorFn,
    triggerThreshold = 0.55,
    harmThreshold = 0.50,
    alsoCheckHarmWhenSignalsPresent = false
  ): Promise<ScrollShieldResult> {
    if (!this.stage1Model || !this.stage2Model) {
      throw new Error('ScrollShieldEngine not initialized');
    }
    const t0 = globalThis.performance ? globalThis.performance.now() : Date.now();

    const s1Out = this.stage1Model.runSync([toExactArrayBuffer(this.clipBuffer)]);
    const rawS1 = new Float32Array(s1Out[0]);

    const alpha = 0.62;
    let sumEma = 0;
    for (let i = 0; i < 3; i++) {
      this.emaProbs[i] = alpha * rawS1[i] + (1 - alpha) * this.emaProbs[i];
      sumEma += this.emaProbs[i];
    }
    const pReal = this.emaProbs[0] / sumEma;
    const pAI = this.emaProbs[1] / sumEma;
    const pDF = this.emaProbs[2] / sumEma;
    const fakeConfidence = 1.0 - pReal;

    let s1Label: Stage1Class = 'Real';
    if (fakeConfidence >= triggerThreshold) {
      s1Label = pDF >= pAI ? 'Face_Deepfake' : 'AI_Generated_Video';
    }

    if (fakeConfidence < triggerThreshold && !alsoCheckHarmWhenSignalsPresent) {
      const t1 = globalThis.performance ? globalThis.performance.now() : Date.now();
      return {
        stage1: {
          label: 'Real',
          fakeConfidence,
          probabilities: { Real: pReal, AI_Generated_Video: pAI, Face_Deepfake: pDF },
        },
        stage2Triggered: false,
        severity: 'SAFE_AUTHENTIC',
        latencyMs: t1 - t0,
      };
    }

    const signals = await extractSignals();
    // Copy newest slot [3] into standalone keyframeBuffer (192x192x3)
    const lastOffset = (CLIP_LEN - 1) * FRAME_FLOATS;
    this.keyframeBuffer.set(this.clipBuffer.subarray(lastOffset, lastOffset + FRAME_FLOATS));

    const stage2 = this.runStage2(this.keyframeBuffer, signals, harmThreshold);
    const severity = computeSeverity(s1Label, stage2);
    const t1 = globalThis.performance ? globalThis.performance.now() : Date.now();

    return {
      stage1: {
        label: s1Label,
        fakeConfidence,
        probabilities: { Real: pReal, AI_Generated_Video: pAI, Face_Deepfake: pDF },
      },
      stage2Triggered: true,
      stage2,
      severity,
      latencyMs: t1 - t0,
    };
  }

  /**
   * Stateless one-shot evaluation for manual Image and Video scans.
   * Does not mutate the live scrolling ring buffer or EMA probabilities.
   */
  evaluateClipOnce(
    clipOrFrame: Uint8Array | Float32Array,
    keyframeRgb: Uint8Array | Float32Array,
    signals: MultimodalSignals,
    triggerThreshold = 0.50,
    harmThreshold = 0.50,
    alwaysRunStage2 = true
  ): ScrollShieldResult {
    if (!this.stage1Model || !this.stage2Model) {
      throw new Error('ScrollShieldEngine not initialized');
    }
    const t0 = globalThis.performance ? globalThis.performance.now() : Date.now();

    const clipFloats = new Float32Array(CLIP_LEN * FRAME_FLOATS);
    const clipScale = clipOrFrame instanceof Uint8Array ? 1.0 / 255.0 : 1.0;

    if (clipOrFrame.length === CLIP_LEN * FRAME_FLOATS) {
      for (let i = 0; i < clipFloats.length; i++) {
        clipFloats[i] = clipOrFrame[i] * clipScale;
      }
    } else if (clipOrFrame.length === FRAME_FLOATS) {
      for (let t = 0; t < CLIP_LEN; t++) {
        const base = t * FRAME_FLOATS;
        for (let i = 0; i < FRAME_FLOATS; i++) {
          clipFloats[base + i] = clipOrFrame[i] * clipScale;
        }
      }
    } else {
      throw new Error(`Invalid frame buffer length: ${clipOrFrame.length}`);
    }

    const s1Out = this.stage1Model.runSync([toExactArrayBuffer(clipFloats)]);
    const rawS1 = new Float32Array(s1Out[0]);
    const pReal = rawS1[0];
    const pAI = rawS1[1];
    const pDF = rawS1[2];
    const fakeConfidence = 1.0 - pReal;

    let s1Label: Stage1Class = 'Real';
    if (fakeConfidence >= triggerThreshold) {
      s1Label = pDF >= pAI ? 'Face_Deepfake' : 'AI_Generated_Video';
    }

    if (fakeConfidence < triggerThreshold && !alwaysRunStage2) {
      const t1 = globalThis.performance ? globalThis.performance.now() : Date.now();
      return {
        stage1: {
          label: 'Real',
          fakeConfidence,
          probabilities: { Real: pReal, AI_Generated_Video: pAI, Face_Deepfake: pDF },
        },
        stage2Triggered: false,
        severity: 'SAFE_AUTHENTIC',
        latencyMs: t1 - t0,
      };
    }

    const kfFloats = new Float32Array(FRAME_FLOATS);
    const kfScale = keyframeRgb instanceof Uint8Array ? 1.0 / 255.0 : 1.0;
    for (let i = 0; i < FRAME_FLOATS; i++) {
      kfFloats[i] = keyframeRgb[i] * kfScale;
    }

    const stage2 = this.runStage2(kfFloats, signals, harmThreshold);
    const severity = computeSeverity(s1Label, stage2);
    const t1 = globalThis.performance ? globalThis.performance.now() : Date.now();

    return {
      stage1: {
        label: s1Label,
        fakeConfidence,
        probabilities: { Real: pReal, AI_Generated_Video: pAI, Face_Deepfake: pDF },
      },
      stage2Triggered: true,
      stage2,
      severity,
      latencyMs: t1 - t0,
    };
  }

  /**
   * Stateless Stage-2 evaluation for standalone Text and Audio transcript scans.
   * Uses a neutral mid-gray frame (0.5 -> zero-centered after Rescaling(2, -1)).
   */
  evaluateTextSignals(
    signals: MultimodalSignals,
    harmThreshold = 0.50
  ): ScrollShieldResult {
    if (!this.stage2Model) {
      throw new Error('ScrollShieldEngine not initialized');
    }
    const t0 = globalThis.performance ? globalThis.performance.now() : Date.now();
    const stage2 = this.runStage2(this.neutralFrameBuffer, signals, harmThreshold);
    const severity = computeSeverity('Real', stage2);
    const t1 = globalThis.performance ? globalThis.performance.now() : Date.now();

    return {
      stage1: {
        label: 'Real',
        fakeConfidence: 0,
        probabilities: { Real: 1, AI_Generated_Video: 0, Face_Deepfake: 0 },
      },
      stage2Triggered: true,
      stage2,
      severity,
      latencyMs: t1 - t0,
    };
  }
}

function computeSeverity(
  s1Label: Stage1Class,
  stage2: NonNullable<ScrollShieldResult['stage2']>
): AlertSeverity {
  if (stage2.isHarmful) {
    return stage2.harmLabel === 'Scam_Financial_Fraud' ||
      stage2.harmLabel === 'Phishing_Malicious_Link'
      ? 'CRITICAL_DEEPFAKE_SCAM'
      : 'WARNING_HARMFUL_AI';
  }
  if (s1Label !== 'Real') {
    return 'INFO_HARMLESS_AI';
  }
  return 'SAFE_AUTHENTIC';
}

// ── Shared Singleton Engine Manager ──────────────────────────────────────────

let sharedEngine: ScrollShieldEngine | null = null;
let sharedBackend: LocalBackend | null = null;
let loadingPromise: Promise<ScrollShieldEngine> | null = null;

export async function getScrollShieldEngine(
  backend: LocalBackend = 'auto'
): Promise<ScrollShieldEngine> {
  if (!supportsScrollShield) {
    throw new Error('ScrollShield on-device TFLite runs in the Android app.');
  }
  if (sharedEngine && sharedBackend === backend) {
    return sharedEngine;
  }
  if (loadingPromise && sharedBackend === backend) {
    return loadingPromise;
  }
  sharedBackend = backend;
  const targetBackend = backend;
  const promise = (async () => {
    const instance = new ScrollShieldEngine();
    await instance.initialize(STAGE1_ASSET, STAGE2_ASSET, targetBackend);
    if (sharedBackend === targetBackend) {
      sharedEngine = instance;
    }
    return instance;
  })();
  loadingPromise = promise;
  try {
    return await promise;
  } finally {
    if (loadingPromise === promise) {
      loadingPromise = null;
    }
  }
}

export function preloadScrollShieldEngine(backend: LocalBackend = 'auto'): void {
  if (!supportsScrollShield) return;
  void getScrollShieldEngine(backend).catch((err) => {
    if (__DEV__) console.warn('ScrollShield warmup failed:', err);
  });
}
