// Finale depth: demo "Try it" simulations (lib/simulate.js) and dead-zone mode (lib/offline.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialSim, armSim, takeNext, simulateSlow, simAllowed, SLOW_ADD_MS } from '../public/lib/simulate.js';
import { scoreReply, DEFAULT_BASELINE } from '../public/lib/scoring.js';
import { applyBand } from '../public/lib/levels.js';
import { heardVoice, energyStep, voiceSegments, useVoiceOnly, offlineMeasures, scoreOffline, offlineBreakdown, offlineThreshold, ALARM_RUN_MS, OFFLINE_LABEL } from '../public/lib/offline.js';

// ---- simulate
test('simulations only for the preset demo driver in demo mode', () => {
  assert.equal(simAllowed({ demo: true, profile: { demoPreset: true } }), true);
  assert.equal(simAllowed({ demo: true, profile: { name: 'A' } }), false); // a real trip, even with demo timers
  assert.equal(simAllowed({ demo: false, profile: { demoPreset: true } }), false);
  assert.equal(simAllowed({}), false);
});

test('slow toggles; silence/network arm one check-in and are used up', () => {
  let s = initialSim();
  s = armSim(s, 'slow'); assert.equal(s.slow, true);
  s = armSim(s, 'silence'); assert.equal(s.next, 'silence');
  s = armSim(s, 'network'); assert.equal(s.next, 'network');
  s = armSim(s, 'network'); assert.equal(s.next, null); // tap again disarms
  s = armSim(s, 'silence');
  const t = takeNext(s);
  assert.equal(t.kind, 'silence');
  assert.equal(t.state.next, null);
  assert.equal(t.state.slow, true); // slow stays on
  assert.equal(takeNext(t.state).kind, null);
  assert.equal(armSim(s, 'slow').slow, false);
});

test('slow reply: only latency changes, and the real scorer takes a fast answer to amber, then red', () => {
  const base = { ...DEFAULT_BASELINE, latencyMs: 900, wps: 2.2, loudness: 0.1, samples: 2 };
  const m = { latencyMs: 800, words: 6, wps: 2.3, pauseRatio: 0.1, longestPauseMs: 300, loudness: 0.1, confidence: 0.9, short: false, onTopic: true };
  assert.equal(scoreReply(m, base).band, 'steady');
  const s = simulateSlow(m);
  assert.equal(s.latencyMs, 800 + SLOW_ADD_MS);
  assert.equal(s.measuredLatencyMs, 800);
  assert.equal(s.simulated, 'slow');
  assert.deepEqual({ ...s, latencyMs: 800, measuredLatencyMs: undefined, simulated: undefined }, { ...m, measuredLatencyMs: undefined, simulated: undefined });
  const r = scoreReply(s, base);
  assert.equal(r.parts.latency, 0);
  assert.equal(r.band, 'mid');
  let lv = applyBand({ level: 'steady', midStreak: 0 }, r.band);
  assert.equal(lv.level, 'amber');
  lv = applyBand(lv, r.band);
  assert.equal(lv.level, 'red'); // app.js raises the alarm at red with a non-steady band
  assert.equal(simulateSlow({ latencyMs: null }).latencyMs, SLOW_ADD_MS);
});

// ---- dead zone
const frames = (spans, { from = 0, to = 12000, quiet = 0.005, loud = 0.12 } = {}) => {
  const out = [];
  for (let t = from; t <= to; t += 30) out.push({ t, rms: spans.some(([a, b]) => t >= a && t <= b) ? loud : quiet });
  return out;
};

test('threshold sits above the cabin floor', () => {
  const thr = offlineThreshold(frames([], { to: 3000, quiet: 0.01 }));
  assert.ok(thr >= 0.02 && thr < 0.12);
});

test('voice above the floor counts as answered; ends after the silence window', () => {
  const f = frames([[2000, 3200]]);
  const thr = 0.03;
  assert.deepEqual(energyStep(f.filter((x) => x.t <= 1500), { from: 0, now: 1500, threshold: thr }), { done: false });
  assert.equal(heardVoice(f, { from: 0, threshold: thr }).first.start, 2010);
  assert.deepEqual(energyStep(f.filter((x) => x.t <= 3500), { from: 0, now: 3500, threshold: thr }), { done: false }); // still inside 1.5 s of quiet
  const r = energyStep(f.filter((x) => x.t <= 5000), { from: 0, now: 5000, threshold: thr });
  assert.equal(r.done, true); assert.equal(r.status, 'speech');
  assert.equal(r.speechAt, 2010); assert.ok(r.lastAt >= 3180);
});

test('heardVoice computes the cabin floor from the 3 s before listening', () => {
  const f = frames([[4000, 5000]], { from: -3000, to: 7000, quiet: 0.01 });
  const v = heardVoice(f, { from: 0 });
  assert.ok(v.threshold < 0.12);
  assert.ok(v.first.start >= 3990 && v.first.start <= 4020);
  assert.equal(heardVoice(frames([], { from: -3000, to: 7000 }), { from: 0 }).first, null);
});

test('silence: nothing above the floor by the deadline', () => {
  const f = frames([]);
  assert.deepEqual(energyStep(f.filter((x) => x.t <= 7000), { from: 0, now: 7000, threshold: 0.03, maxWaitMs: 8000 }), { done: false });
  const r = energyStep(f.filter((x) => x.t <= 8200), { from: 0, now: 8200, threshold: 0.03, maxWaitMs: 8000 });
  assert.equal(r.status, 'silence');
});

test('a click or cough is too short; alarm beeps never cancel the alarm, a spoken reply does', () => {
  assert.equal(energyStep(frames([[1000, 1100]]), { from: 0, now: 12000, threshold: 0.03, maxWaitMs: 8000 }).status, 'silence');
  const beeps = []; for (let t = 0; t < 10000; t += 1000) beeps.push([t, t + 340]); // 1 Hz, 340 ms beeps
  assert.equal(energyStep(frames(beeps), { from: 0, now: 12000, threshold: 0.03, maxWaitMs: 8000, minRunMs: ALARM_RUN_MS }).status, 'silence');
  const fast = []; for (let t = 0; t < 10000; t += 667) fast.push([t, t + 340]); // 1.5 Hz
  assert.equal(energyStep(frames(fast), { from: 0, now: 12000, threshold: 0.03, maxWaitMs: 8000, minRunMs: ALARM_RUN_MS }).status, 'silence');
  // "I'm fine, I'm awake": words with short gaps between them
  const said = frames([[3000, 3300], [3420, 3700], [3800, 4200]]);
  const r = energyStep(said, { from: 0, now: 6000, threshold: 0.03, minRunMs: ALARM_RUN_MS });
  assert.equal(r.status, 'speech');
  assert.equal(voiceSegments(said, 0.03).length, 1);
});

test('which listen: offline always voice-only; speech-service failure retried after a minute; simulated always', () => {
  assert.equal(useVoiceOnly({ online: false, dz: null, now: 0 }), true);
  assert.equal(useVoiceOnly({ online: true, dz: null, now: 0 }), false); // the online path is untouched
  assert.equal(useVoiceOnly({ online: true, dz: { why: 'speech', since: 0 }, now: 30_000 }), true);
  assert.equal(useVoiceOnly({ online: true, dz: { why: 'speech', since: 0 }, now: 61_000 }), false);
  assert.equal(useVoiceOnly({ online: true, dz: { why: 'simulated', since: 0 }, now: 999_999 }), true);
  assert.equal(useVoiceOnly({ online: true, dz: { why: 'offline', since: 0 }, now: 1 }), false);
});

test('offline answer scored on latency and loudness only, same bands', () => {
  const base = { ...DEFAULT_BASELINE, latencyMs: 1000, loudness: 0.1, samples: 2 };
  const f = frames([[1000 + 900, 3000]]);
  const m = offlineMeasures(f, { questionEnd: 1000, speechAt: 1900, lastAt: 3000, threshold: 0.03 });
  assert.equal(m.latencyMs, 900); assert.equal(m.words, 0); assert.equal(m.offline, true);
  assert.ok(m.loudness > 0.1);
  const r = scoreOffline(m, base);
  assert.equal(r.score, 100); assert.equal(r.band, 'steady');
  // slow (7 s) -> latency 0 -> mid, exactly like an online slow answer with everything else normal
  const slow = scoreOffline({ ...m, latencyMs: 7000 }, base);
  assert.equal(slow.parts.latency, 0); assert.equal(slow.band, 'mid');
  // slow and much quieter: 55 (pace/pauses credited); a missed answer is what goes straight to red
  assert.equal(scoreOffline({ ...m, latencyMs: 7000, loudness: 0.03 }, base).score, 55);
  // after a re-ask, answered is capped at 10 (as online)
  assert.equal(scoreOffline({ ...m, reasked: true }, base).parts.answered, 10);
  assert.match(offlineBreakdown(r, m), new RegExp(`^${OFFLINE_LABEL} · latency 0.9 s`));
});

// ---- network status (guardrail lane) and offline are the same dead zone
import { isNetworkFailure, countsAsAnswer } from '../public/lib/offline.js';
import { readFileSync } from 'node:fs';
import { timings } from '../public/lib/schedule.js';

test("speech 'network' failure in either shape, or offline, means dead zone", () => {
  assert.equal(isNetworkFailure({ status: 'network' }), true);
  assert.equal(isNetworkFailure({ status: 'speech-down' }), true); // finale-guard lane's status
  assert.equal(isNetworkFailure({ status: 'error', error: 'network' }), true);
  assert.equal(isNetworkFailure({ status: 'error', error: 'no-mic' }), false);
  assert.equal(isNetworkFailure({ status: 'silence' }), false);
  assert.equal(useVoiceOnly({ online: false, dz: null, now: 0 }), true);
  assert.equal(useVoiceOnly({ online: true, dz: { why: 'speech', since: 0 }, now: 1 }), true);
});

test('dead zone: voice means answered, silence still reaches the alarm (no answer)', () => {
  // voice heard by the voice-only listen
  const f = frames([[2000, 3000]]);
  const v = energyStep(f, { from: 0, now: 5000, threshold: 0.03 });
  assert.equal(countsAsAnswer({ ...v, transcript: '', offline: v.status === 'speech' }), true);
  // silence: never an answer, so the re-ask -> alarm ladder runs
  const s = energyStep(frames([]), { from: 0, now: 9000, threshold: 0.03, maxWaitMs: 8000 });
  assert.equal(s.status, 'silence');
  assert.equal(countsAsAnswer({ ...s, transcript: '', offline: false }), false);
  assert.equal(countsAsAnswer({ status: 'network', transcript: '' }), false);
  assert.equal(countsAsAnswer({ status: 'speech-down', transcript: '' }), false);
  // online path unchanged: words needed
  assert.equal(countsAsAnswer({ status: 'speech', transcript: 'near nagpur', confidence: 0.9 }), true);
  assert.equal(countsAsAnswer({ status: 'speech', transcript: '', confidence: null }), false);
});

test('app wiring: online path untouched, simulations demo-only, timings unchanged', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  // the recogniser path is used unless a trip is in a dead zone
  assert.match(app, /const mode = inputMode\(\{ typedWhy: S\.typed, online: navigator\.onLine, dz: S\.dz, now: Date\.now\(\), micOk: V\.meterRunning\(\), inTrip: Boolean\(S\.trip\) \}\);/);
  assert.match(app, /const voiceOnly = mode === 'dead-zone';/);
  assert.match(app, /: await V\.listen\(\{ lang: code\(\), silenceMs: T\(\)\.silenceMs, \.\.\.opts, onInterim: quiet \? null : setHeard \}\);/);
  // every simulation is gated by simAllowed (preset demo driver only)
  assert.match(app, /if \(S\.sim\.slow && !calibrating && simAllowed\(S\)\)/);
  assert.match(app, /function simKind\(\) \{\n\s*if \(!simAllowed\(S\)\) return null;/);
  // a simulated drop never calls the SMS endpoint
  assert.match(app, /if \(S\.dz\?\.why === 'simulated'\) throw new Error\('simulated network drop'\);/);
  // alarm: a voice longer than a beep cancels offline
  assert.match(app, /minRunMs: ALARM_RUN_MS \}\);/);
  assert.match(app, /if \(r\.offline\) \{ await cancelAlarm\(U\(\)\.deadZoneHeard\); return; \}/);
  const t = timings(false), d = timings(true);
  assert.deepEqual([t.repeatAt, t.alarmAt, t.escalateAt, d.escalateAt], [8000, 16000, 46000, 30000]);
});

import { inputMode } from '../public/lib/offline.js';
test('one input precedence: dead zone (mic) > tap/type > recogniser', async () => {
  const { NO_MIC_REASONS } = await import('../public/lib/offline.js');
  assert.deepEqual([...NO_MIC_REASONS].sort(), ['dictation-off', 'mic-denied', 'no-mic', 'unsupported']); // = typed.js NO_VOICE_ERRORS
  const trip = { inTrip: true, micOk: true, online: true, now: 1000 };
  assert.equal(inputMode(trip), 'voice');
  assert.equal(inputMode({ ...trip, online: false }), 'dead-zone'); // (a) offline with a mic
  assert.equal(inputMode({ ...trip, dz: { why: 'speech', since: 0 } }), 'dead-zone'); // (a) speech-down / network
  assert.equal(inputMode({ ...trip, typedWhy: 'network' }), 'dead-zone'); // L1 switched to tap after network errors: the mic still decides
  assert.equal(inputMode({ ...trip, dz: { why: 'simulated', since: 0 } }), 'dead-zone');
  for (const why of ['mic-denied', 'no-mic', 'unsupported', 'dictation-off']) assert.equal(inputMode({ ...trip, online: false, typedWhy: why }), 'typed', why); // (b)
  assert.equal(inputMode({ ...trip, online: false, micOk: false }), 'voice'); // no meter: the recogniser path (its errors keep the ladder going)
  assert.equal(inputMode({ ...trip, inTrip: false, online: false }), 'voice'); // setup keeps its own offline handling
  assert.equal(inputMode({ ...trip, typedWhy: 'language' }), 'typed');
});

test('the old "check-ins paused" offline hold is gone from the trip', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
  assert.match(app, /if \(offlineHold\(now\) && !deadZoneOn\(\)\)/); // in a trip, offline always means dead zone
  assert.doesNotMatch(app, /L\(\)\.offlinePause\b/);
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) assert.doesNotMatch(D.ui[l].offlineBanner, /paused|बंद|ਬੰਦ|இல்ல/, l);
});
