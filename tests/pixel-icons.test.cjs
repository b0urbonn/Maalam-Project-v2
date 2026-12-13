const { readdirSync, readFileSync, statSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');

function loadTs(path, dependencies = {}) {
  const code = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const output = { exports: {} };
  new Function('module', 'exports', 'require', code)(
    output,
    output.exports,
    (name) => dependencies[name] ?? {}
  );
  return output.exports;
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

function loadPixelIcon() {
  const data = loadTs('src/components/pixelIconsData.ts');
  const react = {
    createElement: (type, props, ...children) => ({
      type,
      props: props ?? {},
      children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false),
    }),
    memo: (fn) => fn,
    useId: () => ':r1:',
  };
  const svgMock = {
    default: 'Svg',
    Circle: 'Circle',
    Defs: 'Defs',
    Mask: 'Mask',
    Path: 'Path',
    Rect: 'Rect',
  };
  const { PixelIcon } = loadTs('src/components/PixelIcon.tsx', {
    react,
    'react-native-svg': svgMock,
    './pixelIconsData': data,
  });
  return { PixelIcon, PIXEL_ICONS: data.PIXEL_ICONS };
}

function collectNodes(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  out.push(node);
  for (const child of node.children ?? []) collectNodes(child, out);
  return out;
}

test('no Ionicons or @expo/vector-icons imports remain in src/', () => {
  const files = walk('src');
  const offenders = files.filter((file) => {
    const content = readFileSync(file, 'utf8');
    return /@expo\/vector-icons|\bIonicons\b/.test(content);
  });
  assert.deepEqual(offenders, []);
});

test('all PIXEL_ICONS definitions have valid non-empty tonal layers', () => {
  const { PIXEL_ICONS } = loadPixelIcon();
  const names = Object.keys(PIXEL_ICONS);
  assert.ok(names.length >= 70, `expected at least 70 icons, got ${names.length}`);

  for (const name of names) {
    const def = PIXEL_ICONS[name];
    assert.ok(Array.isArray(def.layers) && def.layers.length > 0, `${name} must have layers`);
    for (const layer of def.layers) {
      assert.ok(['f', 's', 'c'].includes(layer.k), `${name} has invalid layer kind`);
      if (layer.k === 'f' || layer.k === 's') {
        assert.ok(typeof layer.d === 'string' && layer.d.trim().startsWith('M'), `${name} path must start with M`);
      }
    }
  }
});

test('rich colors draw white tonal highlights while light/white colors punch SVG luminance masks', () => {
  const { PixelIcon } = loadPixelIcon();

  // Light-mode tint (#0066CC) keeps Pixelicons tonal white highlight cutout on top
  const lightShield = collectNodes(PixelIcon({ name: 'shield', size: 24, color: '#0066CC' }));
  assert.equal(lightShield.some((n) => n.type === 'Mask'), false);
  assert.ok(lightShield.some((n) => n.type === 'Path' && n.props.stroke === '#FFFFFF'));

  // White on colored button (#FFFFFF) punches cutout via Mask so the checkmark stays visible
  const whiteShield = collectNodes(PixelIcon({ name: 'shield', size: 25, color: '#FFFFFF' }));
  assert.ok(whiteShield.some((n) => n.type === 'Mask'));
  assert.equal(whiteShield.some((n) => n.type === 'Path' && n.props.stroke === '#FFFFFF'), false);

  // Dark-mode text (#F2F2F5) and light tint (#70B7FF) also punch cutouts cleanly
  const darkFile = collectNodes(PixelIcon({ name: 'file-text', size: 22, color: '#70B7FF' }));
  const mask = darkFile.find((n) => n.type === 'Mask');
  assert.ok(mask, 'file-text in dark mode should have a merged Mask');
  // 1 white Rect + 1 dog-ear fold + 2 text lines = 4 mask children
  assert.equal(mask.children.length, 4);
  assert.equal(mask.props.id.includes(':'), false, 'mask id must sanitize colons');
});

test('all Android overlay vector drawables are valid 24x24 tintable tonal XML', () => {
  const dir = 'modules/app-monitor/android/src/main/res/drawable';
  const files = readdirSync(dir).filter((f) => f.endsWith('.xml')).sort();
  assert.equal(files.length, 10);

  for (const file of files) {
    const xml = readFileSync(join(dir, file), 'utf8');
    assert.ok(xml.includes('Pixelicons tonal:'), `${file} missing Pixelicons header`);
    assert.ok(xml.includes('android:viewportWidth="24"'), `${file} viewportWidth must be 24`);
    assert.ok(xml.includes('android:viewportHeight="24"'), `${file} viewportHeight must be 24`);
    assert.ok(xml.includes('#FFFFFF'), `${file} must use #FFFFFF for Android setTint()`);
    // Guard against bare decimals like ".5" inside pathData which break older Android parsers
    const pathDatas = [...xml.matchAll(/android:pathData="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(pathDatas.length > 0, `${file} must have pathData`);
    for (const d of pathDatas) {
      assert.equal(/(^|[^0-9])\.\d/.test(d), false, `${file} has bare decimal in pathData: ${d}`);
    }
  }
});
