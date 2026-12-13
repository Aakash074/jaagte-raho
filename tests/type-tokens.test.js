// One type system: every font size in the app's CSS (and the CSS that ears.js, pwa.js, voice.js,
// noise-meter.js and mentor.html inject) goes through the --fs-* tokens defined once in theme.css.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUB = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const read = (f) => readFileSync(join(PUB, f), 'utf8');
const FILES = [...readdirSync(PUB).filter((f) => f.endsWith('.css')), 'ears.js', 'pwa.js', 'install.js', 'voice.js', 'noise-meter.js', 'mentor.html', 'eval.html', 'index.html'];
const TOKENS = ['xs', 'sm', 'body', 'lg', 'xl', 'hero'];
const BLOCK = /TYPE TOKENS[\s\S]*?end type tokens/;

// allowed: var(--fs-*) (alone or in calc with unitless factors), inherit, percentages, 0
export function badSize(value) {
  const v = value.replace(/!important/, '').trim();
  if (/^(inherit|initial|unset|0)$/.test(v) || /^\d+(\.\d+)?%$/.test(v)) return false;
  if (/\d(px|rem|em)\b/.test(v) || /clamp\(/.test(v)) return true;
  return !/var\(--fs-(xs|sm|body|lg|xl|hero)\)/.test(v);
}

test('theme.css defines the six fluid size tokens, three weights and the line-heights once', () => {
  const block = read('theme.css').match(BLOCK)?.[0] || '';
  for (const t of TOKENS) assert.match(block, new RegExp(`--fs-${t}: clamp\\(`), `--fs-${t}`);
  for (const w of ['regular', 'medium', 'bold']) assert.match(block, new RegExp(`--fw-${w}:`));
  assert.match(block, /--lh-indic: 1\.4/);
});

test('no raw px/rem/em font-size outside the token block', () => {
  const bad = [];
  for (const f of FILES) {
    const src = read(f).replace(BLOCK, '');
    for (const m of src.matchAll(/font-size\s*:\s*([^;}"'\n]+)/g)) if (badSize(m[1])) bad.push(`${f}: font-size:${m[1]}`);
    for (const m of src.matchAll(/(?<![-\w])font\s*:\s*([^;}"'\n]+)/g)) if (/\d(px|rem|em)\b/.test(m[1].split('/')[0])) bad.push(`${f}: font:${m[1]}`);
  }
  assert.deepEqual(bad, []);
});

test('the lint itself catches raw sizes', () => {
  assert.equal(badSize('14px'), true);
  assert.equal(badSize('1.2rem'), true);
  assert.equal(badSize('clamp(14px, 2vw, 18px)'), true);
  assert.equal(badSize('var(--t-label)'), true);
  assert.equal(badSize('var(--fs-sm) !important'), false);
  assert.equal(badSize('calc(var(--fs-hero) * 1.5)'), false);
  assert.equal(badSize('92%'), false);
  assert.equal(badSize('inherit'), false);
});
