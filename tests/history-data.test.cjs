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
