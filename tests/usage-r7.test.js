// Round-7 usage set (430 utterances, reviews/quality-r7-language.md), kept as a permanent regression.
// Expectations are strings ("null" = no action). Mirrors app.js and the reviewer's runner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchIntent, alarmDecision, parseYesNo, parseConfirm, saysNotOk } from '../public/lib/intent.js';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const SET = JSON.parse(readFileSync(new URL('./utterances-r7.json', import.meta.url)));
const C = D.commands;
const HMM = new Set(['hmm', 'hm', 'hmmm', 'हम्म', 'ஹான்']);
const run = (u) => {
  const t = u.text;
  switch (u.ctx) {
    case 'alarm': return String(alarmDecision(t, C));
    case 'idle': return String(matchIntent(t, C, ['break', 'help', 'ok']).intent);
    case 'start': return String(matchIntent(t, C, ['start']).intent);
    case 'answer': { const m = matchIntent(t, C, ['help', 'break'], { inAnswer: true }); if (m.intent) return m.intent; return saysNotOk(t) ? 'sleepy' : 'answer'; }
    case 'sms': return String(parseConfirm(t, { mode: 'sms' }));
    case 'brk': return String(parseConfirm(t, { mode: 'break' }));
    case 'yn': return String(parseYesNo(t, D.yes.filter((w) => !HMM.has(w)), D.no));
    default: throw new Error(u.ctx);
  }
};
export const resultsR7 = () => SET.map((u) => { const got = run(u); return { ...u, got, pass: u.expect.includes(got) }; });
const MIN_PASS = Number(process.env.R7_MIN || 420);

test('r7: score', () => {
  const r = resultsR7();
  const pass = r.filter((x) => x.pass).length;
  assert.equal(r.length, 430);
  assert.ok(pass >= MIN_PASS, `${pass}/430\n` + r.filter((x) => !x.pass).map((x) => `#${x.id} ${x.ctx} ${x.text} want ${JSON.stringify(x.expect)} got ${x.got}`).join('\n'));
});
test('r7: zero false alarm cancels', () => assert.deepEqual(resultsR7().filter((x) => x.ctx === 'alarm' && x.got === 'cancel' && !x.pass).map((x) => x.text), []));
test('r7: zero false SMS (alarm help or SMS-confirm yes that was not meant)', () => {
  assert.deepEqual(resultsR7().filter((x) => !x.pass && ((x.ctx === 'alarm' && x.got === 'help') || (x.ctx === 'sms' && x.got === 'yes'))).map((x) => x.text), []);
});
test('r7: no break taken or setup value accepted without a yes', () => {
  assert.deepEqual(resultsR7().filter((x) => !x.pass && (x.ctx === 'brk' || x.ctx === 'yn') && x.got === 'yes').map((x) => x.text), []);
});
