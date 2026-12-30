// The optional offline speech model: Omnilingual ASR 300M CTC, int8 (Apache-2.0).
// Downloaded once, checked by the native module, then used without internet.
import * as FileSystem from 'expo-file-system/legacy';
import { useSyncExternalStore } from 'react';
import { installSpeechModel, isSpeechModelInstalled, removeSpeechModel, supportsAppMonitor } from '@/monitor/native';

const MODEL_URL =
  'https://huggingface.co/csukuangfj2/sherpa-onnx-omnilingual-asr-1600-languages-300M-ctc-int8-2025-11-12/resolve/6fc542a3b0661c8278cca1230c34deb989f31202/model.int8.onnx';
const MODEL_BYTES = 365_352_120;
export const MODEL_SIZE_LABEL = '365 MB';

export interface SpeechModelState {
  status: 'missing' | 'downloading' | 'checking' | 'ready';
  /** 0..1 while downloading. */
  progress: number;
  error?: string;
}

let state: SpeechModelState | null = null;
let download: FileSystem.DownloadResumable | null = null;
const listeners = new Set<() => void>();

function current(): SpeechModelState {
  state ??= { status: isSpeechModelInstalled() ? 'ready' : 'missing', progress: 0 };
  return state;
}

function set(next: SpeechModelState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useSpeechModel = () => useSyncExternalStore(subscribe, current, current);

export async function downloadSpeechModel(): Promise<void> {
  if (!supportsAppMonitor || current().status !== 'missing') return;
  set({ status: 'downloading', progress: 0 });
  const target = `${FileSystem.cacheDirectory}speech-model.download`;
  try {
    // Room for the file itself plus some working space.
    if ((await FileSystem.getFreeDiskStorageAsync()) < MODEL_BYTES * 1.2) {
      throw new Error('Not enough free storage. Free up about 450 MB and try again.');
    }
    let shown = 0;
    download = FileSystem.createDownloadResumable(MODEL_URL, target, {}, ({ totalBytesWritten }) => {
      const progress = Math.min(1, totalBytesWritten / MODEL_BYTES);
      if (progress - shown < 0.005) return;
      shown = progress;
      if (current().status === 'downloading') set({ status: 'downloading', progress });
    });
    const result = await download.downloadAsync();
    if (!result) {
      set({ status: 'missing', progress: 0 });
      return;
    }
    if (result.status !== 200) throw new Error(`Download failed (code ${result.status}).`);
    set({ status: 'checking', progress: 1 });
    await installSpeechModel(target);
    set({ status: 'ready', progress: 1 });
  } catch (error) {
    set({
      status: 'missing',
      progress: 0,
      error: error instanceof Error ? error.message : 'Download failed. Please try again.',
    });
  } finally {
    download = null;
    await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => {});
  }
}

export async function cancelSpeechModelDownload(): Promise<void> {
  await download?.cancelAsync();
}

export async function deleteSpeechModel(): Promise<void> {
  await removeSpeechModel();
  set({ status: 'missing', progress: 0 });
}
