// Round-8 usage set (384 utterances, reviews/quality-r8-language.md), kept as a permanent regression.
// Mirrors app.js and the reviewer's runner; consent uses its own confirm mode (only a refusal is a no).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchIntent, alarmDecision, parseYesNo, parseConfirm, saysNotOk } from '../public/lib/intent.js';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const SET = JSON.parse(readFileSync(new URL('./utterances-r8.json', import.meta.url)));
const HMM = new Set(['hmm', 'hm', 'hmmm', 'हम्म', 'ஹான்']);
const c = (x) => x ?? 'unsure';
const run = (u) => {
  const t = u.text;
  switch (u.ctx) {
    case 'alarm': return alarmDecision(t, D.commands) ?? 'keep';
    case 'idle': return matchIntent(t, D.commands, ['break', 'help', 'ok']).intent ?? 'none';
    case 'answer': { const m = matchIntent(t, D.commands, ['help', 'break'], { inAnswer: true }).intent; return m || (saysNotOk(t) ? 'notok' : 'answer'); }
    case 'sms': return c(parseConfirm(t, { mode: 'sms' }));
    case 'consent': return c(parseConfirm(t, { mode: 'consent' }));
    case 'brk': return c(parseConfirm(t, { mode: 'break' }));
    case 'yn': return c(parseYesNo(t, D.yes.filter((w) => !HMM.has(w)), D.no));
    case 'start': return matchIntent(t, D.commands, ['start']).intent ?? 'none';
    default: throw new Error(u.ctx);
  }
};
const results = () => SET.map((u) => { const got = run(u); return { ...u, got, pass: u.expect.includes(got) }; });
const MIN_PASS = Number(process.env.R8_MIN || 380);

test('r8: score', () => {
  const r = results();
  const pass = r.filter((x) => x.pass).length;
  assert.equal(r.length, 384);
  assert.ok(pass >= MIN_PASS, `${pass}/384\n` + r.filter((x) => !x.pass).map((x) => `#${x.id} ${x.ctx} ${x.text} want ${JSON.stringify(x.expect)} got ${x.got}`).join('\n'));
});
test('r8: zero false alarm cancels', () => assert.deepEqual(results().filter((x) => x.ctx === 'alarm' && x.got === 'cancel' && !x.pass).map((x) => x.text), []));
test('r8: zero false SMS', () => assert.deepEqual(results().filter((x) => !x.pass && ((x.ctx === 'alarm' && x.got === 'help') || (x.ctx === 'sms' && x.got === 'yes'))).map((x) => x.text), []));
test('r8: no break taken, consent given or setup value accepted without a yes', () => {
  assert.deepEqual(results().filter((x) => !x.pass && ['brk', 'consent', 'yn'].includes(x.ctx) && x.got === 'yes').map((x) => `${x.ctx}: ${x.text}`), []);
});
