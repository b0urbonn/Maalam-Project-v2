// Wrapper for the local "AppMonitor" Expo module: installed-app listing,
// accessibility-service state and reporting scan results back to the
// native monitor service.
import { requireOptionalNativeModule } from 'expo';
import * as FileSystem from 'expo-file-system/legacy';
import { parseAudioTestResults, type AudioTestState } from './audioTest';

export interface InstalledApp {
  packageName: string;
  label: string;
  iconUri: string;
}

export interface DetectedRegion {
  /** Normalized coordinates in the captured image (0..1). */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MonitorFinding {
  category: 'deepfake' | 'ai_generated' | 'harmful';
  label: string;
  confidence: number;
  description: string;
  region?: DetectedRegion;
  cropUri?: string;
}

export interface ContentCredentialsResult {
  hasManifest?: boolean;
  aiGenerated?: boolean;
  markers?: string[];
}

export interface MonitorResult {
  detectionId: string;
  verdict: 'deepfake' | 'ai_generated' | 'harmful';
  confidence: number;
  summary: string;
  findings: MonitorFinding[];
  /** Frame JPEG with highlight boxes drawn around flagged regions. */
  annotatedUri?: string;
}

export interface MonitorConfig {
  enabled: boolean;
  packages: string[];
  labels: Record<string, string>;
  minIntervalMs: number;
  /** Overlay tools popup follows the app theme (dark cards vs light cards). */
  darkTheme: boolean;
}

/** One OCR text block with normalized bounds (0..1 of the source image). */
export interface OcrBlock {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ExtractedImageSignals {
  rgbBase64: string;
  scrollClipBase64?: string | null;
  ocrText: string;
  ocrBlocks?: OcrBlock[];
  urls: string[];
  width: number;
  height: number;
}

export interface ExtractedVideoSignals {
  clipsBase64: string[];
  ocrText: string;
  urls: string[];
  durationMs: number;
}

export interface ExtractedAudioSignals {
  /** What transcribed the sound: Maalam's model, the phone's offline recognizer, or nothing. */
  engine: 'maalam' | 'phone' | 'none' | 'no_audio';
  speechTranscript: string;
  urls: string[];
  durationMs: number;
  tookMs: number;
  syntheticAudioScore: number;
  audioArtifacts: string[];
}

export interface TranscriptProgress {
  uri: string;
  text: string;
  audioMs: number;
  tookMs: number;
}

/** Transcription of the shared screen's sound during a live scan. */
export interface LiveSpeech {
  state: 'off' | 'unsupported' | 'no_model' | 'no_permission' | 'loading' | 'listening' | 'silent' | 'transcribing' | 'error';
  message: string;
  text: string;
  audioMs: number;
  tookMs: number;
  skippedMs: number;
}

interface AppMonitorModule {
  addListener(event: 'onTranscript', listener: (progress: TranscriptProgress) => void): { remove(): void };
  clipThumbnails?: (clipBase64: string) => Promise<string[]>;
  isSpeechModelInstalled?: () => boolean;
  installSpeechModel?: (uri: string) => Promise<void>;
  removeSpeechModel?: () => Promise<void>;
  getLiveSpeech?: () => LiveSpeech;
  reportProcess?: (process: string) => void;
  getLiveProcess?: () => string | null;
  cropDetectedRegions?: (uri: string, regions: DetectedRegion[]) => Promise<(string | null)[]>;
  annotateDetectedRegions?: (uri: string, regions: DetectedRegion[]) => Promise<string | null>;
  detectContentCredentials?: (uri: string) => Promise<ContentCredentialsResult>;
  extractImageSignals?: (uri: string, includeOcr: boolean) => Promise<ExtractedImageSignals>;
  extractLiveFrames?: (uris: string[]) => Promise<string[]>;
  extractVideoSignals?: (uri: string) => Promise<ExtractedVideoSignals>;
  extractAudioSignals?: (uri: string) => Promise<ExtractedAudioSignals>;
  getInstalledApps(): Promise<InstalledApp[]>;
  launchApp(packageName: string): Promise<boolean>;
  isMonitorServiceEnabled(): boolean;
  getMonitorServiceStatus(): { enabled: boolean; connected: boolean; sharing: boolean };
  requestScreenShare(): Promise<boolean>;
  stopScreenShare(): void;
  supportsAudioCaptureTest?: () => boolean;
  startAudioCaptureTest?: (packageName: string) => Promise<boolean>;
  stopAudioCaptureTest?: () => void;
  getAudioCaptureTestState?: () => { running: string | null; results: string };
  supportsScreenshots(): boolean;
  openAccessibilitySettings(): void;
  setConfig(config: MonitorConfig): void;
  reportResult(frameId: string, result: MonitorResult | null, error: string | null): void;
  reportQuickReply(requestId: string, reply: string | null, error: string | null): void;
}

const native = requireOptionalNativeModule<AppMonitorModule>('AppMonitor');

export const supportsAppMonitor = !!native;

export async function getInstalledApps(): Promise<InstalledApp[]> {
  return native?.getInstalledApps() ?? [];
}

/** Cached 96px icon PNG written by getInstalledApps, for monitored-app rows. */
export function appIconUri(packageName: string): string {
  return `${FileSystem.cacheDirectory}app-icons/${packageName}.png`;
}

export async function launchApp(packageName: string): Promise<boolean> {
  return native?.launchApp(packageName) ?? false;
}

export function isMonitorServiceEnabled(): boolean {
  return native?.isMonitorServiceEnabled() ?? false;
}

export function supportsScreenshots(): boolean {
  return native?.supportsScreenshots() ?? false;
}

export function openAccessibilitySettings(): void {
  native?.openAccessibilitySettings();
}

export function setMonitorConfig(config: MonitorConfig): void {
  native?.setConfig(config);
}

export function reportResult(frameId: string, result: MonitorResult | null, error?: string): void {
  native?.reportResult(frameId, result, error ?? null);
}

export function reportQuickReply(requestId: string, reply: string | null, error: string | null): void {
  native?.reportQuickReply(requestId, reply, error);
}

export function getMonitorServiceStatus(): { enabled: boolean; connected: boolean; sharing: boolean } {
  return native?.getMonitorServiceStatus() ?? { enabled: false, connected: false, sharing: false };
}

/** Ask Android which app window or display Maalam may inspect for this session. */
export async function requestScreenShare(): Promise<boolean> {
  return native?.requestScreenShare() ?? false;
}

export function stopScreenShare(): void {
  native?.stopScreenShare();
}

export function supportsAudioCaptureTest(): boolean {
  return native?.supportsAudioCaptureTest?.() ?? false;
}

/** Shows Android's capture prompt, then measures one app's sound for 30 s. */
export async function startAudioCaptureTest(packageName: string): Promise<boolean> {
  return native?.startAudioCaptureTest?.(packageName) ?? false;
}

export function stopAudioCaptureTest(): void {
  native?.stopAudioCaptureTest?.();
}

export function getAudioCaptureTestState(): AudioTestState {
  const state = native?.getAudioCaptureTestState?.();
  return { running: state?.running ?? null, results: parseAudioTestResults(state?.results ?? '{}') };
}

/** Older APKs continue scanning until rebuilt with region crop support. */
export async function cropDetectedRegions(uri: string, regions: DetectedRegion[]): Promise<(string | null)[]> {
  return native?.cropDetectedRegions?.(uri, regions) ?? [];
}

/** Returns a JPEG of the captured frame with highlight boxes drawn around
 *  each detected region, or null when unavailable/failed. */
export async function annotateDetectedRegions(uri: string, regions: DetectedRegion[]): Promise<string | null> {
  return native?.annotateDetectedRegions?.(uri, regions) ?? null;
}

/** Scans a media file for embedded C2PA Content Credentials and reports
 *  whether they declare AI/synthetic generation. Empty object when the
 *  file is unavailable or carries no manifest. */
export async function detectContentCredentials(uri: string): Promise<ContentCredentialsResult> {
  return native?.detectContentCredentials?.(uri) ?? {};
}

export async function extractImageSignals(uri: string, includeOcr = true): Promise<ExtractedImageSignals> {
  if (!native?.extractImageSignals) {
    throw new Error('ScrollShield native frame extractor is unavailable. Rebuild the Android app.');
  }
  return native.extractImageSignals(uri, includeOcr);
}

/** Live screen frames only: base64 192x192 RGB of each frame's video area. */
export async function extractLiveFrames(uris: string[]): Promise<string[]> {
  if (!native?.extractLiveFrames) {
    throw new Error('ScrollShield native frame extractor is unavailable. Rebuild the Android app.');
  }
  return native.extractLiveFrames(uris);
}

export async function extractVideoSignals(uri: string): Promise<ExtractedVideoSignals> {
  if (!native?.extractVideoSignals) {
    throw new Error('ScrollShield native video extractor is unavailable. Rebuild the Android app.');
  }
  return native.extractVideoSignals(uri);
}

export async function extractAudioSignals(
  uri: string,
  onProgress?: (progress: TranscriptProgress) => void
): Promise<ExtractedAudioSignals> {
  if (!native?.extractAudioSignals) {
    throw new Error('ScrollShield native audio extractor is unavailable. Rebuild the Android app.');
  }
  const subscription = native.addListener('onTranscript', (progress) => {
    if (progress.uri === uri) onProgress?.(progress);
  });
  try {
    return await native.extractAudioSignals(uri);
  } finally {
    subscription.remove();
  }
}

/** The 192x192 frames of a clip as JPEG data URIs: exactly what the detector sees. */
export async function clipThumbnails(clipBase64: string): Promise<string[]> {
  return native?.clipThumbnails?.(clipBase64) ?? [];
}

export function isSpeechModelInstalled(): boolean {
  return native?.isSpeechModelInstalled?.() ?? false;
}

/** Verifies a downloaded model file and moves it into place. */
export async function installSpeechModel(uri: string): Promise<void> {
  if (!native?.installSpeechModel) throw new Error('Update the Maalam app first.');
  await native.installSpeechModel(uri);
}

export async function removeSpeechModel(): Promise<void> {
  await native?.removeSpeechModel?.();
}

export function getLiveSpeech(): LiveSpeech {
  return native?.getLiveSpeech?.() ?? { state: 'off', message: '', text: '', audioMs: 0, tookMs: 0, skippedMs: 0 };
}

/** Publishes the steps of a live check to the bubble and the Scan tab. */
export function reportProcess(process: string): void {
  native?.reportProcess?.(process);
}

export function getLiveProcess(): string | null {
  return native?.getLiveProcess?.() ?? null;
}
