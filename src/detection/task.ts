// Headless JS task ("MaalamScan") started by MaalamScanTaskService for each
// captured frame. Analyses the frame with ScrollShield on-device, stores flagged
// detections in SQLite and reports the verdict back to the native monitor service.
import * as FileSystem from 'expo-file-system/legacy';
import { cropFindingRegions, deleteFindingCrops } from '@/attachments/regionCrops';
import { getDb, newId } from '@/db/client';
import { detectionsDir, insertDetection } from '@/db/detections';
import { analyzeFrame, type MonitorFrame } from '@/detection/analyze';
import type { DetectionProcess } from '@/detection/process';
import { framesToDelete } from '@/detection/liveFrames';
import { manualCheck, type CheckAttachment } from '@/detection/manualCheck';
import { annotateDetectedRegions, reportProcess, reportQuickReply, reportResult, type MonitorFinding } from '@/monitor/native';
import { loadSettings } from '@/settings/storage';

export default async function maalamScanTask(
  data: MonitorFrame & {
    mode?: string;
    prompt?: string;
    attachmentUri?: string;
    attachmentKind?: string;
  }
): Promise<void> {
  const frameId = data?.frameId;
  if (!frameId) return;
  if (data.mode === 'manualCheck') {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 110_000);
    try {
      const settings = await loadSettings();
      if (!settings.onboarded) throw new Error('Complete setup in Maalam first.');
      let attachment: CheckAttachment | undefined;
      if (data.attachmentUri) {
        const directory = `${FileSystem.cacheDirectory}monitor-attachments/`;
        const name = data.attachmentUri.slice(directory.length);
        if (
          !data.attachmentUri.startsWith(directory) ||
          !/^[a-zA-Z0-9-]+\.[a-zA-Z0-9]+$/.test(name)
        ) {
          throw new Error('Attachment is unavailable. Choose the file again.');
        }
        const kind = data.attachmentKind;
        if (kind !== 'image' && kind !== 'video' && kind !== 'audio') {
          throw new Error('Unsupported attachment type.');
        }
        attachment = { kind, uri: data.attachmentUri };
      }
      const reply = await manualCheck(
        (data.prompt || '').slice(0, 5000),
        settings,
        controller.signal,
        attachment
      );
      reportQuickReply(frameId, reply, null);
    } catch (e) {
      reportQuickReply(
        frameId,
        null,
        e instanceof Error ? e.message : 'Unable to check this content.'
      );
    } finally {
      clearTimeout(timeout);
    }
    return;
  }

  const controller = new AbortController();
  let croppedFindings: MonitorFinding[] = [];
  let persisted = false;
  let process: DetectionProcess | null = null;
  const timeout = setTimeout(() => controller.abort(), 45_000);
  try {
    await getDb();
    const settings = await loadSettings();
    const userStartedScreenShare = data.mode === 'screenShare';
    if (
      !settings.onboarded ||
      (!userStartedScreenShare &&
        (!settings.monitoringEnabled ||
          !settings.monitoredApps.some((app) => app.packageName === data.packageName)))
    ) {
      reportResult(frameId, null);
      return;
    }

    const result = await analyzeFrame(data, settings, controller.signal, (next) => {
      process = next;
      reportProcess(JSON.stringify(next));
    });
    if (!result) {
      reportResult(frameId, null);
      return;
    }

    croppedFindings = await cropFindingRegions(data.imageUri, result.findings);
    const localizedRegions = croppedFindings
      .map((f) => f.region)
      .filter((r): r is NonNullable<typeof r> => Boolean(r))
      .slice(0, 4);
    const annotatedUri =
      data.imageUri && localizedRegions.length
        ? await annotateDetectedRegions(data.imageUri, localizedRegions).catch(() => null)
        : null;
    const detectionId = newId();
    let screenshotUri: string | null = null;
    if (data.imageUri?.startsWith('file://')) {
      screenshotUri = `${detectionsDir()}${detectionId}.jpg`;
      await FileSystem.makeDirectoryAsync(detectionsDir(), { intermediates: true }).catch(() => {});
      await FileSystem.moveAsync({ from: data.imageUri, to: screenshotUri }).catch(() => {
        screenshotUri = null;
      });
    }
    await insertDetection({
      id: detectionId,
      packageName: data.packageName ?? '',
      appLabel: data.appLabel ?? data.packageName ?? '',
      verdict: result.verdict,
      confidence: result.confidence,
      summary: result.summary,
      findings: croppedFindings,
      screenshotUri,
      screenText: data.screenText ?? null,
      provider: 'scrollshield',
      feedback: null,
      process,
      createdAt: typeof data.capturedAt === 'number' ? data.capturedAt : Date.now(),
    });
    persisted = true;
    reportResult(frameId, {
      detectionId,
      ...result,
      findings: croppedFindings,
      annotatedUri: annotatedUri ?? undefined,
    });
  } catch (e) {
    console.warn('MaalamScan failed:', e);
    reportResult(frameId, null, e instanceof Error ? e.message : 'Screen check failed.');
  } finally {
    clearTimeout(timeout);
    if (!persisted) await deleteFindingCrops(croppedFindings);
    for (const uri of framesToDelete(data, FileSystem.cacheDirectory ?? 'file://')) {
      await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
    }
  }
}
