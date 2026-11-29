import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreReply, computeBaseline, latencyPoints, pacePoints, answeredPoints, band, isUnclear, reasons, breakdownText, wordsPerSecond, DEFAULT_BASELINE } from '../public/lib/scoring.js';

const base = { latencyMs: 1000, wps: 2.5, peaksPerSec: 4, pauseRatio: 0.1, loudness: 0.08, samples: 2 };
const normal = { latencyMs: 900, words: 7, wps: 2.6, peaksPerSec: 4, pauseRatio: 0.1, longestPauseMs: 300, loudness: 0.08, confidence: 0.9, short: false, onTopic: true, reasked: false };

test('a normal reply vs his own baseline scores 100 and is steady', () => {
  const r = scoreReply(normal, base);
  assert.equal(r.score, 100);
  assert.equal(r.band, 'steady');
});

test('latency bands: absolute fast, relative slow', () => {
  assert.equal(latencyPoints(1200, base), 30);
  assert.equal(latencyPoints(2000, base), 15);       // 2x his baseline
  assert.equal(latencyPoints(3600, base), 0);        // 3.6x his baseline
  assert.equal(latencyPoints(7000, null), 0);
  assert.equal(latencyPoints(null, base), 0);
  assert.equal(latencyPoints(3000, { latencyMs: 2500 }), 30); // slow talker: 1.2x his own normal is fine
});

test('pace compares to baseline; short replies are not penalised on pace', () => {
  assert.equal(pacePoints(0.95), 20);
  assert.equal(pacePoints(0.7), 10);
  assert.equal(pacePoints(0.5), 0);
  assert.equal(pacePoints(null), 20);
  const r = scoreReply({ ...normal, words: 2, wps: 0.5, peaksPerSec: null }, base);
  assert.equal(r.parts.pace, 20);
});

test('pace falls back to energy peaks per second for short replies', () => {
  const r = scoreReply({ ...normal, words: 2, peaksPerSec: 2 }, base); // half his peak rate
  assert.equal(r.paceRatio, 0.5);
  assert.equal(r.parts.pace, 0);
});

test('slow, paused, quiet reply drops to red band', () => {
  const r = scoreReply({ ...normal, latencyMs: 4200, wps: 1.2, pauseRatio: 0.5, loudness: 0.03 }, base);
  assert.equal(r.band, 'bad');
  assert.ok(r.score < 40, String(r.score));
});

test('moderately slow reply lands in the middle band', () => {
  const r = scoreReply({ ...normal, latencyMs: 3000, wps: 1.9 }, base);
  assert.equal(r.band, 'mid');
  // a very late answer alone is never 'no change'
  assert.equal(scoreReply({ ...normal, latencyMs: 5000 }, base).band, 'mid');
});

test('answered points: unclear, short, off-topic, re-asked', () => {
  assert.equal(answeredPoints({ words: 5, confidence: 0.9 }), 20);
  assert.equal(answeredPoints({ words: 5, confidence: 0.4 }), 5);
  assert.equal(answeredPoints({ words: 1, short: true }), 10);
  assert.equal(answeredPoints({ words: 3, onTopic: false }), 10);
  assert.equal(answeredPoints({ words: 5, confidence: 0.9, reasked: true }), 10);
  assert.equal(answeredPoints({ words: 0 }), 0);
  assert.equal(answeredPoints({ words: 5, confidence: null }), 20); // browser gave no confidence: no penalty
});

test('band edges', () => {
  assert.equal(band(75), 'steady');
  assert.equal(band(74), 'mid');
  assert.equal(band(40), 'mid');
  assert.equal(band(39), 'bad');
});

test('isUnclear: silence, empty, very low confidence', () => {
  assert.ok(isUnclear({ status: 'silence', transcript: '' }));
  assert.ok(isUnclear({ status: 'speech', transcript: '  ' }));
  assert.ok(isUnclear({ status: 'speech', transcript: 'हाँ', confidence: 0.2 }));
  assert.ok(!isUnclear({ status: 'speech', transcript: 'दाल रोटी', confidence: null }));
});

test('baseline from calibration answers, with defaults', () => {
  const b = computeBaseline([
    { latencyMs: 800, words: 6, wps: 2, pauseRatio: 0.1, loudness: 0.06, peaksPerSec: 4 },
    { latencyMs: 1200, words: 8, wps: 3, pauseRatio: 0.2, loudness: 0.1, peaksPerSec: 5 },
  ]);
  assert.equal(b.latencyMs, 1000);
  assert.equal(b.wps, 2.5);
  assert.equal(b.pauseRatio, 0.15);
  assert.equal(b.loudness, 0.08);
  assert.equal(b.samples, 2);
  const d = computeBaseline([]);
  assert.equal(d.wps, DEFAULT_BASELINE.wps);
  assert.equal(d.latencyMs, DEFAULT_BASELINE.latencyMs);
});

test('reasons are ordered by points lost and carry the slow-down factor', () => {
  const m = { ...normal, latencyMs: 3200 };
  const r = scoreReply(m, base);
  const rs = reasons(r, m);
  assert.equal(rs[0].key, 'slow');
  assert.equal(rs[0].x, 3.2);
});

test('breakdown text names every signal', () => {
  const m = { ...normal, latencyMs: 3900, wps: 1.6 };
  const t = breakdownText(scoreReply(m, base), m);
  assert.match(t, /latency 3\.9 s/);
  assert.match(t, /pace 64% of start/);
  assert.match(t, /answered: yes/);
  // unmeasured signals are left out, never printed as "-"
  const short = { ...normal, words: 1, peaksPerSec: null, loudness: null, pauseRatio: null };
  const t2 = breakdownText(scoreReply(short, base), short);
  assert.ok(!/pace|loudness|pauses| - /.test(t2), t2);
});

test('words per second guards tiny durations', () => {
  assert.equal(wordsPerSecond(2, 50), 5);
  assert.equal(wordsPerSecond(0, 1000), 0);
});
