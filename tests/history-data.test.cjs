const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');

function load(path, dependencies = {}) {
  const code = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const output = { exports: {} };
  new Function('module', 'exports', 'require', code)(output, output.exports, name => {
    if (!(name in dependencies)) throw new Error(`Unexpected runtime dependency: ${name}`);
    return dependencies[name];
  });
  return output.exports;
}
const data = load('src/history/data.ts');
const today = new Date(2026, 10, 3).getTime();

test('uses local calendar midnights and closes previous weeks without overlap', () => {
  const starts = data.historyWeekStarts(today);
  assert.equal(starts.length, 8);
  assert.equal(new Date(starts[0]).getDate(), 28);
  assert.equal(new Date(starts[0]).getMonth(), 9);
  for (const start of starts) assert.equal(new Date(start).getHours(), 0);
  const previous = data.historyWeekStarts(today, -1);
  assert.equal(previous[7], starts[0]);
  assert.equal(starts[6], today);
});

test('merges alert and scan records newest first with stable distinct keys', () => {
  const starts = data.historyWeekStarts(today);
  const alerts = [{ id: 'same', createdAt: starts[2] + 2000 }];
  const scans = [{ id: 'same', createdAt: starts[2] + 3000 }];
  const days = data.buildHistoryDays(starts, alerts, scans, [0, 0, 123 * 60000]);
  assert.deepEqual(days[2].items.map(item => item.key), ['s-same', 'a-same']);
  assert.equal(days[2].alerts, 1);
  assert.equal(days[2].scans, 1);
  assert.equal(days[2].screenMinutes, 123);
  assert.equal(days[0].screenMinutes, 0);
});

test('assigns midnight exactly once and excludes out-of-week records', () => {
  const starts = data.historyWeekStarts(today);
  const alerts = [
    { id: 'before', createdAt: starts[0] - 1 },
    { id: 'midnight', createdAt: starts[1] },
    { id: 'after', createdAt: starts[7] },
  ];
  const days = data.buildHistoryDays(starts, alerts, [], null);
  assert.equal(days[0].alerts, 0);
  assert.equal(days[1].alerts, 1);
  assert.equal(days.reduce((total, day) => total + day.alerts, 0), 1);
  assert.ok(days.every(day => day.screenMinutes === null));
});

test('overall history keeps records outside the visible week and filters without changing totals', () => {
  const alerts = [{ id: 'old-alert', createdAt: today - 90 * 86400000 }];
  const scans = [{ id: 'new-scan', createdAt: today + 60000 }];
  const all = data.mergeHistoryItems(alerts, scans);
  assert.deepEqual(all.map(item => item.key), ['s-new-scan', 'a-old-alert']);
  assert.equal(data.filterHistory(all, 'all').length, 2);
  assert.equal(data.filterHistory(all, 'scans').length, 1);
  assert.equal(data.filterHistory(all, 'alerts').length, 1);
  assert.equal(all.length, 2);
});

test('custom date selection uses calendar boundaries across daylight saving changes', () => {
  const day = new Date(2026, 10, 1).getTime();
  const next = data.nextLocalDay(day);
  assert.equal(new Date(next).getDate(), 2);
  assert.equal(new Date(next).getHours(), 0);
  const all = data.mergeHistoryItems([
    { id: 'start', createdAt: day },
    { id: 'end', createdAt: next - 1 },
    { id: 'next-day', createdAt: next },
  ], []);
  assert.deepEqual(data.historyForDay(all, day).map(item => item.key), ['a-end', 'a-start']);
  assert.equal(data.nextLocalDay(next, -1), day);
});
