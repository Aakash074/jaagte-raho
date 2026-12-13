// Finale design spec: display-only checks for the component system.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const after = (marker) => css.slice(css.indexOf(marker));

test('one button system: ghost buttons have no underline, secondary uses --r-sm and the strong hairline', () => {
  const b = after('one button and radius system');
  assert.match(b, /\.secondary \{ min-height: 48px;[^}]*border-radius: var\(--r-sm\); border: 1px solid var\(--hairline-strong\)/);
  assert.match(b, /\.link-btn, \.demo-link \{[^}]*text-decoration: none;/);
  assert.doesNotMatch(html, />Export JSON</); // no developer text on the driver surface
  assert.match(html, /id="exportBtn" class="link-btn"[^>]*>Download trip data</);
});

test('banner component: tinted, ruled, one at a time', () => {
  const b = after('banner component (design spec');
  assert.match(b, /\.banners \.banner:not\(:last-child\) \{ display: none; \}/);
  for (const tone of ['warn', 'bad']) assert.match(b, new RegExp(`\\.banner\\.${tone} \\{ background: var\\(--tint-`));
  assert.match(b, /width: 3px; background: var\(--rule\)/);
});

test('one tag style for sample, demo and preview labels, never under 13 px', () => {
  for (const id of ['demoBadge', 'ccTag']) // the sample labels themselves were deleted (user request)
    assert.match(html, new RegExp(`id="${id}" class="[^"]*\\btag\\b`), id);
  const b = after('one tag for every');
  assert.match(b, /font-size: var\(--fs-sm\);/); // 13-15 px token, never under 13
  assert.match(b, /border-radius: var\(--r-xs\)/);
  assert.match(b, /\.tag\.tag-amber \{ border-color: var\(--lvl-warn\); color: var\(--lvl-warn\); \}/);
});

test('dial number uses proportional figures: each odometer column takes its own digit width', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /col\.style\.width = `\$\{ODO_W\[ch\]\}em`/);
  assert.match(after('proportional figures (design spec fix 6)'), /\.odo \{ font-variant-numeric: proportional-nums;/);
});

test('the Why panel and the contact card never shrink to nothing in a flex column', () => {
  assert.match(css, /\.why, \.contact-card, \.heard-chip, \.typed-box \{ flex-shrink: 0; \}/);
});

test('trend card: no coloured bands or dashes, rules at 40 and 75 only, one end dot', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const live = app.slice(app.indexOf('function renderLive'), app.indexOf('function baseIndex'));
  assert.doesNotMatch(live, /stroke-dasharray|<rect /);
  assert.match(live, /\[40, 75\]\.map\(rule\)/);
  assert.match(after('trend card, flattened'), /\.spark \{ background: none;/);
});

test('brand mark uses the tokens; icons and the OG card are regenerated from it', () => {
  const svg = readFileSync(new URL('../public/icon.svg', import.meta.url), 'utf8');
  for (const hex of ['#0B0F14', '#A9A396', '#F0A53C']) assert.ok(svg.includes(hex), hex);
  for (const old of ['#0e1012', '#b8b4aa', '#ffb02e']) assert.ok(!svg.includes(old), old);
  const size = (p) => { const b = readFileSync(new URL(p, import.meta.url)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  assert.deepEqual(size('../public/og.png'), [1200, 630]);
  assert.deepEqual(size('../public/icons/icon-512.png'), [512, 512]);
  assert.deepEqual(size('../public/icons/icon-maskable-512.png'), [512, 512]);
  assert.deepEqual(size('../public/apple-touch-icon.png'), [180, 180]);
  const ico = readFileSync(new URL('../public/favicon.ico', import.meta.url));
  assert.equal(ico.readUInt16LE(4), 2); assert.deepEqual([ico[6], ico[22]], [32, 48]);
});
