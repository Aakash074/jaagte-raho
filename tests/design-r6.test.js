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
  assert.match(data.ui.en.stepDown, /One quick reply brings this down a step/);
  for (const l of ['hi', 'pa', 'ta', 'kn']) assert.ok(data.ui[l].stepDown.length > 5, l); // "the next good answer eases it" (n is always 1)
});

test('level word: baseline set until the first scored check-in, never "no change noticed" before it', () => {
  assert.equal(levelWordKey('steady', { scoredDone: 0 }), 'baselineSet');
  assert.equal(levelWordKey('steady', { scoredDone: 1 }), 'steady');
  assert.equal(levelWordKey('red', { redTwice: true }), 'redTwice');
  assert.equal(levelWordKey(initialState().level, {}), 'baselineSet');
});

test('new strings exist in all four languages', () => {
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) {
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
  assert.match(app, /S\.heldStop \? currentStop\(\) : nextStop\(r, km\)/); // the sign holds the exact spoken stop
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

test('r7 P1-2: the sign holds the exact stop that was spoken (check-in and alarm)', () => {
  const inner = app.slice(app.indexOf('async function runCheckinInner'), app.indexOf('async function runCheckinInner') + 900);
  assert.ok(inner.indexOf('S.heldStop = stop;') > 0 && inner.indexOf('S.heldStop = stop;') < inner.indexOf('pickQuestion'), 'held before anything is spoken');
  const alarm = app.slice(app.indexOf('async function raiseAlarm'), app.indexOf('async function alarmTick'));
  assert.match(alarm, /const stop = S\.heldStop \? currentStop\(\) : nextStop/); // the alarm speaks the same stop the sign shows
  assert.match(alarm, /fillAlarmSign\(stop\)/);
  assert.match(app, /if \(!S\.trip\?\.alarm\) S\.heldStop = null;/);
  // the spoken km and the sign km are the same number for the same held stop
  const r = { stops: [{ km: 40, name: { en: 'Truck parking' } }, { km: 80, name: { en: 'Guru Kripa Dhaba' } }] };
  const held = nextStop(r, 33.6);
  assert.equal(held.name.en, 'Truck parking');
  assert.equal(`${held.distanceKm} km`, '6 km');
});

test('r7 P1-3: alarm listening runs to the next nag or SMS, never 2.5 s slices', () => {
  const tick = app.slice(app.indexOf('async function alarmTick'), app.indexOf('async function cancelAlarm'));
  assert.doesNotMatch(tick, /maxWaitMs: 2500, silenceMs/);
  assert.match(tick, /Math\.min\(a\.nagAt, a\.escalated \? Infinity : a\.escalateAt, a\.cabSaid \|\| a\.cabAt == null \? Infinity : a\.cabAt\)/);
  const voice = read('../public/voice.js');
  assert.match(voice, /loudAt && now - loudAt < 500 && now - startedAt < maxWaitMs \+ 1500/); // a reply starting at the edge is kept
});
