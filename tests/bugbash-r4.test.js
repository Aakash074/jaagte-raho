// Bug bash round 4 regressions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { alarmDecision, matchRoute, parseRoute, orientRoute, nextStop } from '../public/lib/intent.js';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const S = JSON.parse(readFileSync(new URL('../public/stops.json', import.meta.url)));
const APP = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

test('P1-1: a bare grunt or filler never cancels the alarm', () => {
  for (const t of ['hmm', 'umm', 'uh', 'arre', 'sorry', 'bhai', 'yaar', 'ji', 'sir']) assert.notEqual(alarmDecision(t, D.commands), 'cancel', t);
});

test('P1-2: "no help" / "no pain" never send the SMS', () => {
  for (const t of ['no help needed', "I'm fine, no help", "no, I don't need help", 'nahi help ki zaroorat nahi', 'no pain', 'koi dard nahi', "no chest pain, I'm fine"]) {
    assert.notEqual(alarmDecision(t, D.commands), 'help', t);
  }
  assert.equal(alarmDecision('chest pain', D.commands), 'help');
});

test('P1-3: End trip then Start reads the saved trip at tap time (no cached "Continue trip")', () => {
  assert.ok(!/begin\(resume\)/.test(APP), 'start button must not capture a stale resume');
  assert.match(APP, /\$\('startBtn'\)\.onclick = \(\) => begin\(S\.resume\)/);
  assert.match(APP, /S\.resume = resumable \? saved : null;/);
});

test('P1-4: a reverse route keeps the spoken order, stops and km', () => {
  const r = matchRoute(parseRoute('Hyderabad to Nagpur'), S.routes);
  assert.ok(r.reversed);
  assert.match(r.label.en, /^Hyderabad → Nagpur/);
  const kms = r.stops.map((s) => s.km);
  assert.deepEqual(kms, [...kms].sort((a, b) => a - b));
  const fwd = S.routes[0];
  assert.equal(r.stops[0].name.en, fwd.stops[fwd.stops.length - 1].name.en);
  assert.equal(r.stops[0].km, fwd.km - fwd.stops[fwd.stops.length - 1].km);
  assert.equal(nextStop(r, 0).km, r.stops[0].km);
  const f = matchRoute(parseRoute('Nagpur to Hyderabad'), S.routes);
  assert.ok(!f.reversed);
  assert.equal(orientRoute(fwd, false), fwd);
});

test('P1-5: confirms have a deadline and the SMS timer runs on the wall clock', () => {
  assert.match(APP, /CONFIRM_DEADLINE_MS = 20_000/);
  assert.match(APP, /if \(smsDue\(a, now\)\) \{ a\.escalated = true/); // wall clock, after the cab call-out (lib/ladder.js smsDue)
});
