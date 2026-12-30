// Web stand-in for native.ts: protected-app monitoring is Android-only, so
// this module serves demo data that lets the monitor UI be previewed in the
// browser.
import type { AudioTestState } from './audioTest';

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

function svgIcon(letter: string, color: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96">` +
    `<rect width="96" height="96" rx="22" fill="${color}"/>` +
    `<text x="48" y="64" font-family="sans-serif" font-size="44" font-weight="bold" fill="#ffffff" text-anchor="middle">${letter}</text>` +
    `</svg>`;
  // Keep the markup raw: RN-web's Image re-encodes `;utf8,` SVG URIs itself
  // (double-encoding breaks the load). See react-native-web svgDataUriPattern.
  return `data:image/svg+xml;utf8,${svg}`;
}

const DEMO_APPS: InstalledApp[] = [
  { packageName: 'com.zhiliaoapp.musically', label: 'TikTok', iconUri: svgIcon('T', '#111111') },
  { packageName: 'com.facebook.katana', label: 'Facebook', iconUri: svgIcon('F', '#1877F2') },
  { packageName: 'com.instagram.android', label: 'Instagram', iconUri: svgIcon('I', '#C13584') },
  { packageName: 'com.google.android.youtube', label: 'YouTube', iconUri: svgIcon('Y', '#FF0000') },
  { packageName: 'com.facebook.orca', label: 'Messenger', iconUri: svgIcon('M', '#00B2FF') },
  { packageName: 'com.twitter.android', label: 'X', iconUri: svgIcon('X', '#14171A') },
  { packageName: 'org.telegram.messenger', label: 'Telegram', iconUri: svgIcon('T', '#26A5E4') },
  { packageName: 'com.whatsapp', label: 'WhatsApp', iconUri: svgIcon('W', '#25D366') },
];

// Pretend the accessibility service was enabled from the onboarding step.
let simulatedServiceOn = false;

export const supportsAppMonitor = true;

export async function getInstalledApps(): Promise<InstalledApp[]> {
  return DEMO_APPS;
}

/** Demo icons are inline SVG data URLs, not cached files. */
export function appIconUri(packageName: string): string {
  return DEMO_APPS.find((a) => a.packageName === packageName)?.iconUri ?? '';
}

export async function launchApp(packageName: string): Promise<boolean> {
  const label = DEMO_APPS.find((a) => a.packageName === packageName)?.label ?? packageName;
  window.alert(`On Android this opens ${label}.`);
  return true;
}

export function isMonitorServiceEnabled(): boolean {
  return simulatedServiceOn;
}

export function supportsScreenshots(): boolean {
  return true;
}

export function openAccessibilitySettings(): void {
  simulatedServiceOn = true;
}

export function setMonitorConfig(_config: MonitorConfig): void {}

export function reportResult(_frameId: string, _result: MonitorResult | null, _error?: string): void {}

export function reportQuickReply(_requestId: string, _reply: string | null, _error: string | null): void {}

export function getMonitorServiceStatus(): { enabled: boolean; connected: boolean; sharing: boolean } {
  return { enabled: simulatedServiceOn, connected: simulatedServiceOn, sharing: false };
}

export async function requestScreenShare(): Promise<boolean> {
  return false;
}

export function stopScreenShare(): void {}

export function supportsAudioCaptureTest(): boolean { return false; }
export async function startAudioCaptureTest(_packageName: string): Promise<boolean> { return false; }
export function stopAudioCaptureTest(): void {}
export function getAudioCaptureTestState(): AudioTestState { return { running: null, results: {} }; }

export async function cropDetectedRegions(_uri: string, _regions: DetectedRegion[]): Promise<(string | null)[]> { return []; }
export async function annotateDetectedRegions(_uri: string, _regions: DetectedRegion[]): Promise<string | null> { return null; }
export async function detectContentCredentials(_uri: string): Promise<ContentCredentialsResult> { return {}; }

export interface LiveSpeech {
  state: 'off' | 'unsupported' | 'no_model' | 'no_permission' | 'loading' | 'listening' | 'silent' | 'transcribing' | 'error';
  message: string;
  text: string;
  audioMs: number;
  tookMs: number;
  skippedMs: number;
}

export async function clipThumbnails(_clipBase64: string): Promise<string[]> { return []; }
export function isSpeechModelInstalled(): boolean { return false; }
export async function installSpeechModel(_uri: string): Promise<void> {}
export async function removeSpeechModel(): Promise<void> {}
export function getLiveSpeech(): LiveSpeech {
  return { state: 'off', message: '', text: '', audioMs: 0, tookMs: 0, skippedMs: 0 };
}
export function reportProcess(_process: string): void {}

/** Sample check, so the step view can be previewed in the browser. */
const SAMPLE_PROCESS = JSON.stringify({
  at: Date.now(),
  steps: [
    { id: 'frames', title: 'Get the frames', state: 'done', detail: '4 frames taken from the video area of the screen.',
      images: ['#C98B5B', '#C08457', '#B77D52', '#AF764D'].map((color) => svgIcon('', color)) },
    { id: 'visual', title: 'Check for AI or face swap', state: 'done', detail: 'The frames look AI-generated.',
      scores: [{ label: 'Real', value: 9 }, { label: 'AI-generated', value: 84 }, { label: 'Face swap', value: 5 }, { label: 'App screen', value: 2 }] },
    { id: 'text', title: 'Read the text', state: 'done', detail: 'Words found on the screen.', text: 'Kumita ng 5,000 araw-araw! I-click ang link sa bio.' },
    { id: 'speech', title: 'Turn speech into text', state: 'done', detail: 'Last 30 seconds. Some words may be wrong.', text: 'mag invest lang kayo ng limang daan at doble agad ang pera ninyo' },
    { id: 'scam', title: 'Look for scam signs', state: 'running' },
    { id: 'result', title: 'Result', state: 'waiting' },
  ],
});
export function getLiveProcess(): string | null { return SAMPLE_PROCESS; }
