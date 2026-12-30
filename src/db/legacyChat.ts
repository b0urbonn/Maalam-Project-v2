import { deleteAllAttachments } from '@/attachments/files';
import { getDb } from './client';

/** Delete messages saved by app versions that still had the assistant chat. */
export async function clearLegacyChat(): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM messages');
  await db.runAsync('DELETE FROM conversations');
  await deleteAllAttachments();
}
