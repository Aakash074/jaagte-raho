import test from 'node:test';
import assert from 'node:assert/strict';
import { timings, intervalFor, nextCheckinAt, isNight, kmTravelled } from '../public/lib/schedule.js';

test('real mode follows the spec in minutes', () => {
  const t = timings(false);
  assert.equal(t.steady, 15 * 60_000);
  assert.equal(t.amber, 5 * 60_000);
  assert.deepEqual(t.calibAt, [2 * 60_000, 7 * 60_000]);
  assert.equal(t.breakEvery, 120 * 60_000);
});

test('demo mode turns minutes into seconds but keeps the 8/16/46 s ladder and 1.5 s silence', () => {
  const d = timings(true), r = timings(false);
  assert.equal(d.steady, 15_000);
  assert.equal(d.chaiBreak, 20_000);
  for (const k of ['repeatAt', 'alarmAt', 'escalateAt', 'silenceMs']) assert.equal(d[k], r[k]);
  assert.equal(d.escalateAt, 46_000);
});

test('night window 1-5 am shortens the steady interval', () => {
  const t = timings(false);
  assert.ok(isNight(new Date(2026, 10, 30, 3, 0)));
  assert.ok(!isNight(new Date(2026, 10, 30, 5, 0)));
  assert.equal(intervalFor('steady', new Date(2026, 10, 30, 2, 0), t), 10 * 60_000);
  assert.equal(intervalFor('steady', new Date(2026, 10, 30, 22, 0), t), 15 * 60_000);
  assert.equal(intervalFor('red', new Date(2026, 10, 30, 22, 0), t), 5 * 60_000);
});

test('calibration questions at 2 and 7 minutes, then intervals from the last check-in', () => {
  const t = timings(false);
  const start = 1_000_000;
  assert.equal(nextCheckinAt({ startedAt: start, calibDone: 0, lastEnd: start, level: 'steady' }, t), start + 120_000);
  assert.equal(nextCheckinAt({ startedAt: start, calibDone: 1, lastEnd: start + 130_000, level: 'steady' }, t), start + 420_000);
  const noon = new Date(2026, 10, 30, 12).getTime();
  assert.equal(nextCheckinAt({ startedAt: start, calibDone: 2, lastEnd: noon, level: 'amber', now: noon }, t), noon + 300_000);
});

test('km estimate from trip time at 45 km/h', () => {
  assert.equal(kmTravelled(60 * 60_000, timings(false)), 45);
  assert.equal(kmTravelled(60_000, timings(true)), 45); // demo: 60 s = 60 "minutes"
});

test('demo: the first scored check-in comes 2 units after the baseline; later ones every 15', () => {
  const t = timings(true);
  const noon = new Date(2026, 10, 30, 12).getTime();
  assert.equal(nextCheckinAt({ startedAt: 0, calibDone: 2, lastEnd: noon, level: 'steady', now: noon, scoredDone: 0 }, t), noon + 2000);
  assert.equal(nextCheckinAt({ startedAt: 0, calibDone: 2, lastEnd: noon, level: 'steady', now: noon, scoredDone: 1 }, t), noon + 15000);
  assert.equal(timings(false).firstSteady, timings(false).steady);
});
