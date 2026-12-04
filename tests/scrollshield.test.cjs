const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const base64Js = require('base64-js');

function loadHelpers() {
  const code = ts.transpileModule(
    readFileSync('src/ai/scrollShieldHelpers.ts', 'utf8'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }
  ).outputText;
  const output = { exports: {} };
  new Function('module', 'exports', 'require', code)(
    output,
    output.exports,
    (name) => (name === 'base64-js' ? base64Js : {})
  );
  return output.exports;
}

const {
  encodeUtf8Bytes,
  extractUrlsFromText,
  mapScrollShieldToVerdict,
} = loadHelpers();

test('encodeUtf8Bytes encodes English, Tagalog/Taglish, and multi-byte UTF-8 into Int32Array(512)', () => {
  const sample = 'Mag-ingat sa GCash scam! 🚨 paypa1-verify.top';
  const encoded = encodeUtf8Bytes(sample);
  assert.equal(encoded.length, 512);
  const expected = Buffer.from(sample, 'utf8');
  for (let i = 0; i < expected.length; i++) {
    assert.equal(encoded[i], expected[i]);
  }
  for (let i = expected.length; i < 512; i++) {
    assert.equal(encoded[i], 0);
  }
});

test('extractUrlsFromText extracts HTTPS links and typosquatted phishing domains', () => {
  const urls = extractUrlsFromText(
    'Verify your wallet now at paypa1-verify.top/login or https://scam-bonus.xyz/claim!'
  );
  assert.deepEqual(urls, [
    'paypa1-verify.top/login',
    'https://scam-bonus.xyz/claim',
  ]);
});

test('mapScrollShieldToVerdict maps safe authentic video to safe verdict', () => {
  const verdict = mapScrollShieldToVerdict(
    {
      stage1: {
        label: 'Real',
        fakeConfidence: 0.12,
        probabilities: {
          Real: 0.88,
          AI_Generated_Video: 0.07,
          Face_Deepfake: 0.05,
          NonVideo_UI_Scroll: 0,
        },
      },
      stage2Triggered: false,
      severity: 'SAFE_AUTHENTIC',
      latencyMs: 14,
    },
    { kind: 'video' }
  );
  assert.equal(verdict.flagged, false);
  assert.equal(verdict.verdict, 'safe');
  assert.equal(verdict.confidence, 88);
  assert.equal(verdict.findings.length, 0);
});

test('mapScrollShieldToVerdict maps NonVideo_UI_Scroll screens to safe verdict', () => {
  const verdict = mapScrollShieldToVerdict(
    {
      stage1: {
        label: 'NonVideo_UI_Scroll',
        fakeConfidence: 0.0,
        probabilities: {
          Real: 0.01,
          AI_Generated_Video: 0.0,
          Face_Deepfake: 0.0,
          NonVideo_UI_Scroll: 0.99,
        },
      },
      stage2Triggered: false,
      severity: 'SAFE_AUTHENTIC',
      latencyMs: 14,
    },
    { kind: 'live' }
  );
  assert.equal(verdict.flagged, false);
  assert.equal(verdict.verdict, 'safe');
});

test('mapScrollShieldToVerdict combines Face_Deepfake + Scam_Financial_Fraud findings', () => {
  const verdict = mapScrollShieldToVerdict(
    {
      stage1: {
        label: 'Face_Deepfake',
        fakeConfidence: 0.95,
        probabilities: {
          Real: 0.05,
          AI_Generated_Video: 0.02,
          Face_Deepfake: 0.93,
          NonVideo_UI_Scroll: 0,
        },
      },
      stage2Triggered: true,
      stage2: {
        harmLabel: 'Scam_Financial_Fraud',
        isHarmful: true,
        harmConfidence: 0.99,
        extractedSignalsPreview: 'Double your crypto in 10 minutes',
        probabilities: {
          Harmless: 0.01,
          Scam_Financial_Fraud: 0.97,
          Phishing_Malicious_Link: 0.01,
          Social_Engineering_Manipulation: 0.01,
        },
      },
      severity: 'CRITICAL_DEEPFAKE_SCAM',
      latencyMs: 22,
    },
    { kind: 'video' }
  );
  assert.equal(verdict.flagged, true);
  assert.equal(verdict.verdict, 'deepfake');
  assert.equal(verdict.findings.length, 2);
  assert.equal(verdict.findings[0].category, 'deepfake');
  assert.equal(verdict.findings[1].category, 'harmful');
  assert.match(verdict.summary, /Critical alert/i);
});

test('mapScrollShieldToVerdict flags text phishing link via Stage 2', () => {
  const verdict = mapScrollShieldToVerdict(
    {
      stage1: {
        label: 'Real',
        fakeConfidence: 0,
        probabilities: {
          Real: 1,
          AI_Generated_Video: 0,
          Face_Deepfake: 0,
          NonVideo_UI_Scroll: 0,
        },
      },
      stage2Triggered: true,
      stage2: {
        harmLabel: 'Phishing_Malicious_Link',
        isHarmful: true,
        harmConfidence: 0.98,
        extractedSignalsPreview: 'paypa1-verify.top/login',
        probabilities: {
          Harmless: 0.02,
          Scam_Financial_Fraud: 0.01,
          Phishing_Malicious_Link: 0.96,
          Social_Engineering_Manipulation: 0.01,
        },
      },
      severity: 'CRITICAL_DEEPFAKE_SCAM',
      latencyMs: 4,
    },
    { kind: 'text' }
  );
  assert.equal(verdict.flagged, true);
  assert.equal(verdict.verdict, 'harmful');
  assert.equal(verdict.findings[0].label, 'Phishing / Malicious Link');
});
