import type { Detection } from '@/db/detections';
import type { Scan } from '@/db/scans';

export type HistoryFilter = 'all' | 'alerts' | 'scans';
export type HistoryItem = (
  { kind: 'alert'; detection: Detection; at: number; key: string }
  | { kind: 'scan'; scan: Scan; at: number; key: string }
) & { sample?: true };
/** Merge the same persisted records used by the Alerts and Scan result screens. */
export function mergeHistoryItems(detections: Detection[], scans: Scan[]): HistoryItem[] {
  return [
    ...detections.map(detection => ({ kind: 'alert' as const, detection, at: detection.createdAt, key: `a-${detection.id}` })),
    ...scans.map(scan => ({ kind: 'scan' as const, scan, at: scan.createdAt, key: `s-${scan.id}` })),
  ].sort((a, b) => b.at - a.at);
}

export function localDayStart(timestamp: number): number {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function nextLocalDay(timestamp: number, offset = 1): number {
  const date = new Date(localDayStart(timestamp));
  date.setDate(date.getDate() + offset);
  return date.getTime();
}

export function historyForDay(items: HistoryItem[], start: number): HistoryItem[] {
  const end = nextLocalDay(start);
  return items.filter(item => item.at >= start && item.at < end);
}

export function filterHistory(items: HistoryItem[], filter: HistoryFilter): HistoryItem[] {
  return items.filter(item => filter === 'all' || item.kind === (filter === 'alerts' ? 'alert' : 'scan'));
}
