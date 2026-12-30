const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');

const output = { exports: {} };
new Function('module', 'exports', ts.transpileModule(
  readFileSync('src/monitor/audioTest.ts', 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
).outputText)(output, output.exports);
const { audioTestVerdict, parseAudioTestResults } = output.exports;

const base = {
  testedAt: 1, elapsedMs: 30000, playingMs: 0, soundMs: 0, peak: 0,
  appVersion: '1', androidVersion: '15', device: 'x',
};

test('captured when enough sound arrives, even if the test later errors', () => {
  assert.equal(audioTestVerdict({ ...base, soundMs: 1000 }), 'captured');
  assert.equal(audioTestVerdict({ ...base, soundMs: 9000, error: 'late' }), 'captured');
});

test('silent only when media was really playing; otherwise inconclusive', () => {
  assert.equal(audioTestVerdict({ ...base, playingMs: 20000 }), 'silent');
  assert.equal(audioTestVerdict({ ...base, playingMs: 4999 }), 'inconclusive');
});

test('errors are not reported as a blocked app', () => {
  assert.equal(audioTestVerdict({ ...base, playingMs: 20000, error: 'denied' }), 'error');
});

test('parsing drops malformed entries', () => {
  assert.deepEqual(parseAudioTestResults('not json'), {});
  assert.deepEqual(parseAudioTestResults('null'), {});
  assert.deepEqual(parseAudioTestResults(JSON.stringify({ a: base, b: { peak: 1 }, c: null })), { a: base });
});
