import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { timings } from '../public/lib/schedule.js';
import { ladderNodes, ladderState, cursorText, STEPS } from '../public/lib/ladder.js';

const states = (r) => r.nodes.map((n) => n.state).join(',');

test('ladder nodes come from timings(): demo SMS at 30 s, real at 46 s, re-ask 8 s and alarm 16 s in both', () => {
  assert.deepEqual(ladderNodes(timings(true)).map((n) => n.at), [0, 8000, 16000, 30000]);
  assert.deepEqual(ladderNodes(timings(false)).map((n) => n.at), [0, 8000, 16000, 46000]);
  assert.deepEqual(ladderNodes(timings(true)).map((n) => n.key), STEPS);
});

for (const demo of [true, false]) {
  const t = timings(demo);
  const q = 1_000_000;
  test(`ladder walks question -> re-ask -> alarm -> SMS on the scheduler's own timestamps (${demo ? 'demo' : 'real'})`, () => {
    let r = ladderState({ now: q + 3000, askedAt: q }, t);
    assert.equal(r.stage, 'ask'); assert.equal(r.elapsedMs, 3000);
    assert.equal(states(r), 'current,next,todo,todo');
    assert.ok(Math.abs(r.frac - 3000 / t.escalateAt) < 1e-9);
    // no re-ask yet: the cursor waits at 8 s instead of running ahead of the scheduler
    r = ladderState({ now: q + 9000, askedAt: q }, t);
    assert.equal(r.stage, 'ask'); assert.equal(r.elapsedMs, 8000);
    r = ladderState({ now: q + 10_000, askedAt: q, reaskAt: q + 8100 }, t);
    assert.equal(r.stage, 'reask'); assert.equal(r.elapsedMs, 10_000);
    assert.equal(states(r), 'done,current,next,todo');
    // alarm raised 17.5 s after the question: the clock is the alarm's, so the SMS node lines up with escalateAt
    const since = q + 17_500;
    const alarm = { since, escalateAt: since + (t.escalateAt - t.alarmAt), escalated: false, reason: 'no-answer' };
    r = ladderState({ now: since + 3000, askedAt: q, reaskAt: q + 8100, alarm }, t);
    assert.equal(r.stage, 'alarm'); assert.equal(r.elapsedMs, t.alarmAt + 3000);
    assert.equal(states(r), 'done,done,current,next');
    r = ladderState({ now: alarm.escalateAt - 1, alarm }, t);
    assert.equal(r.stage, 'alarm'); assert.ok(r.frac < 1);
    r = ladderState({ now: alarm.escalateAt, alarm }, t);
    assert.equal(r.stage, 'sms'); assert.equal(r.frac, 1);
    assert.equal(states(r), 'done,done,done,current');
    // "help" during the alarm sends the SMS early: escalated wins over the clock
    r = ladderState({ now: since + 2000, alarm: { ...alarm, escalated: true } }, t);
    assert.equal(r.stage, 'sms');
  });
}

test('idle (no question open, no alarm): nothing lit, no cursor', () => {
  const r = ladderState({ now: 5 }, timings(true));
  assert.equal(r.stage, null); assert.equal(r.elapsedMs, null); assert.equal(r.frac, 0);
  assert.equal(states(r), 'todo,todo,todo,todo');
  assert.equal(cursorText(null), '');
  assert.equal(cursorText(19_000), '19.0 s');
});

test('an alarm from slow answers marks the re-ask as skipped, not done', () => {
  const t = timings(true);
  const alarm = { since: 100, escalateAt: 100 + 14_000, escalated: false, reason: 'red-level' };
  assert.equal(states(ladderState({ now: 200, alarm }, t)), 'done,skipped,current,next');
});

test('the ladder module owns no timer and the app drives it from the existing tick', () => {
  const src = readFileSync(new URL('../public/lib/ladder.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /setTimeout|setInterval|requestAnimationFrame|Date\.now/);
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const tick = app.slice(app.indexOf('function renderTick()'), app.indexOf('// Mic level drives'));
  assert.match(tick, /renderLadder\(now\)/);
});
