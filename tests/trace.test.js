import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { traceRows, verdict, replyTime } from '../public/lib/trace.js';

const base = { latencyMs: 1600, wps: 2.2 };
const t = (s) => `2026-12-13T02:00:${String(s).padStart(2, '0')}.000Z`;
const trip = {
  log: [
    { n: 1, kind: 'calibration', at: t(1), transcript: 'dal roti', latencyMs: 1500, missed: false, levelBefore: 'steady', levelAfter: 'steady', source: 'voice' },
    { n: 2, kind: 'calibration', at: t(2), transcript: 'road is clear', latencyMs: 1700, missed: false, levelBefore: 'steady', levelAfter: 'steady', source: 'voice' },
    { n: 3, kind: 'check-in', at: t(3), transcript: 'trucks', latencyMs: 3400, baseline: base, latencyRatio: 2.13, band: 'mid', score: 55, levelBefore: 'steady', levelAfter: 'amber', missed: false, source: 'voice' },
    { n: 4, kind: 'check-in', at: t(4), transcript: 'hmm road', latencyMs: 4000, baseline: base, latencyRatio: 2.5, band: 'mid', score: 50, reasked: true, levelBefore: 'amber', levelAfter: 'red', missed: false, source: 'voice' },
    { n: 5, kind: 'check-in', at: t(5), transcript: '', latencyMs: null, band: 'bad', score: 0, levelBefore: 'red', levelAfter: 'red', missed: true },
  ],
  events: [
    { at: t(6), type: 'alarm-reply', heard: 'neend aa rahi hai', kept: true, source: 'voice' },
    { at: t(7), type: 'alarm-cancelled', heard: 'haan bhai main theek hoon', afterMs: 9200, source: 'voice' },
    { at: t(0), type: 'trip-start' },
  ],
};

test('the trace reads the existing log and events, newest first, at most 5 rows', () => {
  const rows = traceRows(trip);
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.map((r) => r.at), [t(7), t(6), t(5), t(4), t(3)]);
  const [cancel, kept, miss, red, amber] = rows;
  assert.equal(cancel.heard, 'haan bhai main theek hoon');
  assert.match(cancel.action, /alarm off after 9 s/);
  assert.match(kept.rule, /not OK never cancels/);
  assert.equal(miss.heard, null);
  assert.match(miss.rule, /no answer by 8 s → asked again louder; none by 16 s → alarm/);
  assert.equal(miss.action, 'alarm');
  assert.match(red.rule, /no clear answer by 8 s → asked again louder/);
  assert.match(red.rule, /2 slower answers in a row → red/);
  assert.match(amber.rule, /answer slower than usual \+1\.8 s/);
  assert.match(amber.rule, /1 slower answer → amber/);
  assert.match(amber.readAs, /slower than usual · 55\/100/);
  assert.equal(verdict(rows), `${cancel.readAs} → ${cancel.action}`);
  assert.equal(traceRows(trip, { limit: 10 }).filter((r) => /start-of-trip answer/.test(r.readAs)).length, 2);
});

test('reply time: per-reply latency vs the usual, and typed answers are not timed', () => {
  assert.equal(replyTime({ latencyMs: 2400, baseline: base }), 'answered in 2.4 s · your usual 1.6 s');
  assert.equal(replyTime({ latencyMs: null, typed: true }), 'typed: not timed');
  assert.equal(replyTime({ missed: true }), 'no answer');
  const typedRow = traceRows({ log: [{ kind: 'check-in', at: t(1), transcript: 'road is clear', typed: true, source: 'typed', latencyMs: null, baseline: base, band: 'steady', score: 100, levelBefore: 'steady', levelAfter: 'steady' }], events: [] })[0];
  assert.equal(typedRow.source, 'typed');
  assert.match(typedRow.rule, /typed: not timed/);
});

test('plain words only, display only', () => {
  const src = readFileSync(new URL('../public/lib/trace.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\bNLU\b|\bintent classifier\b|\bAI\b/);
  assert.doesNotMatch(src, /import /); // reads data only; it cannot call any decision code
  assert.deepEqual(traceRows(null), []);
  assert.match(verdict([]), /Nothing decided yet/);
});

test('every check-in row carries its own reply time vs the usual (the per-reply latency counter)', () => {
  const rows = traceRows(trip, { limit: 10 });
  const amber = rows.find((r) => r.at === t(3));
  assert.equal(amber.reply, 'answered in 3.4 s · your usual 1.6 s');
  assert.equal(rows.find((r) => r.at === t(5)).reply, 'no answer');
  assert.equal(rows.find((r) => r.at === t(1)).reply, 'answered in 1.5 s');
  assert.equal(rows.find((r) => r.at === t(7)).reply, undefined); // event rows have none
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /\['Reply', r\.reply, 'reply'\]/);
});
