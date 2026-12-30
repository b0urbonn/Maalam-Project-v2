const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');

const safe = { flagged: false, verdict: 'safe', confidence: 90, summary: 'Safe.', findings: [] };
const scam = {
  flagged: true, verdict: 'harmful', confidence: 80, summary: 'Asks for a code.',
  findings: [{ category: 'harmful', label: 'Credential request', confidence: 80, description: '' }],
};

function load({ analyze, readLink }) {
  const code = ts.transpileModule(readFileSync('src/detection/manualCheck.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const output = { exports: {} };
  new Function('module', 'exports', 'require', code)(output, output.exports, (name) => {
    if (name === '@/detection/analyze') return { analyzeContent: analyze };
    if (name === '@/detection/publicLink') return { readPublicLink: readLink };
    throw new Error(`Unexpected runtime dependency: ${name}`);
  });
  return output.exports;
}
const noLink = async () => { throw new Error('should not open a link'); };

test('checks pasted text on the device without opening anything', async () => {
  const seen = [];
  const { manualCheck } = load({ analyze: async (i) => { seen.push(i); return scam; }, readLink: noLink });
  const reply = await manualCheck('  Ibigay ang OTP mo  ', {});
  assert.deepEqual(seen, [{ kind: 'text', text: 'Ibigay ang OTP mo' }]);
  assert.match(reply, /Possible scam or harmful content · 80%/);
  assert.match(reply, /• Credential request/);
});

test('a flagged item wins over a more confident safe one', async () => {
  const { manualCheck } = load({ analyze: async (i) => (i.kind === 'image' ? scam : safe), readLink: noLink });
  assert.match(await manualCheck('hello', {}, undefined, { kind: 'image', uri: 'file://a.jpg' }), /Possible scam/);
});

test('an attachment alone is checked, and a link beside it is not opened', async () => {
  const seen = [];
  const { manualCheck } = load({ analyze: async (i) => { seen.push(i.kind); return safe; }, readLink: noLink });
  const image = { kind: 'image', uri: 'file://a.jpg' };
  assert.match(await manualCheck('', {}, undefined, image), /does not prove/);
  await manualCheck('https://example.com', {}, undefined, image);
  assert.deepEqual(seen, ['image', 'text', 'image']);
});

test('a link is opened, its text and media are checked, and temporary media is removed', async () => {
  const seen = [];
  let disposed = 0;
  const { manualCheck } = load({
    analyze: async (i) => { seen.push(i.kind); return safe; },
    readLink: async (url) => {
      assert.equal(url, 'https://www.example.com/post');
      return { text: 'page', attachment: { kind: 'video', uri: 'file://v.mp4' }, scope: 'Checked the video.', dispose: async () => { disposed++; } };
    },
  });
  assert.match(await manualCheck('www.example.com/post', {}), /Checked the video\./);
  assert.deepEqual(seen, ['text', 'text', 'video']);
  assert.equal(disposed, 1);
});

test('an unreadable link still gets a text check and says so', async () => {
  const { manualCheck } = load({ analyze: async () => safe, readLink: async () => { throw new Error('This post requires login.'); } });
  assert.match(await manualCheck('https://example.com', {}), /Only the text and link address were checked\. This post requires login\./);
});

test('empty input is rejected', async () => {
  const { manualCheck } = load({ analyze: async () => safe, readLink: noLink });
  await assert.rejects(manualCheck('  ', {}), /Paste text or a link/);
});
