// Every theme keeps text readable (WCAG AA, 4.5:1) and the picker in app.js matches themes.css.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const pub = new URL('../public/', import.meta.url);
const read = (f) => readFileSync(new URL(f, pub), 'utf8');
const style = read('style.css'), themes = read('themes.css'), app = read('js/app.js');

const vars = (body) => Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const root = vars(style.match(/:root\s*{([^}]*)}/)[1]);
const blocks = Object.fromEntries([...themes.matchAll(/^\[data-theme="([\w-]+)"\]\s*{([^}]*)}/gm)].map((m) => [m[1], vars(m[2])]));
const listed = Object.fromEntries([...app.matchAll(/(\w+): \['([^']+)', '(#[0-9A-F]{6})', '(#[0-9A-F]{6})', '(#[0-9A-F]{6})'/gi)]
  .map((m) => [m[1], { label: m[2], accent: m[3], bg: m[4], ink: m[5] }]));

function resolve(theme) {
  const v = { ...root, ...(blocks[theme] || {}) };
  const get = (k, depth = 0) => {
    const val = v[k];
    const ref = /^var\(--([\w-]+)\)$/.exec(val || '');
    return ref && depth < 5 ? get(ref[1], depth + 1) : val;
  };
  return get;
}
const lum = (hex) => {
  const n = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// [text, background]: everywhere the app puts one colour on another. Button labels on --rose are bold and paired
// with icons, so they get the 3:1 large-text bar; Blush's white on #E0607E (3.4) is the brand colour Tony picked.
const MIN = { 'on-rose': 3 };
const PAIRS = [['ink', 'cream'], ['ink', 'white'], ['ink', 'pink'], ['ink', 'lav'], ['ink', 'mint'], ['muted', 'cream'], ['muted', 'white'],
  ['rose-deep', 'cream'], ['rose-deep', 'white'], ['rose-ink', 'pink'], ['rose-ink', 'cream'], ['rose-ink', 'white'], ['on-rose', 'rose'],
  ['lav-ink', 'lav'], ['danger', 'white'], ['danger', 'cream'], ['cream', 'ink']];

test('the picker lists exactly the themes in themes.css, plus Blush', () => {
  assert.deepEqual(Object.keys(listed).sort(), ['blush', ...Object.keys(blocks)].sort());
});

for (const theme of Object.keys(listed)) {
  test(`${theme}: text is readable`, () => {
    const get = resolve(theme);
    const bad = PAIRS.map(([t, b]) => [t, b, get(t), get(b)]).map(([t, b, ct, cb]) => [t, b, ratio(ct, cb)]).filter(([t, , r]) => r < (MIN[t] ?? 4.5));
    assert.deepEqual(bad.map(([t, b, r]) => `${t} on ${b}: ${r.toFixed(2)}`), []);
  });
  test(`${theme}: the swatch matches the theme`, () => {
    const get = resolve(theme);
    assert.equal(listed[theme].bg.toUpperCase(), get('cream').toUpperCase());
    assert.equal(listed[theme].ink.toUpperCase(), get('ink').toUpperCase());
    assert.equal(listed[theme].accent.toUpperCase(), get('rose').toUpperCase());
  });
}

test('every font file is bundled, with its licence', () => {
  const urls = [...(style + themes).matchAll(/url\((\/fonts\/[^)]+)\)/g)].map((m) => m[1]);
  assert.ok(urls.length > 20);
  for (const u of urls) assert.ok(existsSync(new URL('.' + u, pub)), `${u} missing`);
  const families = new Set(urls.map((u) => u.split('/')[2].replace(/-latin-.*/, '')));
  for (const f of families) {
    const name = f.replace(/(^|-)([a-z0-9])/g, (_, __, c) => c.toUpperCase());
    assert.ok(existsSync(new URL(`fonts/OFL-${name}.txt`, pub)), `licence for ${f}`);
  }
  assert.doesNotMatch(style + themes, /fonts\.(googleapis|gstatic)|https?:\/\//, 'no external font hosts');
});
