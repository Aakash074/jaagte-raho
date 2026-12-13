// Plain-words check-in card and the alertness-meter copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { plainBreakdown } from '../public/lib/plain.js';
import { scoreReply } from '../public/lib/scoring.js';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const HTML = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const LANGS = ['en', 'hi', 'pa', 'ta', 'kn'];
const base = { latencyMs: 1000, wps: 2.5, peaksPerSec: 4, pauseRatio: 0.1, loudness: 0.08 };
const entry = (m) => { const r = scoreReply(m, base); return { ...m, ...r, parts: r.parts }; };
const normal = { latencyMs: 900, words: 7, wps: 2.6, peaksPerSec: 4, pauseRatio: 0.1, loudness: 0.08, confidence: 0.9, short: false, onTopic: true };

test('every new copy key exists, non-empty, in all four languages', () => {
  const keys = ['alertLabel', 'zoneBreak', 'zoneSlower', 'zoneNormal', 'outOf', 'howNormal', 'details', 'baselineN', 'checkins', 'routeTitle', 'sampleStop', 'close', 'yourBaseline', 'baselinePending', 'emptyList',
    'sig_latency', 'sig_pace', 'sig_pauses', 'sig_loudness', 'sig_answered',
    'st_normal', 'st_slower', 'st_muchSlower', 'st_morePauses', 'st_manyMorePauses', 'st_quieter', 'st_muchQuieter', 'st_notMeasured', 'st_yes', 'st_short', 'st_offTopic', 'st_unclear', 'st_noAnswer'];
  for (const l of LANGS) for (const k of keys) assert.ok(typeof D.ui[l][k] === 'string' && D.ui[l][k].trim(), `${l}.${k}`);
  for (const l of LANGS) assert.match(D.ui[l].baselineN, /\{n\}/, l);
  for (const l of LANGS) assert.match(D.ui[l].yourBaseline, /\{lat\}.*\{wps\}|\{wps\}.*\{lat\}/, l);
});

test('the meter is named in words, never as a speed', () => {
  assert.equal(D.ui.en.alertLabel, 'Alertness');
  assert.equal(D.ui.en.zoneBreak, 'Take a break');
  for (const l of LANGS) assert.ok(!/km\/h|speed ?o?meter/i.test(JSON.stringify(D.ui[l])), l);
});

test('a normal reply reads normal on every signal', () => {
  const rows = plainBreakdown(entry(normal));
  assert.deepEqual(rows.map((r) => r.status), ['normal', 'normal', 'normal', 'normal', 'yes']);
  assert.ok(rows.every((r) => r.tone === 'ok' && r.frac === 1));
});

test('a slow, paused, quiet, short reply reads in plain words with directions', () => {
  const rows = Object.fromEntries(plainBreakdown(entry({ ...normal, latencyMs: 4200, wps: 1.2, pauseRatio: 0.5, loudness: 0.03, words: 3, onTopic: false })).map((r) => [r.key, r]));
  assert.equal(rows.latency.status, 'muchSlower');
  assert.equal(rows.latency.dir, 'down');
  assert.equal(rows.pace.status, 'muchSlower');
  assert.equal(rows.pauses.status, 'manyMorePauses');
  assert.equal(rows.pauses.dir, 'up');
  assert.equal(rows.loudness.status, 'muchQuieter');
  assert.equal(rows.answered.status, 'offTopic');
});

test('unmeasured signals say so instead of a full or empty bar', () => {
  const rows = Object.fromEntries(plainBreakdown(entry({ ...normal, words: 1, short: true, peaksPerSec: null, loudness: null, pauseRatio: null })).map((r) => [r.key, r]));
  for (const k of ['pace', 'pauses', 'loudness']) { assert.equal(rows[k].status, 'notMeasured', k); assert.equal(rows[k].frac, null, k); }
  assert.equal(rows.answered.status, 'short');
});

test('a missed check-in reads "no answer"', () => {
  const rows = plainBreakdown({ missed: true, parts: { latency: 0, pace: 0, pauses: 0, loudness: 0, answered: 0 } });
  assert.equal(rows.find((r) => r.key === 'answered').status, 'noAnswer');
});

test('second person in the UI: no "his", "him" or "he answers"', () => {
  const ui = JSON.stringify(D.ui.en) + JSON.stringify(D.lines.en);
  const visible = HTML.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ');
  for (const text of [ui, visible]) assert.ok(!/\b(his|him|he)\b/i.test(text), 'gendered wording found');
});
