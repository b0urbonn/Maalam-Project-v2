const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');

const output = { exports: {} };
new Function('module', 'exports', ts.transpileModule(
  readFileSync('src/detection/liveFrames.ts', 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
).outputText)(output, output.exports);
const { framesToDelete, liveFrameUris } = output.exports;

const cache = 'file:///data/cache/';
const uri = (name) => `${cache}monitor-frames/${name}.jpg`;

test('a burst keeps its order and its repeated frames', () => {
  const frameUris = [uri('a'), uri('a'), uri('b'), uri('c')];
  assert.deepEqual(liveFrameUris({ imageUri: uri('c'), frameUris }), frameUris);
});

test('a burst never exceeds one clip and keeps the newest frames', () => {
  const frameUris = ['a', 'b', 'c', 'd', 'e'].map(uri);
  assert.deepEqual(liveFrameUris({ frameUris }), ['b', 'c', 'd', 'e'].map(uri));
});

test('single-frame captures and malformed bursts fall back to imageUri', () => {
  assert.deepEqual(liveFrameUris({ imageUri: uri('a') }), [uri('a')]);
  assert.deepEqual(liveFrameUris({ imageUri: uri('a'), frameUris: [] }), [uri('a')]);
  assert.deepEqual(liveFrameUris({ imageUri: uri('a'), frameUris: [null, ''] }), [uri('a')]);
  assert.deepEqual(liveFrameUris({}), []);
});

test('clean-up covers every distinct cached frame and nothing outside the cache', () => {
  assert.deepEqual(
    framesToDelete({ imageUri: uri('b'), frameUris: [uri('a'), uri('a'), uri('b'), null, 'file:///data/files/x.jpg'] }, cache),
    [uri('b'), uri('a')]
  );
  assert.deepEqual(framesToDelete({}, cache), []);
});

function loadModule(path, resolve) {
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', ts.transpileModule(
    readFileSync(path, 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
  ).outputText)(mod, mod.exports, resolve);
  return mod.exports;
}

test('pushing a burst leaves exactly its 4 frames in the clip, with or without a scene cut', () => {
  const helpers = loadModule('src/ai/scrollShieldHelpers.ts', () => ({}));
  const { ScrollShieldEngine } = loadModule('src/ai/ScrollShieldEngine.ts', (name) =>
    name === './scrollShieldHelpers' ? helpers : { Platform: { OS: 'android' } });
  const engine = new ScrollShieldEngine();
  const { CLIP_LEN, FRAME_FLOATS } = helpers;
  const push = (values) => values.forEach((v) =>
    engine.pushFrame(new Uint8Array(FRAME_FLOATS).fill(v), 'shared'));
  const clip = () => Array.from({ length: CLIP_LEN }, (_, t) =>
    Math.round(engine.clipBuffer[t * FRAME_FLOATS] * 255));

  push([10, 11, 12, 13]);
  assert.deepEqual(clip(), [10, 11, 12, 13]);
  push([20, 21, 22, 23]);
  assert.deepEqual(clip(), [20, 21, 22, 23]);
  push([200, 201, 202, 203]); // cut between bursts
  assert.deepEqual(clip(), [200, 201, 202, 203]);
  push([210, 211, 20, 21]); // cut inside a burst drops the earlier scene
  assert.deepEqual(clip(), [20, 20, 20, 21]);
});
