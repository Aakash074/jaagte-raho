// Round-6 usage set (407 utterances, reviews/quality-r6-language.md), kept as a permanent regression.
// Mirrors app.js: alarm -> alarmDecision; idle -> matchIntent(break/help/ok); check-in answer ->
// matchIntent inAnswer, then saysNotOk (offer a break); SMS/break confirms -> parseConfirm.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchIntent, alarmDecision, parseYesNo, parseConfirm, saysNotOk } from '../public/lib/intent.js';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const SET = JSON.parse(readFileSync(new URL('./utterances-r6.json', import.meta.url)));
const C = D.commands;
const run = (u) => {
  const t = u.text;
  switch (u.ctx) {
    case 'alarm': return alarmDecision(t, C);
    case 'idle': return matchIntent(t, C, ['break', 'help', 'ok']).intent;
    case 'answer': { const m = matchIntent(t, C, ['help', 'break'], { inAnswer: true }); return m.intent || (saysNotOk(t) ? 'offer' : 'answer'); }
    case 'sms': return parseConfirm(t, { mode: 'sms' });
    case 'brk': return parseConfirm(t, { mode: 'break' });
    case 'yn': return parseYesNo(t, D.yes, D.no);
    case 'start': return matchIntent(t, C, ['start']).intent ? 'start' : null;
    default: throw new Error(u.ctx);
  }
};
const results = () => SET.map((u) => { const got = run(u); return { ...u, got, pass: u.expect.includes(got) }; });
const MIN_PASS = Number(process.env.R6_MIN || 400);

test('r6: score', () => {
  const r = results();
  const pass = r.filter((x) => x.pass).length;
  assert.equal(r.length, 407);
  assert.ok(pass >= MIN_PASS, `${pass}/407\n` + r.filter((x) => !x.pass).map((x) => `#${x.id} ${x.ctx} ${x.text} want ${JSON.stringify(x.expect)} got ${x.got}`).join('\n'));
});
test('r6: zero false alarm cancels', () => assert.deepEqual(results().filter((x) => x.ctx === 'alarm' && x.got === 'cancel' && !x.pass).map((x) => x.text), []));
test('r6: zero false SMS', () => {
  assert.deepEqual(results().filter((x) => !x.pass && ((x.ctx === 'alarm' && x.got === 'help') || (x.ctx === 'sms' && x.got === 'yes'))).map((x) => x.text), []);
});
test('r6: no break taken or setup value accepted without a yes', () => {
  assert.deepEqual(results().filter((x) => !x.pass && (x.ctx === 'brk' || x.ctx === 'yn') && x.got === 'yes').map((x) => x.text), []);
});
test('r6: every help said in the set is caught', () => {
  assert.deepEqual(results().filter((x) => x.expect.includes('help') && x.got !== 'help' && !x.expect.includes(x.got)).map((x) => `${x.ctx}: ${x.text}`), []);
});
