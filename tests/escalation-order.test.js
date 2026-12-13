import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { timings } from '../public/lib/schedule.js';
import { smsDue, cabDue, CAB_LEAD_MS, CAB_GRACE_MS } from '../public/lib/ladder.js';

const lines = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url))).lines;
const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

for (const demo of [true, false]) {
  const t = timings(demo);
  test(`escalation order (${demo ? 'demo' : 'real'}): alarm -> cab call-out -> SMS, SMS at most ${CAB_GRACE_MS / 1000} s late`, () => {
    const since = 1_000_000;
    const a = { since, escalateAt: since + (t.escalateAt - t.alarmAt), escalated: false };
    a.cabAt = a.escalateAt - CAB_LEAD_MS;
    assert.ok(a.cabAt > since, 'call-out comes after the alarm starts');
    assert.equal(cabDue(a, a.cabAt - 1), false);
    assert.equal(cabDue(a, a.cabAt), true);
    // call-out not spoken yet: the SMS waits ...
    assert.equal(smsDue(a, a.escalateAt), false);
    // ... but silence always escalates: never later than the grace
    assert.equal(smsDue(a, a.escalateAt + CAB_GRACE_MS), true);
    a.cabSaid = a.cabAt + 2500;
    assert.equal(cabDue(a, a.escalateAt), false);
    assert.equal(smsDue(a, a.escalateAt - 1), false);
    assert.equal(smsDue(a, a.escalateAt), true, 'SMS on its usual time once the call-out was spoken');
    a.escalated = true;
    assert.equal(smsDue(a, a.escalateAt + 1), false);
  });
}

test('an alarm saved before the call-out step keeps its SMS time', () => {
  assert.equal(smsDue({ escalateAt: 10, escalated: false }, 10), true);
});

test('cab call-out line in all 5 languages, never a retired descriptor; Hindi says भैया, ड्राइवर को जगाओ', () => {
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) {
    assert.ok(lines[l].cabCallout, l);
    assert.ok(!lines[l].cabCallout.toLowerCase().includes(Buffer.from('Y28tZHJpdmVy', 'base64').toString()), l);
  }
  assert.equal(lines.hi.cabCallout, 'भैया, ड्राइवर को जगाओ!');
});

test('app.js: vibrate is guarded on the re-ask, and both SMS paths use smsDue', () => {
  assert.match(app, /try \{ navigator\.vibrate\?\.\(/);
  assert.equal((app.match(/smsDue\(a, /g) || []).length, 2);
  assert.doesNotMatch(app, /now >= a\.escalateAt\) \{ a\.escalated = true/);
});
