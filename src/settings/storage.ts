import Storage from 'expo-sqlite/kv-store';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

export type LocalBackend = 'auto' | 'npu' | 'gpu' | 'cpu';
export type ThemeMode = 'light' | 'dark';

const KEYS = {
  localBackend: 'localBackend',
  nickname: 'nickname',
  profileAvatar: 'profileAvatar',
  onboarded: 'onboarded',
  joinedAt: 'joinedAt',
  theme: 'theme',
  monitoredApps: 'monitoredApps',
  monitoringEnabled: 'monitoringEnabled',
  alertsSeenAt: 'alertsSeenAt',
  appLockEnabled: 'appLockEnabled',
  appLockTimeout: 'appLockTimeout',
} as const;

export type AppLockTimeout = 'immediate' | '1m' | '5m';

/** Saved by versions that had the assistant chat; only ever deleted now. */
const LEGACY_API_KEY = 'gemini_api_key';

export interface MonitoredApp {
  packageName: string;
  label: string;
}

export interface Settings {
  localBackend: LocalBackend;
  nickname: string;
  profileAvatar: string;
  onboarded: boolean;
  /** When onboarding finished (0 for installs before this field existed). */
  joinedAt: number;
  theme: ThemeMode;
  monitoredApps: MonitoredApp[];
  monitoringEnabled: boolean;
  /** Alerts newer than this timestamp count as unread. */
  alertsSeenAt: number;
  appLockEnabled: boolean;
  appLockTimeout: AppLockTimeout;
}

export const DEFAULT_SETTINGS: Settings = {
  localBackend: 'auto',
  nickname: '',
  profileAvatar: 'kai',
  onboarded: false,
  joinedAt: 0,
  theme: 'light',
  monitoredApps: [],
  monitoringEnabled: true,
  alertsSeenAt: 0,
  appLockEnabled: false,
  appLockTimeout: 'immediate',
};

export async function loadSettings(): Promise<Settings> {
  const [
    localBackend,
    nickname,
    profileAvatar,
    onboarded,
    joinedAt,
    theme,
    monitoredApps,
    monitoringEnabled,
    alertsSeenAt,
    appLockEnabled,
    appLockTimeout,
  ] = await Promise.all([
    Storage.getItem(KEYS.localBackend),
    Storage.getItem(KEYS.nickname),
    Storage.getItem(KEYS.profileAvatar),
    Storage.getItem(KEYS.onboarded),
    Storage.getItem(KEYS.joinedAt),
    Storage.getItem(KEYS.theme),
    Storage.getItem(KEYS.monitoredApps),
    Storage.getItem(KEYS.monitoringEnabled),
    Storage.getItem(KEYS.alertsSeenAt),
    Storage.getItem(KEYS.appLockEnabled),
    Storage.getItem(KEYS.appLockTimeout),
  ]);
  return {
    localBackend:
      localBackend === 'npu' || localBackend === 'gpu' || localBackend === 'cpu'
        ? localBackend
        : 'auto',
    nickname: nickname ?? '',
    profileAvatar: profileAvatar ?? 'kai',
    onboarded: onboarded === 'true',
    joinedAt: Number(joinedAt) || 0,
    theme: theme === 'dark' ? 'dark' : 'light',
    monitoredApps: parseMonitoredApps(monitoredApps),
    monitoringEnabled: monitoringEnabled !== 'false',
    alertsSeenAt: Number(alertsSeenAt) || 0,
    appLockEnabled: appLockEnabled === 'true',
    appLockTimeout:
      appLockTimeout === '1m' || appLockTimeout === '5m'
        ? appLockTimeout
        : 'immediate',
  };
}

export async function saveSetting<K extends keyof Settings>(
  key: K,
  value: Settings[K]
): Promise<void> {
  switch (key) {
    case 'localBackend':
      return Storage.setItemAsync(KEYS.localBackend, value as string);
    case 'nickname':
      return Storage.setItemAsync(KEYS.nickname, value as string);
    case 'profileAvatar':
      return Storage.setItemAsync(KEYS.profileAvatar, value as string);
    case 'onboarded':
      return Storage.setItemAsync(KEYS.onboarded, String(value));
    case 'joinedAt':
      return Storage.setItemAsync(KEYS.joinedAt, String(value));
    case 'theme':
      return Storage.setItemAsync(KEYS.theme, value as string);
    case 'monitoredApps':
      return Storage.setItemAsync(KEYS.monitoredApps, JSON.stringify(value));
    case 'monitoringEnabled':
      return Storage.setItemAsync(KEYS.monitoringEnabled, String(value));
    case 'alertsSeenAt':
      return Storage.setItemAsync(KEYS.alertsSeenAt, String(value));
    case 'appLockEnabled':
      return Storage.setItemAsync(KEYS.appLockEnabled, String(value));
    case 'appLockTimeout':
      return Storage.setItemAsync(KEYS.appLockTimeout, value as string);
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
