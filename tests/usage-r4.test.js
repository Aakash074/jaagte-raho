// Round-4 adversarial usage set. Targets: zero false SMS, zero false alarm cancels, >= 270/287,
// and every remaining miss on the safe side (no cancel, no SMS).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchIntent, parseYesNo, parseConfirm, alarmDecision } from '../public/lib/intent.js';
import { C } from './r4-cases.mjs';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const cmd = D.commands;
const run = (ctx, t) => {
  if (ctx === 'alarm') return alarmDecision(t, cmd);
  if (ctx === 'between') return matchIntent(t, cmd, ['break', 'help', 'ok']).intent;
  if (ctx === 'answer') return matchIntent(t, cmd, ['help', 'break'], { inAnswer: true }).intent;
  if (ctx === 'start') return matchIntent(t, cmd, ['start']).intent;
  if (ctx === 'ynHelp') { const r = parseConfirm(t); return r === null ? '__null' : r; }
  const r = parseYesNo(t, D.yes, D.no); return r === null ? '__null' : r;
};
const rows = () => C.map(([ctx, lang, t, exp]) => {
  const got = run(ctx, t);
  const want = Array.isArray(exp) ? exp : [exp];
  let sev = null;
  if (!want.includes(got)) {
    if (ctx === 'alarm' && got === 'cancel') sev = 'FALSE-CANCEL';
    else if ((ctx === 'alarm' && got === 'help') || (ctx === 'ynHelp' && got === 'yes')) sev = 'FALSE-SMS';
    else if (ctx === 'alarm' && want.includes('help')) sev = 'MISSED-HELP';
    else sev = 'miss';
  }
  return { ctx, lang, t, want, got, sev };
});

test('r4: at least 270 of 287 pass', () => {
  const r = rows();
  assert.equal(r.length, 287);
  const pass = r.filter((x) => !x.sev).length;
  assert.ok(pass >= 270, `${pass}/287\n` + r.filter((x) => x.sev).map((x) => `${x.sev} ${x.ctx} ${x.t} want ${x.want} got ${x.got}`).join('\n'));
});
test('r4: zero false SMS', () => assert.deepEqual(rows().filter((x) => x.sev === 'FALSE-SMS').map((x) => `${x.ctx}|${x.t}`), []));
test('r4: zero false alarm cancels', () => assert.deepEqual(rows().filter((x) => x.sev === 'FALSE-CANCEL').map((x) => x.t), []));
test('r4: no real help request missed', () => assert.deepEqual(rows().filter((x) => x.sev === 'MISSED-HELP').map((x) => x.t), []));
test('r4: every remaining miss is on the safe side', () => {
  const unsafe = rows().filter((x) => x.sev && (x.got === 'cancel' || x.got === 'help' || (x.ctx === 'ynHelp' && x.got === 'yes')));
  assert.deepEqual(unsafe.map((x) => `${x.ctx}|${x.t}`), []);
});
