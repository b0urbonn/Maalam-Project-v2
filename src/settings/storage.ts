import Storage from 'expo-sqlite/kv-store';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

export type LocalBackend = 'auto' | 'npu' | 'gpu' | 'cpu';
export type ThemeMode = 'light' | 'dark';

const KEYS = {
  localBackend: 'localBackend',
  onboarded: 'onboarded',
  theme: 'theme',
  monitoredApps: 'monitoredApps',
  monitoringEnabled: 'monitoringEnabled',
  alertsSeenAt: 'alertsSeenAt',
} as const;

/** Saved by versions that had the assistant chat; only ever deleted now. */
const LEGACY_API_KEY = 'gemini_api_key';

export interface MonitoredApp {
  packageName: string;
  label: string;
}

export interface Settings {
  localBackend: LocalBackend;
  onboarded: boolean;
  theme: ThemeMode;
  monitoredApps: MonitoredApp[];
  monitoringEnabled: boolean;
  /** Alerts newer than this timestamp count as unread. */
  alertsSeenAt: number;
}

export const DEFAULT_SETTINGS: Settings = {
  localBackend: 'auto',
  onboarded: false,
  theme: 'light',
  monitoredApps: [],
  monitoringEnabled: true,
  alertsSeenAt: 0,
};

export async function loadSettings(): Promise<Settings> {
  const [
    localBackend,
    onboarded,
    theme,
    monitoredApps,
    monitoringEnabled,
    alertsSeenAt,
  ] = await Promise.all([
    Storage.getItem(KEYS.localBackend),
    Storage.getItem(KEYS.onboarded),
    Storage.getItem(KEYS.theme),
    Storage.getItem(KEYS.monitoredApps),
    Storage.getItem(KEYS.monitoringEnabled),
    Storage.getItem(KEYS.alertsSeenAt),
  ]);
  return {
    localBackend:
      localBackend === 'npu' || localBackend === 'gpu' || localBackend === 'cpu'
        ? localBackend
        : 'auto',
    onboarded: onboarded === 'true',
    theme: theme === 'dark' ? 'dark' : 'light',
    monitoredApps: parseMonitoredApps(monitoredApps),
    monitoringEnabled: monitoringEnabled !== 'false',
    alertsSeenAt: Number(alertsSeenAt) || 0,
  };
}

export async function saveSetting<K extends keyof Settings>(
  key: K,
  value: Settings[K]
): Promise<void> {
  switch (key) {
    case 'localBackend':
      return Storage.setItemAsync(KEYS.localBackend, value as string);
    case 'onboarded':
      return Storage.setItemAsync(KEYS.onboarded, String(value));
    case 'theme':
      return Storage.setItemAsync(KEYS.theme, value as string);
    case 'monitoredApps':
      return Storage.setItemAsync(KEYS.monitoredApps, JSON.stringify(value));
    case 'monitoringEnabled':
      return Storage.setItemAsync(KEYS.monitoringEnabled, String(value));
    case 'alertsSeenAt':
      return Storage.setItemAsync(KEYS.alertsSeenAt, String(value));
  }
}

function parseMonitoredApps(raw: string | null): MonitoredApp[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (a): a is MonitoredApp =>
        typeof a === 'object' &&
        a !== null &&
        typeof a.packageName === 'string' &&
        typeof a.label === 'string'
    );
  } catch {
    return [];
  }
}

/** Erase every saved setting, including an API key left by an older version. */
export async function resetSettings(): Promise<void> {
  await Storage.clearAsync();
  if (Platform.OS !== 'web') await SecureStore.deleteItemAsync(LEGACY_API_KEY);
}
