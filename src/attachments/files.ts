// Attachments: images picked from the gallery and voice recordings, copied
// into the app's private storage.
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import { newId } from '@/db/client';

const attachmentsDir = () => `${FileSystem.documentDirectory}attachments/`;
export const scansDir = () => `${FileSystem.documentDirectory}scans/`;

function extOf(mimeType?: string): string {
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/webp') return 'webp';
  return 'jpg';
}

async function copyIntoAttachments(
  from: string,
  ext: string
): Promise<string> {
  const dest = `${attachmentsDir()}${newId()}.${ext}`;
  await FileSystem.makeDirectoryAsync(attachmentsDir(), {
    intermediates: true,
  }).catch(() => {});
  await FileSystem.copyAsync({ from, to: dest });
  return dest;
}

/** Copy a picked or recorded file into scan storage. */
export async function copyIntoScans(from: string, id: string): Promise<string> {
  const ext = from.split('?')[0].split('.').pop()?.toLowerCase() || 'bin';
  const dest = `${scansDir()}${id}.${ext}`;
  await FileSystem.makeDirectoryAsync(scansDir(), { intermediates: true }).catch(() => {});
  await FileSystem.copyAsync({ from, to: dest });
  return dest;
}

/**
 * Pick one image from the gallery and copy it into private storage.
 * Returns the stored file's URI, or null if the user cancelled.
 */
export async function pickImage(): Promise<string | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 0.7,
  });
  if (result.canceled || result.assets.length === 0) return null;
  const asset = result.assets[0];
  return copyIntoAttachments(asset.uri, extOf(asset.mimeType));
}

/** Pick a video clip; keeps the container extension. */
export async function pickVideo(): Promise<{ uri: string; name: string; size: number } | null> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'] });
  if (result.canceled || result.assets.length === 0) return null;
  const asset = result.assets[0];
  return {
    uri: asset.uri,
    name: asset.fileName ?? asset.uri.split('/').pop() ?? 'video',
    size: asset.fileSize ?? 0,
  };
}

/** Pick an audio file from the file browser. */
export async function pickAudioFile(): Promise<{ uri: string; name: string; size: number } | null> {
  const DocumentPicker = await import('expo-document-picker');
  const result = await DocumentPicker.getDocumentAsync({
    type: 'audio/*',
    copyToCacheDirectory: true,
  });
  if (result.canceled || result.assets.length === 0) return null;
  const asset = result.assets[0];
  return { uri: asset.uri, name: asset.name, size: asset.size ?? 0 };
}

/**
 * Move a finished voice recording into private storage. Recordings are AAC,
 * but the source extension is kept if it differs.
 */
export async function saveRecording(tmpUri: string): Promise<string> {
  const ext = tmpUri.split('.').pop()?.toLowerCase() || 'aac';
  return copyIntoAttachments(tmpUri, ext);
}

/** Remove every stored attachment (data reset). */
export async function deleteAllAttachments(): Promise<void> {
  await FileSystem.deleteAsync(attachmentsDir(), { idempotent: true });
}

/** Remove every stored scan media file (data reset). */
export async function deleteAllScanMedia(): Promise<void> {
  await FileSystem.deleteAsync(scansDir(), { idempotent: true });
}
