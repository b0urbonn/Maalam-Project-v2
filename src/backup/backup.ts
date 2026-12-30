// Back up / restore portable settings as one JSON file. Backups made by older
// versions also hold chat messages, which are ignored.
import * as DocumentPicker from 'expo-document-picker';
import { DEFAULT_SETTINGS, type Settings } from '@/settings/storage';
import { readFile, saveFile } from './file';

export const BACKUP_FORMAT = 'maalam-backup';
export const BACKUP_VERSION = 1;

type BackupSettings = Pick<Settings, 'localBackend' | 'nickname' | 'theme'>;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  createdAt: number;
  settings: BackupSettings;
}

export async function exportBackup(settings: Settings): Promise<void> {
  const { localBackend, nickname, theme } = settings;
  const backup: BackupFile = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: Date.now(),
    settings: { localBackend, nickname, theme },
  };
  const date = new Date().toLocaleDateString('en-CA');
  await saveFile(`maalam-backup-${date}.json`, JSON.stringify(backup, null, 2));
}

/** Parse + validate backup JSON. Exported so it can be unit-tested. */
export function parseBackup(text: string): BackupFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This is not a valid backup file.');
  }
  const b = data as BackupFile;
  if (b?.format !== BACKUP_FORMAT || typeof b.version !== 'number') {
    throw new Error('This is not a valid backup file.');
  }
  if (b.version > BACKUP_VERSION) {
    throw new Error('This backup was made by a newer version of the app.');
  }
  if (typeof b.settings !== 'object' || b.settings === null) {
    throw new Error('This is not a valid backup file.');
  }
  return b;
}

export async function pickBackup(): Promise<BackupFile | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: '*/*',
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (result.canceled) return null;
  return parseBackup(await readFile(result.assets[0].uri));
}

type UpdateFn = <K extends keyof Settings>(
  key: K,
  value: Settings[K]
) => void;

export async function restoreBackup(
  backup: BackupFile,
  update: UpdateFn
): Promise<void> {
  const s = backup.settings;
  const is = <K extends keyof BackupSettings>(
    key: K,
    valid: (v: BackupSettings[K]) => boolean
  ) => typeof s[key] === typeof DEFAULT_SETTINGS[key] && valid(s[key]);
  if (
    is(
      'localBackend',
      (v) => v === 'auto' || v === 'cpu' || v === 'gpu' || v === 'npu'
    )
  ) {
    update('localBackend', s.localBackend);
  }
  if (is('nickname', () => true)) update('nickname', s.nickname);
  if (is('theme', (v) => v === 'light' || v === 'dark')) update('theme', s.theme);
}
