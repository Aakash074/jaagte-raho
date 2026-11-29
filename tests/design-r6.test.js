// Design r6: meter colour rules, level words, and the copy/CSS contracts behind them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dialTone, stepsDown, levelWordKey, applyBand, initialState } from '../public/lib/levels.js';
import { nextStop } from '../public/lib/intent.js';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const app = read('../public/app.js');
const css = read('../public/styles.css');
const data = JSON.parse(read('../public/lines.json'));

test('P1: at level red the meter is red whatever the band; amber and steady keep the band', () => {
  assert.equal(dialTone('red', 60), 'red');
  assert.equal(dialTone('red', 100), 'red');
  assert.equal(dialTone('amber', 100), 'steady');
  assert.equal(dialTone('amber', 50), 'amber');
  assert.equal(dialTone('steady', 30), 'red');
  assert.equal(dialTone('steady', null), null);
  assert.match(css, /\.dial\[data-level="red"\] \.odo \{ color: var\(--lvl-alarm-text\); \}/);
});

test('P1: "1 good answer to step down" is true to the level machine', () => {
  const red = { level: 'red', midStreak: 0 };
  assert.equal(stepsDown('red'), 1);
  assert.equal(applyBand(red, 'steady').level, 'amber'); // one steady-band answer steps red down
  assert.match(data.ui.en.stepDown, /\{n\} good answer/);
  for (const l of ['hi', 'pa', 'ta']) assert.ok(data.ui[l].stepDown.length > 5, l); // "the next good answer eases it" (n is always 1)
});

test('level word: baseline set until the first scored check-in, never "no change noticed" before it', () => {
  assert.equal(levelWordKey('steady', { scoredDone: 0 }), 'baselineSet');
  assert.equal(levelWordKey('steady', { scoredDone: 1 }), 'steady');
  assert.equal(levelWordKey('red', { redTwice: true }), 'redTwice');
  assert.equal(levelWordKey(initialState().level, {}), 'baselineSet');
});

test('new strings exist in all four languages', () => {
  for (const l of ['en', 'hi', 'pa', 'ta']) {
    for (const k of ['stepDown', 'baselineSet', 'baseProgress', 'now', 'breakCaption']) assert.ok(data.ui[l][k], `${l}.${k}`);
    assert.equal(data.ui[l].logCols.length, 8, l);
  }
  assert.match(data.ui.en.baseProgress, /\{n\} of 2/);
});

test('P1: desktop caption gets 36ch and 3 lines', () => {
  assert.match(css, /@media \(min-width: 1100px\) \{ \.caption \{ max-width: 36ch; -webkit-line-clamp: 3; \} \}/);
  assert.match(css, /\.caption, \.screen-live \.caption \{ -webkit-line-clamp: unset;/); // and nothing is ever clamped
});

test('sign km uses the same rounding as the spoken km, frozen during a check-in', () => {
  assert.match(app, /const txt = `\$\{stop\.distanceKm\} km`;/);
  assert.match(app, /S\.inCheckin \|\| S\.trip\?\.alarm/);
  assert.doesNotMatch(app, /\* 2\) \/ 2/);
  const r = { stops: [{ km: 40 }] };
  assert.equal(nextStop(r, 21.6).distanceKm, 18); // what both the sign and the voice say
});

test('micLoop runs only while the alarm is visible', () => {
  assert.match(app, /if \(\$\('alarm'\)\.hidden\) \{ S\.micRaf = 0; return; \}/);
  assert.equal((app.match(/requestAnimationFrame\(micLoop\)/g) || []).length, 2); // the loop itself + showAlarm
});

test('contrast: text-3 on surface-2 meets AA (night)', () => {
  const lum = (h) => { const c = [0, 2, 4].map((i) => parseInt(h.slice(1 + i, 3 + i), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const t3 = /--text-3: (#[0-9A-F]{6});/i.exec(css)[1], s2 = /--surface-2: (#[0-9A-F]{6});/i.exec(css)[1];
  const [a, b] = [lum(t3), lum(s2)].sort((x, y) => y - x);
  assert.ok((a + 0.05) / (b + 0.05) >= 4.5);
});
