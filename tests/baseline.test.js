// W2: persistent per-driver baseline (public/lib/baseline.js) and its safety floors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BASELINE_KEY, MAX_REPLIES, LEARNED_LATENCY_MAX_MS, bandOf, median, profileId, loadRecord, shouldRecord,
  recordReply, summarize, learnedBaseline, blendBaseline, forgetAll, sampleRecord, baselineNote, SAMPLE_TRIPS, SAMPLE_REPLIES,
} from '../public/lib/baseline.js';
import { scoreReply, computeBaseline, latencyPoints, ABS_SLOW_MS, FULL_LATENCY_MAX_MS } from '../public/lib/scoring.js';
import { applyBand, applyMiss, initialState } from '../public/lib/levels.js';
import { timings } from '../public/lib/schedule.js';
import { scoreOffline } from '../public/lib/offline.js';
import { createMemoryClient } from '../public/memory-client.js';

const src = (p) => readFileSync(new URL(`../public/${p}`, import.meta.url), 'utf8');

function fakeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    raw: m,
  };
}
const throwing = { getItem() { throw new Error('off'); }, setItem() { throw new Error('off'); }, removeItem() { throw new Error('off'); } };

// a clean steady voice reply
const reply = (latencyMs, extra = {}) => ({ latencyMs, words: 5, wps: 2, pauseRatio: 0.1, longestPauseMs: 300, loudness: 3, confidence: 0.9, short: false, onTopic: true, ...extra });
const at = (h, day = 0) => new Date(2026, 0, 10 + day, h, 15).getTime();

// fill a profile: n replies spread over `trips` trips, at hour h
function fill(st, id, n, { trips = 2, h = 23, lat = 1500, wps = 2, loud = 3 } = {}) {
  for (let i = 0; i < n; i++) {
    const trip = at(h, i % trips);
    recordReply(st, id, reply(typeof lat === 'function' ? lat(i) : lat, { wps, loudness: loud }), { t: trip + i * 1000, trip, calibrating: true });
  }
}

test('median: odd, even, nulls and junk ignored', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([null, 5, 'x', NaN, 1]), 3);
  assert.equal(median([]), null);
});

test('rolling update keeps only the last 60 replies, oldest dropped', () => {
  const st = fakeStorage();
  fill(st, 'local', 70, { lat: (i) => 1000 + i });
  const rec = loadRecord(st, 'local');
  assert.equal(rec.r.length, MAX_REPLIES);
  assert.equal(rec.r[0][2], 1010); // replies 0..9 rolled off
  assert.equal(rec.r.at(-1)[2], 1069);
  assert.equal(summarize(rec).overall.latencyMs, median(rec.r.map((r) => r[2])));
});

test('only numbers are stored: no transcript, no audio, no words', () => {
  const st = fakeStorage();
  recordReply(st, 'local', reply(1500, { transcript: 'ghar pe sab theek', audio: [1, 2, 3] }), { trip: at(23), t: at(23), calibrating: true });
  const raw = st.raw.get(BASELINE_KEY);
  assert.ok(!raw.includes('ghar'));
  const rows = JSON.parse(raw).profiles.local.r;
  assert.equal(rows.length, 1);
  assert.ok(rows[0].every((x) => x === null || typeof x === 'number'));
  assert.equal(rows[0].length, 5);
});

test('what teaches the baseline: voice replies, start answers or steady check-ins only', () => {
  assert.equal(shouldRecord(reply(1500), { calibrating: true }), true);
  assert.equal(shouldRecord(reply(1500), { band: 'steady' }), true);
  assert.equal(shouldRecord(reply(1500), { band: 'mid' }), false); // a sleepy reply never drags his normal
  assert.equal(shouldRecord(reply(1500), { band: 'bad' }), false);
  assert.equal(shouldRecord(reply(1500, { typed: true }), { band: 'steady' }), false);
  assert.equal(shouldRecord(reply(7500, { simulated: 'slow' }), { band: 'steady' }), false);
  assert.equal(shouldRecord(reply(1500), { band: 'steady', demo: true }), false);
  assert.equal(shouldRecord(reply(6000), { calibrating: true }), false);
  assert.equal(shouldRecord(reply(null), { calibrating: true }), false);
  // noisy reply: latency kept, pace/loudness not
  const st = fakeStorage();
  recordReply(st, 'local', reply(1500, { noisy: true }), { trip: 1, t: 1, calibrating: true });
  assert.deepEqual(loadRecord(st, 'local').r[0].slice(2), [1500, null, null]);
});

test('hour bands: 22-24, 0-2, 2-4, 4-6, daytime none', () => {
  assert.equal(bandOf(22), '22-24'); assert.equal(bandOf(23), '22-24');
  assert.equal(bandOf(0), '0-2'); assert.equal(bandOf(1), '0-2');
  assert.equal(bandOf(2), '2-4'); assert.equal(bandOf(3), '2-4');
  assert.equal(bandOf(4), '4-6'); assert.equal(bandOf(5), '4-6');
  assert.equal(bandOf(6), null); assert.equal(bandOf(14), null); assert.equal(bandOf(21), null);
  assert.equal(bandOf(at(3)), '2-4');
});

test('band medians used when the band has enough replies, else overall', () => {
  const st = fakeStorage();
  fill(st, 'local', 10, { h: 23, lat: 1000 });
  fill(st, 'local', 6, { h: 3, lat: 2000 });
  const rec = loadRecord(st, 'local');
  const s = summarize(rec);
  assert.equal(s.bands['22-24'].latencyMs, 1000);
  assert.equal(s.bands['2-4'].latencyMs, 2000);
  assert.equal(s.overall.latencyMs, 1000);
  const b3 = learnedBaseline(rec, at(3));
  assert.equal(b3.source, 'band'); assert.equal(b3.band, '2-4'); assert.equal(b3.latencyMs, 2000);
  const b1 = learnedBaseline(rec, at(1)); // no 0-2 replies: overall
  assert.equal(b1.source, 'overall'); assert.equal(b1.latencyMs, 1000);
  assert.equal(learnedBaseline(rec, at(14)).source, 'overall'); // daytime
});

test('threshold: needs >= 10 replies AND >= 2 trips', () => {
  const a = fakeStorage(); fill(a, 'local', 9, { trips: 2 });
  assert.equal(learnedBaseline(loadRecord(a, 'local'), at(23)), null);
  const b = fakeStorage(); fill(b, 'local', 30, { trips: 1 });
  assert.equal(learnedBaseline(loadRecord(b, 'local'), at(23)), null);
  const c = fakeStorage(); fill(c, 'local', 10, { trips: 2 });
  const l = learnedBaseline(loadRecord(c, 'local'), at(23));
  assert.equal(l.replies, 10); assert.equal(l.trips, 2); assert.equal(l.sample, false);
  assert.equal(learnedBaseline({ r: [] }, at(23)), null);
});

test('profiles are separate: account vs local', () => {
  const st = fakeStorage(); fill(st, 'acct:9123456789', 12);
  assert.equal(profileId({ number: '9123456789', role: 'driver' }), 'acct:9123456789');
  assert.equal(profileId(null), 'local');
  assert.equal(profileId({ number: '9876500000', role: 'fleet' }), 'local');
  assert.ok(learnedBaseline(loadRecord(st, 'acct:9123456789'), at(23)));
  assert.equal(learnedBaseline(loadRecord(st, 'local'), at(23)), null);
});

test('blend: 0.7 learned + 0.3 today; pauses stay today\'s; a driver off today still shows', () => {
  const today = computeBaseline([reply(3000, { wps: 1.0, loudness: 2, pauseRatio: 0.3 }), reply(3000, { wps: 1.0, loudness: 2, pauseRatio: 0.3 })]);
  const learned = { latencyMs: 1200, wps: 2.0, loudness: 3, source: 'overall', replies: 20, trips: 3 };
  const b = blendBaseline(learned, today);
  assert.equal(b.latencyMs, Math.round(0.7 * 1200 + 0.3 * 3000)); // 1740
  assert.equal(b.wps, 1.7);
  assert.equal(b.loudness, 2.7);
  assert.equal(b.pauseRatio, today.pauseRatio);
  assert.equal(b.samples, today.samples);
  assert.deepEqual(blendBaseline(null, today), today); // nothing learned: today's only, as before
  // a reply at today's own slow pace looks worse against the blend than against today alone
  const slowToday = reply(3000, { wps: 1.0, loudness: 2 });
  assert.ok(scoreReply(slowToday, b).score < scoreReply(slowToday, today).score);
});

// ---------- safety floors ----------

test('SAFETY: a learned baseline can never raise the latency threshold above the absolute caps', () => {
  // every stored reply slow (5.9 s): the learned latency is clamped
  const st = fakeStorage(); fill(st, 'local', 20, { lat: 5900 });
  const l = learnedBaseline(loadRecord(st, 'local'), at(23));
  assert.ok(l.latencyMs <= LEARNED_LATENCY_MAX_MS);
  assert.ok(LEARNED_LATENCY_MAX_MS <= FULL_LATENCY_MAX_MS);
  const today = computeBaseline([reply(5900), reply(5900)]);
  assert.ok(blendBaseline({ latencyMs: 1e9, wps: 2, loudness: 3 }, today).latencyMs <= LEARNED_LATENCY_MAX_MS);
  // whatever the baseline: full points never past 4 s, nothing past 6 s
  for (const latencyMs of [800, 2000, 4000, 6000, 1e6, 1e9]) {
    const base = { latencyMs, wps: 2, pauseRatio: 0.1, loudness: 3 };
    for (let ms = FULL_LATENCY_MAX_MS + 1; ms <= 20000; ms += 250) assert.ok(latencyPoints(ms, base) < 30, `${ms} vs ${latencyMs}`);
    for (let ms = ABS_SLOW_MS + 1; ms <= 30000; ms += 500) assert.equal(latencyPoints(ms, base), 0);
  }
});

test('SAFETY: an absolutely slow reply goes amber even with a slow learned baseline', () => {
  const st = fakeStorage(); fill(st, 'local', 30, { trips: 3, lat: 5900 });
  const learned = learnedBaseline(loadRecord(st, 'local'), at(23));
  const base = blendBaseline(learned, computeBaseline([reply(5900), reply(5900)]));
  for (const ms of [6001, 7000, 9000, 15000]) {
    const r = scoreReply(reply(ms), base); // every other part perfect
    assert.notEqual(r.band, 'steady', `${ms} ms`);
    assert.equal(applyBand(initialState(), r.band).level, 'amber');
    assert.notEqual(scoreOffline({ latencyMs: ms, loudness: 3 }, base).band, 'steady');
  }
  // even an absurd baseline handed straight to scoring cannot hide it
  assert.notEqual(scoreReply(reply(6500), { latencyMs: 1e9, wps: 2, pauseRatio: 0.1, loudness: 3 }).band, 'steady');
});

test('SAFETY: silence still alarms at 16 s and SMS at 46 s; a miss is red at any level', () => {
  const t = timings(false);
  assert.equal(t.repeatAt, 8000);
  assert.equal(t.alarmAt, 16000);
  assert.equal(t.escalateAt, 46000);
  assert.equal(timings(true).alarmAt, 16000);
  for (const level of ['steady', 'amber', 'red']) assert.equal(applyMiss({ level, midStreak: 0 }).level, 'red');
  for (const f of ['lib/schedule.js', 'lib/levels.js', 'lib/listen.js']) assert.ok(!/baseline\.js|learned/i.test(src(f)), `${f} must not read the learned baseline`);
});

test('SAFETY: red/amber level logic unchanged; only the baseline input differs', () => {
  const seq = (bands) => bands.reduce((s, b) => applyBand(s, b), initialState()).level;
  assert.equal(seq(['mid']), 'amber');
  assert.equal(seq(['mid', 'mid']), 'red');
  assert.equal(seq(['bad']), 'red');
  assert.equal(seq(['mid', 'steady']), 'steady');
  assert.equal(seq(['bad', 'steady']), 'amber');
  assert.equal(applyBand(initialState(), 'bad', { calibrating: true }).level, 'steady');
  // the app scores with the same scoreReply/applyBand; the learned baseline only enters via tripBaseline()
  const app = src('app.js');
  assert.equal((app.match(/tr\.baseline = tripBaseline\(tr\)/g) || []).length, 2);
  assert.ok(!/tr\.baseline = computeBaseline/.test(app));
  assert.match(app, /scoreReply\(m, calibrating \? null : tr\.baseline\)/);
});

// ---------- forget, corrupt storage, sample ----------

test('forget: memory.forget() and forgetAll wipe the stored baseline', async () => {
  const st = fakeStorage(); fill(st, 'acct:9123456789', 12); fill(st, 'local', 12);
  const mem = createMemoryClient({ storage: st, fetchImpl: async () => ({ status: 200, json: async () => ({}) }) });
  await mem.forget();
  assert.equal(st.raw.has(BASELINE_KEY), false);
  assert.equal(learnedBaseline(loadRecord(st, 'acct:9123456789'), at(23)), null);
  fill(st, 'local', 12);
  assert.equal(forgetAll(st), true);
  assert.equal(st.raw.has(BASELINE_KEY), false);
  // the sign-in sheet's "Forget me" button goes through memory.forget()
  assert.match(src('auth.js'), /function forgetMemory\(e?\)[\s\S]{0,900}memory\.forget\(\)/);
  // memory.forget clears it even with no network at all
  const st2 = fakeStorage(); fill(st2, 'local', 12);
  await createMemoryClient({ storage: st2, fetchImpl: async () => { throw new Error('offline'); } }).forget();
  assert.equal(st2.raw.has(BASELINE_KEY), false);
});

test('corrupt or blocked storage: never throws, nothing learned', () => {
  const bad = ['not json', '[]', 'null', '{"v":2,"profiles":{}}', '{"v":1,"profiles":[]}', '{"v":1,"profiles":{"local":{"r":"x"}}}',
    JSON.stringify({ v: 1, profiles: { local: { r: Array.from({ length: 20 }, (_, i) => ['a', i, 1500, 2, 3]) } } }),
    JSON.stringify({ v: 1, profiles: { local: { r: Array.from({ length: 20 }, (_, i) => [i, i % 2, -5, 2, 3]) } } }),
    JSON.stringify({ v: 1, profiles: { local: { r: Array.from({ length: 20 }, (_, i) => [i, i % 2, 1e7, 2, 3]) } } })];
  for (const raw of bad) {
    const st = fakeStorage({ [BASELINE_KEY]: raw });
    assert.equal(learnedBaseline(loadRecord(st, 'local'), at(23)), null, raw.slice(0, 40));
    assert.doesNotThrow(() => recordReply(st, 'local', reply(1500), { trip: 1, t: 1, calibrating: true }));
    assert.equal(loadRecord(st, 'local').r.length, 1); // starts over cleanly
  }
  assert.doesNotThrow(() => recordReply(throwing, 'local', reply(1500), { trip: 1, t: 1, calibrating: true }));
  assert.deepEqual(loadRecord(throwing, 'local'), { r: [] });
  assert.equal(forgetAll(throwing), false);
  assert.deepEqual(loadRecord(null, 'local'), { r: [] });
  // valid rows mixed with junk: only the valid ones count
  const mixed = Array.from({ length: 12 }, (_, i) => [i, i % 2, 1500, 2, 3]).concat([[1, 1, 'x', 2, 3], { a: 1 }, null]);
  assert.equal(loadRecord(fakeStorage({ [BASELINE_KEY]: JSON.stringify({ v: 1, profiles: { local: { r: mixed } } }) }), 'local').r.length, 12);
});

test('demo driver: deterministic, labelled SAMPLE, never saved', () => {
  assert.deepEqual(sampleRecord(), sampleRecord());
  const l = learnedBaseline(sampleRecord(), at(23), { sample: true });
  assert.equal(l.trips, SAMPLE_TRIPS); assert.equal(l.replies, SAMPLE_REPLIES);
  assert.equal(l.sample, true);
  assert.equal(baselineNote(l), 'Baseline from 3 trips · 41 replies · SAMPLE (demo, not saved)');
  assert.equal(baselineNote({ ...l, sample: false }), 'Baseline from 3 trips · 41 replies');
  assert.equal(baselineNote(null), null);
  const st = fakeStorage();
  assert.equal(recordReply(st, 'local', reply(1500), { trip: 1, t: 1, calibrating: true, demo: true }), null);
  assert.equal(st.raw.size, 0);
  const app = src('app.js');
  assert.match(app, /demoPreset\) return learnedBaseline\(sampleRecord\(\), when, \{ sample: true \}\)/);
  assert.match(app, /demo: Boolean\(S\.profile\?\.demoPreset \|\| S\.demo\)/);
  assert.ok(!/setItem\([^)]*sample/i.test(app));
});

test('judge view shows the note; the app shell caches the module', () => {
  assert.match(src('app.js'), /baselineNote\(S\.trip\.learned\)/);
  assert.match(src('sw.js'), /'\/lib\/baseline\.js'/);
});
