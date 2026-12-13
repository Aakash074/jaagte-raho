import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  median, hourBand, nightMinutes, streak, summarizeTrip, parseTrips, loadTrips, saveTrip, aggregate, riskiest,
  sampleWeek, validSummary, STORE_KEY, MAX_TRIPS, F_CAL,
} from '../public/lib/tripstats.js';
import { orientRoute } from '../public/lib/intent.js';

const stops = JSON.parse(readFileSync(new URL('../public/stops.json', import.meta.url)));
const lines = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const routes = Object.fromEntries(stops.routes.map((r) => [r.id, r]));
const ANCHOR = new Date(2026, 11, 13).getTime();

function memStore(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
}

// a small real-shaped trip: 2 calibration answers, 3 scored, one alarm cancelled by voice
function fakeTrip(startedAt = new Date(2026, 11, 12, 1, 0).getTime()) {
  const at = (min) => new Date(startedAt + min * 60_000).toISOString();
  const e = (n, min, kind, latencyMs, score, levelAfter, extra = {}) => ({ n, kind, at: at(min), latencyMs, score, levelAfter, reasked: false, missed: false, transcript: 'secret words', ...extra });
  return {
    id: 'tx1', startedAt, baseline: { latencyMs: 1000 },
    log: [e(1, 2, 'calibration', 900, 100, 'steady'), e(2, 7, 'calibration', 1100, 100, 'steady'),
      e(3, 22, 'check-in', 1200, 100, 'steady'), e(4, 32, 'check-in', 2600, 60, 'amber', { reasked: true }),
      e(5, 37, 'check-in', null, 0, 'red', { missed: true, reasked: true })],
    events: [{ at: at(0), type: 'trip-start', demo: false, route: 'Nagpur → Hyderabad (NH44)' }, { at: at(37.3), type: 'alarm', reason: 'no-answer' },
      { at: at(37.5), type: 'alarm-cancelled', afterMs: 9000, heard: 'main theek hoon' }, { at: at(37.6), type: 'sms', state: 'demo-off' }],
  };
}
const profile = { routeEn: 'Nagpur → Hyderabad (NH44)', routeId: 'nh44-ngp-hyd', contact: '9876543210', name: 'Ramesh' };

test('median: odd, even, empty, ignores non-numbers', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), null);
  assert.equal(median(null), null);
  assert.equal(median([5, null, NaN, 'x', 7]), 6);
});

test('hour bands are 2 hours wide and wrap at midnight', () => {
  assert.deepEqual(hourBand(3), { from: 2, to: 4 });
  assert.deepEqual(hourBand(2), { from: 2, to: 4 });
  assert.deepEqual(hourBand(23), { from: 22, to: 24 });
  assert.deepEqual(hourBand(0), { from: 0, to: 2 });
  assert.deepEqual(hourBand(-1), { from: 22, to: 24 });
});

test('night minutes count only 22:00-06:00', () => {
  const d = (h, m = 0) => new Date(2026, 11, 12, h, m).getTime();
  assert.equal(nightMinutes(d(20), d(22)), 0);
  assert.equal(nightMinutes(d(21), d(23)), 60);
  assert.equal(nightMinutes(d(5), d(7)), 60);
  assert.equal(nightMinutes(d(7), d(5)), 0);
});

test('streak counts newest trips without an alarm', () => {
  const t = (start, alarms) => ({ start, alarms });
  assert.equal(streak([]), 0);
  assert.equal(streak([t(1, 1), t(2, 0), t(3, 0), t(4, 0)]), 3);
  assert.equal(streak([t(4, 2), t(1, 0)]), 0);
  assert.equal(streak([t(3, 0), t(1, 0), t(2, 0)]), 3);
});

test('summary is compact: no transcript, no phone number, alarm and cancel counted', () => {
  const s = summarizeTrip(fakeTrip(), profile, { endedAt: fakeTrip().startedAt + 60 * 60_000 });
  assert.ok(validSummary(s));
  const json = JSON.stringify(s);
  assert.ok(!json.includes('secret words') && !json.includes('9876543210') && !json.includes('Ramesh'));
  assert.equal(s.mins, 60);
  assert.equal(s.alarms, 1);
  assert.equal(s.cancelVoice, 1);
  assert.equal(s.cancelButton, 0);
  assert.equal(s.sms.preview, 1);
  assert.equal(s.base, 1000);
  assert.equal(s.pts.length, 5);
  assert.ok(s.pts[0][4] & F_CAL);
  assert.ok(s.pts[4][5] > 20, 'km along the route from trip time');
});

test('empty: no trips gives zeros and nulls, never NaN', () => {
  const a = aggregate([]);
  assert.equal(a.trips, 0);
  assert.equal(a.answeredPct, null);
  assert.equal(a.medianMs, null);
  assert.equal(a.riskyBand, null);
  assert.equal(a.streak, 0);
  assert.ok(!JSON.stringify(a).includes('NaN'));
});

test('one trip: answered %, median vs baseline, per-trip rates, riskiest band', () => {
  const s = summarizeTrip(fakeTrip(), profile, { endedAt: fakeTrip().startedAt + 60 * 60_000 });
  const a = aggregate([s], { routes, orient: orientRoute });
  assert.equal(a.trips, 1);
  assert.equal(a.checkins, 5);
  assert.equal(a.answeredPct, 80);
  assert.equal(a.medianMs, 1900); // scored answers only: 1200, 2600
  assert.equal(a.baselineMs, 1000);
  assert.equal(a.slowerPct, 90);
  assert.equal(a.reasksPerTrip, 2);
  assert.equal(a.alarmsPerTrip, 1);
  assert.equal(a.streak, 0);
  assert.equal(a.riskyBand.from, 0);
  assert.equal(a.hours, 1);
});

test('riskiest band prefers bands with 2+ check-ins', () => {
  const b = riskiest([{ from: 2, n: 1, meanScore: 10, missed: 0 }, { from: 4, n: 5, meanScore: 60, missed: 0 }, { from: 0, n: 3, meanScore: 90, missed: 0 }]);
  assert.equal(b.from, 4);
  assert.equal(riskiest([]), null);
});

test('corrupt storage: bad JSON, wrong shape, throwing storage all give an empty list', () => {
  assert.deepEqual(loadTrips(memStore({ [STORE_KEY]: '{not json' })), []);
  assert.deepEqual(loadTrips(memStore({ [STORE_KEY]: '{"a":1}' })), []);
  assert.deepEqual(loadTrips(memStore({ [STORE_KEY]: '[1, null, {"v":1}]' })), []);
  assert.deepEqual(loadTrips({ getItem() { throw new Error('denied'); } }), []);
  assert.deepEqual(loadTrips(null), []);
  assert.deepEqual(parseTrips(undefined), []);
  // one good entry among junk survives
  const s = summarizeTrip(fakeTrip(), profile, { endedAt: fakeTrip().startedAt + 60_000 });
  assert.equal(parseTrips(JSON.stringify([s, { v: 1, id: 3 }])).length, 1);
});

test('saveTrip: replaces same id, caps the list, survives a throwing setItem', () => {
  const st = memStore();
  const s = summarizeTrip(fakeTrip(), profile, { endedAt: fakeTrip().startedAt + 60_000 });
  saveTrip(st, s); saveTrip(st, s);
  assert.equal(loadTrips(st).length, 1);
  for (let i = 0; i < MAX_TRIPS + 5; i++) saveTrip(st, { ...s, id: `t${i}`, start: s.start + i, end: s.end + i });
  assert.equal(loadTrips(st).length, MAX_TRIPS);
  const out = saveTrip({ getItem: () => null, setItem() { throw new Error('full'); } }, s);
  assert.equal(out.length, 1);
  assert.equal(saveTrip(st, { junk: true }).length, MAX_TRIPS);
});

test('sample week: deterministic, flagged sample, 7 night trips with a no-alarm streak', () => {
  const a = sampleWeek(ANCHOR), b = sampleWeek(ANCHOR);
  assert.deepEqual(a, b);
  assert.equal(a.length, 7);
  assert.ok(a.every((t) => t.sample === true && validSummary(t)));
  const agg = aggregate(a, { routes, orient: orientRoute });
  assert.ok(agg.alarms > 0);
  assert.ok(agg.streak >= 2);
  assert.ok(agg.nightHours > 30);
  assert.deepEqual([agg.riskyBand.from, agg.riskyBand.to], [2, 4]);
  assert.ok(agg.slowStretch && agg.slowStretch.ratio > 1.15);
  assert.ok(agg.slowerPct > 0);
});

test('My trips copy exists in en/hi/pa/ta with the same keys and no banned words', () => {
  const T = lines.trips;
  for (const l of ['hi', 'pa', 'ta', 'kn']) assert.deepEqual(Object.keys(T[l]).sort(), Object.keys(T.en).sort(), l);
  const all = JSON.stringify(T).toLowerCase();
  const banned = ['c2FmZQ==', 'ZHJvd3M=', 'ZmF0aWd1ZQ==', 'YWxjb2hvbA==', 'ZGl6eg==', 'c2FhdGhp', 'aHVtc2FmYXI=', 'Y28tZHJpdmVy'].map((x) => Buffer.from(x, 'base64').toString());
  for (const w of banned) assert.ok(!all.includes(w), w);
  assert.match(T.en.fleetTitle, /Fleet view \(what a fleet owner sees\)/);
  assert.match(T.en.sampleToggle, /^Demo week/); // the word "sample" is gone everywhere (user request)
});
