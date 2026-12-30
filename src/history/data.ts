import type { Detection } from '@/db/detections';
import type { Scan } from '@/db/scans';

export type HistoryFilter = 'all' | 'alerts' | 'scans';
export type HistoryItem = (
  { kind: 'alert'; detection: Detection; at: number; key: string }
  | { kind: 'scan'; scan: Scan; at: number; key: string }
) & { sample?: true };
export interface HistoryDay {
  start: number;
  screenMinutes: number | null;
  alerts: number;
  scans: number;
  items: HistoryItem[];
}

/** Eight calendar boundaries close all seven buckets, including historical weeks. */
export function historyWeekStarts(today: number, weekOffset = 0): number[] {
  return Array.from({ length: 8 }, (_, index) => {
    const date = new Date(today);
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - 6 + weekOffset * 7 + index);
    return date.getTime();
  });
}

export function buildHistoryDays(
  starts: number[],
  detections: Detection[],
  scans: Scan[],
  usageMs: number[] | null,
): HistoryDay[] {
  const items = mergeHistoryItems(detections, scans);
  return starts.slice(0, -1).map((start, index) => {
    const dayItems = items.filter(item => item.at >= start && item.at < starts[index + 1]);
    return {
      start,
      screenMinutes: usageMs === null ? null : Math.max(0, Math.round((usageMs[index] ?? 0) / 60000)),
      alerts: dayItems.filter(item => item.kind === 'alert').length,
      scans: dayItems.filter(item => item.kind === 'scan').length,
      items: dayItems,
    };
  });
}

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
