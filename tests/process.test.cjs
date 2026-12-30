const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');

function load(file) {
  const js = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function('module', 'exports', 'require', js)(module, module.exports, require);
  return module.exports;
}
const { trackProcess, failProcess, parseProcess } = load('src/detection/process.ts');
const { fileSpeechDetail, liveSpeechDetail } = load('src/speech/transcriptDetail.ts');

test('a video check reports its steps in order and as they finish', () => {
  const seen = [];
  const process = trackProcess('video', (next) => seen.push(next));
  assert.deepEqual(seen[0].steps.map((s) => s.id), ['frames', 'visual', 'text', 'speech', 'scam', 'result']);
  assert.ok(seen[0].steps.every((s) => s.state === 'waiting'));
  process.update('speech', 'running', { text: 'mag invest' });
  process.update('speech', 'done', { detail: 'Finished.' });
  const speech = seen.at(-1).steps[3];
  assert.deepEqual([speech.state, speech.text, speech.detail], ['done', 'mag invest', 'Finished.']);
  assert.equal(seen[1].steps[3].state, 'running');
});

test('an error marks only the running step, and saved steps can be read back', () => {
  let last;
  const process = trackProcess('text', (next) => { last = next; });
  process.update('text', 'done');
  process.update('scam', 'running');
  const failed = failProcess(last, 'Stopped.');
  assert.deepEqual(failed.steps.map((s) => s.state), ['done', 'failed', 'waiting']);
  assert.deepEqual(parseProcess(JSON.stringify(failed)), failed);
  for (const bad of [null, '', '{', '{}', 'null']) assert.equal(parseProcess(bad), null);
});

test('the speech step never claims a transcript it does not have', () => {
  const audio = { engine: 'maalam', speechTranscript: 'hello', urls: [], durationMs: 6000, tookMs: 3000 };
  assert.match(fileSpeechDetail(audio).detail, /6\.0 s of sound transcribed in 3\.0 s/);
  assert.equal(fileSpeechDetail({ ...audio, engine: 'none' }).state, 'skipped');
  assert.equal(fileSpeechDetail({ ...audio, engine: 'no_audio' }).state, 'skipped');
  assert.match(fileSpeechDetail({ ...audio, speechTranscript: ' ' }).detail, /No clear speech/);
  const live = { state: 'listening', message: '', text: '', audioMs: 0, tookMs: 0, skippedMs: 0 };
  for (const state of ['off', 'unsupported', 'no_model', 'no_permission']) {
    assert.equal(liveSpeechDetail({ ...live, state }).state, 'skipped');
  }
  assert.equal(liveSpeechDetail({ ...live, state: 'error', message: 'x' }).state, 'failed');
  assert.match(liveSpeechDetail({ ...live, text: 'kumusta', audioMs: 6000, tookMs: 9000, skippedMs: 6000 }).detail, /fell behind/);
});
