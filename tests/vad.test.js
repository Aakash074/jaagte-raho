// lib/vad.js: noise-robust voice activity for a loud cab. Every threshold has a test here.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VAD, DEAD_ZONE, toDb, fromDb, trackFloor, segments, speechOnset, replySnr, assessReply, voiceHeard, deadZoneEvidence,
  noisePolicy, noiseRobust, decideReply, meterState, meterLine, bandsFromPower, powerFromAnalyserDb, BLACKMAN_SUMSQ_PER_N,
} from '../public/lib/vad.js';
import { scoreReply, DEFAULT_BASELINE } from '../public/lib/scoring.js';
import { relativeLoudness } from '../public/lib/signals.js';

// frames every 30 ms; spec: [ms, voiceDb, outDb, extra]
function fr(spec, { t0 = 0, step = 30 } = {}) {
  const out = [];
  let t = t0;
  for (const [ms, v, o = -60, extra = {}] of spec) {
    for (let i = 0; i < ms / step; i++) {
      const vd = typeof v === 'function' ? v(i) : v;
      out.push({ t, rms: fromDb(vd), voiceBand: fromDb(vd), outBand: fromDb(o), ...extra });
      t += step;
    }
  }
  return out;
}
const cab = (ms, db = -40) => [ms, (i) => db + (i % 3) * 0.5, -30];

test('dB helpers', () => {
  assert.equal(Math.round(toDb(1)), 0);
  assert.equal(Math.round(toDb(0.1)), -20);
  assert.equal(toDb(0), -120);
  assert.ok(Math.abs(fromDb(-20) - 0.1) < 1e-9);
});

test('floor tracks the cab: 20th percentile over the last 8 s', () => {
  const f = fr([cab(10000, -40)]);
  const fl = trackFloor(f, 9990);
  assert.ok(fl.floorDb >= -40 && fl.floorDb <= -39, String(fl.floorDb));
  assert.equal(fl.outFloorDb, -30);
  assert.ok(fl.n <= Math.ceil(VAD.windowMs / 30) && fl.n >= 260);
});

test('floor follows the cab getting louder (highway after idle) within the window', () => {
  const f = fr([cab(8000, -50), cab(9000, -35)]);
  assert.ok(trackFloor(f, 7990).floorDb < -48);
  assert.ok(trackFloor(f, 16990).floorDb > -36);
});

test('floor ignores muted frames (the app talking) and speech peaks', () => {
  const f = fr([cab(3000, -45), [3000, -10, -40, { muted: true }], cab(2000, -45)]);
  assert.ok(trackFloor(f, 7990).floorDb < -43);
  assert.equal(trackFloor(fr([[100, -40]]), 90), null); // under 5 frames: unknown
  assert.equal(trackFloor(fr([[3000, -150]]), 2990).floorDb, VAD.minFloorDb);
});

test('onset: voice band 8+ dB above the floor for 120+ ms', () => {
  const f = fr([cab(3000), [600, -25, -30], cab(1000)]);
  const fl = trackFloor(f, 2990);
  assert.equal(speechOnset(f, fl, { from: 0 }), 3000);
  // only +6 dB: under onDb, not voice
  const g = fr([cab(3000), [600, -34, -30], cab(1000)]);
  assert.equal(speechOnset(g, trackFloor(g, 2990)), null);
  assert.equal(VAD.onDb, 8);
});

test('onset respects from/to and never uses muted frames (our own voice)', () => {
  const f = fr([cab(3000), [900, -15, -30, { muted: true }], cab(600), [600, -20, -30]]);
  const fl = trackFloor(f, 2990);
  assert.equal(speechOnset(f, fl), 4500);
  assert.equal(speechOnset(f, fl, { from: 0, to: 4400 }), null);
});

test('transients under 120 ms are rejected (pothole bump, click)', () => {
  const f = fr([cab(3000), [90, -15, -30], cab(1000)]);
  const s = segments(f, trackFloor(f, 2990));
  assert.equal(s.length, 1);
  assert.equal(s[0].reject, 'transient');
  assert.equal(speechOnset(f, trackFloor(f, 2990)), null);
  assert.equal(VAD.transientMs, 120);
  // 150 ms is long enough
  const g = fr([cab(3000), [150, -15, -30], cab(1000)]);
  assert.equal(segments(g, trackFloor(g, 2990))[0].reject, null);
});

test('out-of-band dominant sounds are rejected by shape (rumble / bump), voice is not', () => {
  assert.equal(VAD.shapeMarginDb, 6);
  // out band rose 5 dB more than the voice band: within the margin, still speech
  const m = fr([cab(3000), [400, -25, -20], cab(1000)]);
  assert.equal(segments(m, trackFloor(m, 2990))[0].reject, null);
  // voice band +15 dB, out band +30 dB: a thump, not speech
  const f = fr([cab(3000), [400, -25, 0], cab(1000)]);
  assert.equal(segments(f, trackFloor(f, 2990))[0].reject, 'shape');
  // speech: voice band rises more than the out band, even with a loud engine already there
  const g = fr([cab(3000), [400, -25, -26], cab(1000)]);
  assert.equal(segments(g, trackFloor(g, 2990))[0].reject, null);
});

test('a held pitch (horn, held note) is rejected as tonal; moving pitch is speech', () => {
  const horn = fr([cab(3000), [600, -20, -30, { peakHz: 437.5 }], cab(1000)]);
  const s = segments(horn, trackFloor(horn, 2990));
  assert.equal(s[0].reject, 'tonal'); assert.equal(s[0].steady, 1);
  const pitches = [312, 406, 500, 437, 375, 531, 344, 468, 594, 406];
  const sp = fr([cab(3000), [600, -20, -30], cab(1000)]).map((f, i) => (f.t >= 3000 && f.t < 3600 ? { ...f, peakHz: pitches[i % 10] } : f));
  assert.equal(segments(sp, trackFloor(sp, 2990))[0].reject, null);
  // too short to judge steadiness (under 6 frames): not tonal
  const tap = fr([cab(3000), [150, -20, -30, { peakHz: 437.5 }], cab(1000)]);
  assert.equal(segments(tap, trackFloor(tap, 2990))[0].reject, null);
  assert.equal(VAD.steadyMax, 0.6); assert.equal(VAD.steadyMinFrames, 6);
});

test('syllable gaps up to hangMs stay one segment', () => {
  const f = fr([cab(3000), [300, -20, -30], [90, -40, -30], [300, -20, -30], cab(600)]);
  const s = segments(f, trackFloor(f, 2990));
  assert.equal(s.length, 1);
  assert.ok(s[0].durMs >= 680);
  const g = fr([cab(3000), [300, -20, -30], [300, -40, -30], [300, -20, -30], cab(600)]);
  assert.equal(segments(g, trackFloor(g, 2990)).length, 2);
});

test('per-reply SNR in dB', () => {
  const f = fr([cab(3000, -40), [900, -26, -30], cab(600, -40)]);
  const fl = trackFloor(f, 2990);
  const snr = replySnr(f, fl, 3000, 3900);
  assert.ok(snr >= 13 && snr <= 15, String(snr));
  // nothing above floor+3: the 90th percentile gives a low number, not null
  assert.ok(replySnr(f, fl, 4000, 4500) < 3);
  assert.equal(replySnr(f, null, 0, 100), null);
  assert.equal(replySnr(f, fl, 99999, 100000), null);
});

test('assessReply: floor at question end, onset, longest segment, SNR', () => {
  const f = fr([cab(3000), [900, -30, -30], cab(300), [400, -12, -30], cab(600)]);
  const a = assessReply(f, { questionEnd: 2990, start: 3000, end: 5200 });
  assert.equal(a.onset, 3000);
  assert.equal(a.seg.start, 3000);
  assert.ok(a.snrDb > 8);
  assert.equal(assessReply([], { questionEnd: 0, start: 0, end: 10 }).floor, null);
});

test('voiceHeard (dead-zone evidence): 2+ syllable segments and 600+ ms of voice; noise never', () => {
  assert.deepEqual({ ...DEAD_ZONE }, { minSegments: 2, minVoiceMs: 600, shapeMarginDb: 0, minTonal: 0.35, maxSteady2: 0.7 });
  const speech = fr([cab(3000), [360, -24, -30], [150, -40, -30], [360, -22, -30], cab(1000)]);
  assert.equal(voiceHeard(speech), true);
  assert.equal(voiceHeard(speech, trackFloor(speech, 2990)), true);
  const ev = deadZoneEvidence(speech, trackFloor(speech, 2990));
  assert.equal(ev.segments, 2); assert.ok(ev.voiceMs >= 600);
  // one long burst is not enough (one segment), however long
  assert.equal(voiceHeard(fr([cab(3000), [1500, -24, -30], cab(1000)])), false);
  // two short syllables under 600 ms total: not enough
  assert.equal(voiceHeard(fr([cab(3000), [210, -24, -30], [150, -40, -30], [210, -22, -30], cab(1000)])), false);
  // two held-pitch blasts (horn): rejected as tonal, never heard
  assert.equal(voiceHeard(fr([cab(3000), [450, -18, -30, { peakHz: 437.5 }], [300, -40, -30], [450, -18, -30, { peakHz: 437.5 }], cab(1000)])), false);
  // muted frames (alarm beep, our own voice) never count
  assert.equal(voiceHeard(fr([cab(3000), [360, -24, -30, { muted: true }], [150, -40, -30], [360, -22, -30, { muted: true }], cab(1000)])), false);
  // stricter shape in the dead zone: out-of-band rising 2+ dB more than the voice band is not voice here
  assert.equal(voiceHeard(fr([cab(3000), [360, -24, -12], [150, -40, -30], [360, -24, -12], cab(1000)])), false);
  // flat hiss (rain): voice-band power spread evenly, not harmonic
  assert.equal(voiceHeard(fr([cab(3000), [360, -24, -30, { tonal: 0.2 }], [150, -40, -30], [360, -22, -30, { tonal: 0.2 }], cab(1000)])), false);
  // two-tone horn: peak alternates between two bins
  const twoTone = fr([cab(3000), [450, -18, -30], [300, -40, -30], [450, -18, -30], cab(1000)]).map((f, i) => (f.voiceBand > 0.05 ? { ...f, peakHz: i % 2 ? 418.75 : 518.75 } : f));
  assert.equal(voiceHeard(twoTone), false);
  assert.equal(voiceHeard(fr([cab(5000, -20)])), false); // loud but steady: noise, not voice
  assert.equal(voiceHeard(fr([cab(3000), [90, -10, -30], cab(1000)])), false);
  assert.equal(voiceHeard([]), false);
  assert.equal(voiceHeard(speech, null, { from: 3400 }), false); // only the second syllable left
});

test('low-SNR policy: under 6 dB is noisy; two in a row -> loud yes/no re-ask', () => {
  assert.equal(VAD.noisySnrDb, 6);
  assert.deepEqual(noisePolicy({ snrDb: 14 }), { noisy: false, noisyStreak: 0, reask: 'normal' });
  const a = noisePolicy({ snrDb: 4 });
  assert.deepEqual(a, { noisy: true, noisyStreak: 1, reask: 'normal' });
  assert.deepEqual(noisePolicy({ snrDb: 5.9, noisyStreak: a.noisyStreak }), { noisy: true, noisyStreak: 2, reask: 'loud-yesno' });
  assert.equal(noisePolicy({ snrDb: 6 }).noisy, false);
  assert.equal(noisePolicy({ snrDb: 20, noisyStreak: 5 }).noisyStreak, 0); // a clean reply resets
  assert.equal(noisePolicy({ snrDb: null, noisyStreak: 1 }).noisy, false); // no meter: never noisy
});

test('noisy reply: loudness / pace / pauses dropped, latency kept', () => {
  const m = { latencyMs: 900, words: 4, wps: 0.8, peaksPerSec: 1, pauseRatio: 0.6, longestPauseMs: 2500, loudness: 0.5 };
  const r = noiseRobust(m, true);
  assert.equal(r.latencyMs, 900);
  assert.equal(r.noisy, true);
  assert.equal(r.loudness, null); assert.equal(r.pauseRatio, null); assert.equal(r.peaksPerSec, null);
  assert.equal(noiseRobust(m, false), m);
});

test('NEVER escalate on noise alone: a noisy reply with normal latency stays steady', () => {
  const base = { ...DEFAULT_BASELINE, latencyMs: 1000, wps: 2.5, loudness: 6, pauseRatio: 0.1 };
  // the cab drowned him: quiet-looking, slow-looking, paused-looking, but answered on time
  const m = { latencyMs: 1100, words: 4, wps: 1.0, peaksPerSec: 1, pauseRatio: 0.7, longestPauseMs: 2600, loudness: 1.2, confidence: 0.8, short: false, onTopic: true, reasked: false };
  assert.notEqual(scoreReply(m, base).band, 'steady'); // without the policy, noise would cost him
  assert.equal(scoreReply(noiseRobust(m, true), base).band, 'steady');
  // but a genuinely slow reply still counts, noise or not: latency is the noise-robust signal
  assert.equal(scoreReply(noiseRobust({ ...m, latencyMs: 7000 }, true), base).band, 'mid');
});

test('decideReply: online, voice without words is NEVER an answer; dead zone needs strict evidence', () => {
  const strong = { answered: true, segments: 4, voiceMs: 1400 };
  assert.equal(decideReply({ words: 2 }).kind, 'answer');
  assert.equal(decideReply({ words: 0, evidence: strong }).kind, 'silence'); // recogniser working: re-ask, then ladder
  assert.equal(decideReply({ words: 0, evidence: strong, deadZone: false }).kind, 'silence');
  assert.equal(decideReply({ words: 0, evidence: strong, deadZone: true }).kind, 'voice-only');
  assert.equal(decideReply({ words: 0, evidence: { answered: false, segments: 1, voiceMs: 2000 }, deadZone: true }).kind, 'silence');
  assert.equal(decideReply({ words: 0, deadZone: true }).kind, 'silence');
});

test('loudness is relative to the cab floor', () => {
  const quiet = [{ t: 0, rms: 0.05 }, { t: 30, rms: 0.05 }];
  const loud = [{ t: 0, rms: 0.25 }, { t: 30, rms: 0.25 }];
  // same voice, 5x the engine: same ratio, so a loud cab does not read as a loud voice
  assert.equal(relativeLoudness(quiet, 0.02, 0, 30, 0.01), relativeLoudness(loud, 0.1, 0, 30, 0.05));
  assert.equal(relativeLoudness(quiet, 0.02, 0, 30, 0), 12.5); // floor clamped at 0.004
  assert.equal(relativeLoudness(quiet, 0.5, 0, 30, 0.01), 0);
});

test('meter state + line: dBFS and dB above noise, never SPL', () => {
  const f = fr([cab(8000, -42), [600, -28, -30]]);
  const s = meterState(f, f[f.length - 1].t);
  assert.ok(s.floorDb <= -41 && s.floorDb >= -42.5);
  assert.equal(s.live, true);
  assert.ok(s.snrDb >= 13 && s.snrDb <= 15);
  assert.equal(s.noisy, false);
  assert.match(meterLine(s), /^Cab noise: −4[12] dBFS · Voice \+1[345] dB above noise$/);
  const idle = meterState(fr([cab(8000, -42)]), 7990, { lastReplySnr: 4 });
  assert.equal(idle.live, false); assert.equal(idle.snrDb, 4); assert.equal(idle.noisy, true);
  assert.match(meterLine(idle), /noisy: timing only/);
  assert.equal(meterLine(meterState([], 0)), 'Cab noise: measuring…');
  assert.ok(!/SPL|dB\(A\)/.test(meterLine(s)));
});

test('bandsFromPower: Parseval-calibrated, a 1 kHz sine is voice band, 100 Hz is out of band', () => {
  const N = 1024, sr = 16000;
  const win = Array.from({ length: N }, (_, n) => 0.42 - 0.5 * Math.cos((2 * Math.PI * n) / N) + 0.08 * Math.cos((4 * Math.PI * n) / N));
  const sumSq = win.reduce((a, w) => a + w * w, 0);
  assert.ok(Math.abs(sumSq / N - BLACKMAN_SUMSQ_PER_N) < 0.01);
  const spec = (hz, amp) => {
    const p = new Float64Array(N / 2 + 1);
    for (let k = 0; k <= N / 2; k++) {
      let re = 0, im = 0;
      for (let n = 0; n < N; n++) { const x = amp * Math.sin((2 * Math.PI * hz * n) / sr) * win[n]; re += x * Math.cos((2 * Math.PI * k * n) / N); im -= x * Math.sin((2 * Math.PI * k * n) / N); }
      p[k] = re * re + im * im;
    }
    return p;
  };
  const v = bandsFromPower(spec(1000, 0.5), N, sr, sumSq);
  assert.ok(Math.abs(toDb(v.voiceBand) - toDb(0.5 / Math.SQRT2)) < 0.5, String(toDb(v.voiceBand)));
  assert.ok(v.outBand < v.voiceBand / 30);
  const o = bandsFromPower(spec(100, 0.5), N, sr, sumSq);
  assert.ok(o.outBand > o.voiceBand * 30);
  // analyser dB bins -> |X|^2
  const p = powerFromAnalyserDb([20 * Math.log10(0.5 / N), -Infinity], N);
  assert.ok(Math.abs(p[0] - 0.25) < 1e-9); assert.equal(p[1], 0);
});

// Regression (coordinator, hard rule): SILENCE MUST ALWAYS ESCALATE. A silent driver in a cab full of
// horns or rain still gets re-ask 8 s -> alarm 16 s -> SMS 46 s, online and in the dead zone.
// The horn and rain here are the generated audio of scripts/noise-fixtures.mjs run through the
// simulated capture chain, not hand-made frames.
import { timings } from '../public/lib/schedule.js';
import { ladderState } from '../public/lib/ladder.js';
import { deadZoneDecision } from '../public/lib/listen.js';
import { readFileSync } from 'node:fs';
import { SR, rng, NOISES, norm, toFrames } from '../scripts/noise-fixtures.mjs';

// One check-in with a silent driver: the question ends at 4 s, he never says a word.
// Returns the ladder rungs reached, using the same decisions the app makes.
function silentCheckIn(noise, seed, { deadZone }) {
  const frames = toFrames(norm(NOISES[noise](24 * SR, rng(seed)), 0.05));
  const t = timings(false), t0 = 4000;
  const rungs = [];
  // window 1 (0-8 s): no words. Online: voice without words -> re-ask. Dead zone: the mic decides.
  const w1 = deadZone
    ? deadZoneDecision(frames, { from: t0, to: t0 + t.repeatAt, ambient: frames.filter((f) => f.t < t0) })
    : decideReply({ words: 0, deadZone: false, evidence: deadZoneEvidence(frames, trackFloor(frames, t0), { from: t0, to: t0 + t.repeatAt }) }).kind;
  if (w1 === 'answered' || w1 === 'voice-only') return { rungs: ['answered'], frames };
  rungs.push('reask');
  // window 2 (8-16 s): no words again
  const w2 = decideReply({ words: 0, deadZone, evidence: deadZoneEvidence(frames, trackFloor(frames, t0), { from: t0 + t.repeatAt, to: t0 + t.alarmAt }) }).kind;
  if (w2 === 'voice-only') return { rungs: [...rungs, 'answered'], frames };
  // no reply -> onMiss -> alarm at 16 s; the alarm clock reaches the SMS step at 46 s
  const alarm = { since: t.alarmAt, escalateAt: t.escalateAt, reason: 'no-answer' };
  if (ladderState({ now: t.alarmAt + 1, askedAt: 0, reaskAt: t.repeatAt, alarm }, t).stage === 'alarm') rungs.push('alarm');
  if (ladderState({ now: t.escalateAt, askedAt: 0, reaskAt: t.repeatAt, alarm }, t).stage === 'sms') rungs.push('sms');
  return { rungs, frames };
}

test('the ladder clock is unchanged: re-ask 8 s, alarm 16 s, SMS 46 s', () => {
  const t = timings(false);
  assert.equal(t.repeatAt, 8_000); assert.equal(t.alarmAt, 16_000); assert.equal(t.escalateAt, 46_000);
});

for (const deadZone of [false, true]) {
  const mode = deadZone ? 'dead zone (offline / speech-down)' : 'online';
  test(`horn bursts every 2-3 s + driver silent => alarm at 16 s and SMS step reached [${mode}]`, () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const { rungs, frames } = silentCheckIn('horn bursts', seed, { deadZone });
      // the fixture really has horns in the reply windows
      assert.ok(frames.filter((f) => f.t > 4000 && f.peakHz > 400 && f.peakHz < 560 && f.voiceBand > 0.02).length > 10, `seed ${seed}: horns present`);
      assert.deepEqual(rungs, ['reask', 'alarm', 'sms'], `seed ${seed}`);
    }
  });
  test(`rain + driver silent => alarm at 16 s and SMS step reached [${mode}]`, () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) assert.deepEqual(silentCheckIn('rain (pink bursts)', seed, { deadZone }).rungs, ['reask', 'alarm', 'sms'], `seed ${seed}`);
  });
}

test('silent driver in every other cab noise => alarm and SMS, online and dead zone', () => {
  for (const noise of ['engine idle', 'highway', 'dhaba music']) for (const deadZone of [false, true]) {
    assert.deepEqual(silentCheckIn(noise, 7, { deadZone }).rungs, ['reask', 'alarm', 'sms'], `${noise} ${deadZone}`);
  }
  // hand-made: silent cab at any level, bumps, a horn tap
  for (const db of [-70, -40, -15]) {
    const f = fr([cab(4000, db), cab(16000, db)]);
    assert.equal(voiceHeard(f, null, { from: 4000 }), false, `cab at ${db} dBFS`);
  }
});

test('app.js: no words online never stops the ladder', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /if \(!reply\) return onMiss\(/);
  assert.doesNotMatch(app, /const n2 = |voiceOnly: true \}/); // the online voice-without-words answer is gone
  // voice-only answers exist only in dead-zone mode (offline / speech-down / simulated drop), via lib/offline.js heardVoice
  assert.match(app, /const voiceOnly = mode === 'dead-zone';/);
  assert.match(app, /(let|const) r1 = await (hearUntil|hearAnswer)\(t0 \+ t\.repeatAt\);/);
  assert.match(app, /r2 = await (hearUntil|hearAnswer)\(Math\.max\(t0 \+ t\.alarmAt, performance\.now\(\) \+ 2500\)\);/);
  // voice heard without words -> the loud yes/no re-ask (still a re-ask, then the ladder)
  assert.match(app, /\|\| \(n1\?\.onset != null && !wordCount\(r1\.transcript\)\);/);
  assert.match(app, /L\(\)\.reaskYesNo/);
});

// Merge (depth + guard lanes): ONE voice-heard decision. lib/offline.js heardVoice delegates to the
// strict lib/vad.js evidence on band frames, so V.listenVoiceOnly (energyStep), the alarm cancel by
// voice and lib/listen.js deadZoneDecision all refuse horn and rain for a silent driver.
import { heardVoice, energyStep, ALARM_RUN_MS } from '../public/lib/offline.js';

test('one voice decision: heardVoice / energyStep / deadZoneDecision use the strict evidence on band frames', () => {
  for (const noise of ['horn bursts', 'rain (pink bursts)']) for (const seed of [1, 2, 3, 4, 5, 6]) {
    const frames = toFrames(norm(NOISES[noise](24 * SR, rng(seed)), 0.05));
    assert.equal(heardVoice(frames, { from: 4000 }).first, null, `${noise} ${seed} heardVoice`);
    assert.equal(heardVoice(frames, { from: 4000, minRunMs: ALARM_RUN_MS }).first, null, `${noise} ${seed} alarm cancel`);
    const step = energyStep(frames, { from: 4000, now: 16000, maxWaitMs: 8000 });
    assert.equal(step.status, 'silence', `${noise} ${seed} listenVoiceOnly`);
  }
  // speech-like syllables in a cab: heard by all three
  const speech = fr([cab(4000), [360, -24, -30], [150, -40, -30], [360, -22, -30], cab(2000)]);
  assert.ok(heardVoice(speech, { from: 4000 }).first);
  assert.equal(energyStep(speech, { from: 4000, now: 7000 }).status, 'speech');
  assert.equal(deadZoneDecision(speech, { from: 4000, to: 7000, ambient: speech.filter((f) => f.t < 4000) }), 'answered');
  // a single long burst is not enough evidence anywhere
  const one = fr([cab(4000), [1500, -24, -30], cab(2000)]);
  assert.equal(heardVoice(one, { from: 4000 }).first, null);
  assert.equal(deadZoneDecision(one, { from: 4000, to: 7500, ambient: one.filter((f) => f.t < 4000) }), 'miss');
  // frames without band data: the old RMS rule is the fallback (unchanged)
  const rms = [];
  for (let t = 0; t < 7000; t += 30) rms.push({ t, rms: t >= 4000 && t < 5000 ? 0.2 : 0.01 });
  assert.ok(heardVoice(rms, { from: 4000 }).first);
});
