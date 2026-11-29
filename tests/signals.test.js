import test from 'node:test';
import assert from 'node:assert/strict';
import { percentile, noiseFloor, voiceThreshold, voiceOnset, answerOnset, answerLatency, pauseStats, peaksPerSecond, meanVoicedRms, answerShape } from '../public/lib/signals.js';

// Synthetic frames every 30 ms: engine hum at 0.03 with voice bursts at 0.15.
function frames(spec, step = 30) {
  const out = [];
  let t = 0;
  for (const [ms, rms] of spec) for (let i = 0; i < ms / step; i++) { out.push({ t, rms: typeof rms === 'function' ? rms(i) : rms }); t += step; }
  return out;
}

test('percentile', () => {
  assert.equal(percentile([5, 1, 3, 2, 4], 0), 1);
  assert.equal(percentile([5, 1, 3, 2, 4], 100), 5);
  assert.equal(percentile([], 50), 0);
});

test('adaptive noise floor follows steady engine noise, so hum is not voice', () => {
  const hum = frames([[3000, (i) => 0.03 + (i % 3) * 0.002]]);
  const floor = noiseFloor(hum);
  assert.ok(floor >= 0.03 && floor < 0.035);
  const thr = voiceThreshold(floor);
  assert.ok(thr > 0.06);
  assert.equal(voiceOnset(hum, thr), null);
});

test('threshold has an absolute minimum in a silent cabin', () => {
  assert.equal(voiceThreshold(0), 0.02);
});

test('voice onset needs a sustained run (a click does not count)', () => {
  const f = frames([[1000, 0.03], [60, 0.2], [600, 0.03], [900, 0.15]]);
  const onset = voiceOnset(f, 0.07, { minRunMs: 150 });
  assert.equal(onset, 1680);
});

test('voice onset respects the from bound (ignores our own TTS)', () => {
  const f = frames([[600, 0.2], [600, 0.03], [600, 0.2]]);
  assert.equal(voiceOnset(f, 0.07, { from: 700 }), 1200);
});

test('latency uses energy onset only when the recogniser confirms words soon after', () => {
  assert.equal(answerLatency({ questionEnd: 1000, energyOnset: 1800, sttFirstWord: 2300 }), 800);
  // passenger spoke at 1200 but the answer words came 4 s later: use STT time
  assert.equal(answerLatency({ questionEnd: 1000, energyOnset: 1200, sttFirstWord: 5200 }), 4200);
  // energy more than 1.5 s before the words is not trusted
  assert.equal(answerLatency({ questionEnd: 0, energyOnset: 400, sttFirstWord: 2600 }), 2600);
  // no words at all: not an answer
  assert.equal(answerLatency({ questionEnd: 1000, energyOnset: 1200, sttFirstWord: null }), null);
  assert.equal(answerLatency({ questionEnd: 1000, energyOnset: null, sttFirstWord: 1900 }), 900);
});

test('pause stats inside an answer', () => {
  const f = frames([[600, 0.15], [600, 0.02], [600, 0.15], [300, 0.02], [600, 0.15]]);
  const p = pauseStats(f, 0.07, 0, 2700);
  assert.equal(p.pauses, 2);
  assert.ok(p.longestMs >= 570 && p.longestMs <= 630, String(p.longestMs));
  assert.ok(p.ratio > 0.25 && p.ratio < 0.4, String(p.ratio));
  assert.deepEqual(pauseStats(f, 0.07, 100, 100), { pauses: 0, longestMs: 0, ratio: 0 });
});

test('energy peaks per second approximates syllable rate', () => {
  // a peak every 240 ms for 2.4 s -> ~4 per second
  const f = frames([[2400, (i) => (i % 8 === 4 ? 0.2 : i % 8 === 3 || i % 8 === 5 ? 0.12 : 0.03)]]);
  const pps = peaksPerSecond(f, 0.07, 0, 2400);
  assert.ok(pps >= 3.5 && pps <= 4.5, String(pps));
});

test('mean voiced loudness ignores the noise floor frames', () => {
  const f = frames([[300, 0.02], [300, 0.1], [300, 0.2]]);
  assert.equal(meanVoicedRms(f, 0.07, 0, 900), 0.15);
  assert.equal(meanVoicedRms(f, 0.5, 0, 900), 0);
});

test('answer shape: short, on-topic, off-topic', () => {
  assert.equal(answerShape('हाँ', 'आज खाना कहाँ खाया?').short, true);
  assert.equal(answerShape('शर्मा ढाबे पे खाया', 'आज खाना कहाँ खाया?').onTopic, true);
  assert.equal(answerShape('बड़ा आठ में', 'बच्चे किस क्लास में हैं?', ['क्लास', 'आठ']).onTopic, true);
  assert.equal(answerShape('ठीक है भाई', 'ट्रक के पीछे क्या लिखवाया है?').onTopic, false);
  assert.equal(answerShape('हम तो रात भर चलते हैं भाई', 'ट्रक के पीछे क्या लिखवाया है?').onTopic, true);
});

// Regression (bug bash P1-3): passenger energy 1.0-2.2 s, driver answers at 2.6 s -> 2.6 s, not 1.0 s.
test('passenger talk just before the answer is not the answer', () => {
  const f = frames([[1000, 0.01], [1200, 0.2], [400, 0.01], [2000, 0.2]]);
  const thr = voiceThreshold(0.01);
  const onset = answerOnset(f, thr, { sttFirstWord: 2600, from: 0 });
  assert.ok(onset >= 2580 && onset <= 2650, String(onset));
  assert.equal(answerLatency({ questionEnd: 0, energyOnset: onset, sttFirstWord: 2600 }), 2600);
});

// Regression (bug bash P1-3): a revving engine (0.4-1.8x every 200 ms) must not register as voice.
test('revving engine does not pull the onset earlier', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const engine = (i) => 0.046 * (0.4 + 1.4 * rnd()) * (1 + (i % 2) * 0.02);
  const ambient = frames([[3000, engine]]);
  const floor = noiseFloor(ambient);
  const thr = voiceThreshold(floor, ambient);
  // question ends at 0; engine only until 1.5 s, then voice (0.21 + engine) with words at 1.5 s
  const reply = frames([[1500, engine], [2000, (i) => 0.21 + engine(i)]]);
  const onset = answerOnset(reply, thr, { sttFirstWord: 1500, from: 0 });
  const lat = answerLatency({ questionEnd: 0, energyOnset: onset, sttFirstWord: 1500 });
  assert.ok(Math.abs(lat - 1500) <= 60, `latency ${lat}`);
});

test('a click right before the words is too short to be the onset', () => {
  const f = frames([[1000, 0.01], [90, 0.2], [600, 0.01]]);
  assert.equal(answerOnset(f, 0.05, { sttFirstWord: 1500, from: 0 }), null);
});
