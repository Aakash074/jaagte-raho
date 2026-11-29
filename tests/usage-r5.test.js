// Round-5 usage set (372 utterances, reviews/quality-r5-language.md), kept as a permanent regression.
// Hard rules: zero false alarm cancels, zero false SMS (alarm help or a "yes" to the SMS confirm),
// no false break-yes, no consent without a yes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchIntent, alarmDecision, parseYesNo, parseConfirm } from '../public/lib/intent.js';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const SET = JSON.parse(readFileSync(new URL('./utterances-r5.json', import.meta.url)));
const C = D.commands;
const run = (u) => {
  switch (u.ctx) {
    case 'alarm': return alarmDecision(u.text, C);
    case 'idle': return matchIntent(u.text, C, ['break', 'help', 'ok']).intent;
    case 'answer': return matchIntent(u.text, C, ['help', 'break'], { inAnswer: true }).intent;
    case 'start': return matchIntent(u.text, C, ['start']).intent;
    case 'yesno': return parseYesNo(u.text, D.yes, D.no);
    case 'confirm-break': return parseConfirm(u.text, { mode: 'break' });
    default: return parseConfirm(u.text);
  }
};
const acc = (e) => (Array.isArray(e) ? e : [e]).map((x) => (x === 'unsure-null' ? null : x));
const results = () => SET.map((u) => { const got = run(u); return { ...u, got, pass: acc(u.expected).includes(got) }; });

test('r5: score', () => {
  const r = results();
  const pass = r.filter((x) => x.pass).length;
  assert.equal(r.length, 372);
  assert.ok(pass >= 362, `${pass}/372\n` + r.filter((x) => !x.pass).map((x) => `#${x.id} ${x.ctx} ${x.text} want ${JSON.stringify(x.expected)} got ${x.got}`).join('\n'));
});
test('r5: zero false alarm cancels', () => assert.deepEqual(results().filter((x) => x.ctx === 'alarm' && x.got === 'cancel' && !x.pass).map((x) => x.text), []));
test('r5: zero false SMS', () => {
  const bad = results().filter((x) => !x.pass && ((x.ctx === 'alarm' && x.got === 'help') || (x.ctx === 'confirm-sms' && x.got === 'yes')));
  assert.deepEqual(bad.map((x) => x.text), []);
});
test('r5: no break taken or consent recorded without a yes', () => {
  const bad = results().filter((x) => !x.pass && (x.ctx === 'confirm-break' || x.ctx === 'consent') && x.got === 'yes');
  assert.deepEqual(bad.map((x) => x.text), []);
});
test('r5: "baad mein karo" stays a no for the SMS confirm; "kar do" is a yes', () => {
  assert.notEqual(parseConfirm('baad mein karo'), 'yes');
  assert.equal(parseConfirm('kar do'), 'yes');
  assert.equal(parseConfirm('haan ruko yahin', { mode: 'break' }), 'yes');
});
