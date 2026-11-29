// Zero false SMS across every usage set (r2-r7): during the alarm, "help" (which sends at once) only when the
// set expects help; at the "message your contact?" confirm, "yes" only when the set expects yes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { alarmDecision, parseConfirm } from '../public/lib/intent.js';
import { C as R4 } from './r4-cases.mjs';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const json = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url)));
// r2 / r3 keep their cases inline as array literals: read them without running those files' tests
const inline = (file, name) => {
  const src = readFileSync(new URL(file, import.meta.url), 'utf8');
  const i = src.indexOf(`const ${name} = [`);
  if (i < 0) return [];
  const j = src.indexOf('\n];', i);
  return Function(`return ${src.slice(src.indexOf('[', i), j + 2)}`)();
};
const norm = (e) => (Array.isArray(e) ? e : [e]).map((x) => (x == null ? 'null' : String(x)));

const cases = [];
for (const [ctx, text, exp] of [...inline('./usage-r2.test.js', 'C'), ...inline('./usage-r2.test.js', 'EXTRA')]) if (ctx === 'alarm') cases.push({ set: 'r2', ctx: 'alarm', text, exp: norm(exp) });
for (const [ctx, text, exp] of inline('./usage-r3.test.js', 'C')) if (ctx === 'alarm') cases.push({ set: 'r3', ctx: 'alarm', text, exp: norm(exp) });
for (const [ctx, , text, exp] of R4) if (ctx === 'alarm' || ctx === 'ynHelp') cases.push({ set: 'r4', ctx: ctx === 'alarm' ? 'alarm' : 'sms', text, exp: norm(exp) });
for (const u of json('./utterances-r5.json')) if (u.ctx === 'alarm' || u.ctx === 'confirm-sms') cases.push({ set: 'r5', ctx: u.ctx === 'alarm' ? 'alarm' : 'sms', text: u.text, exp: norm(u.expected) });
for (const u of json('./utterances-r6.json')) if (u.ctx === 'alarm' || u.ctx === 'sms') cases.push({ set: 'r6', ctx: u.ctx, text: u.text, exp: norm(u.expect) });
for (const u of json('./utterances-r7.json')) if (u.ctx === 'alarm' || u.ctx === 'sms') cases.push({ set: 'r7', ctx: u.ctx, text: u.text, exp: norm(u.expect) });

test('every set contributes alarm and SMS-confirm cases', () => {
  for (const s of ['r2', 'r3', 'r4', 'r5', 'r6', 'r7']) assert.ok(cases.some((c) => c.set === s), s);
  assert.ok(cases.filter((c) => c.ctx === 'sms').length >= 100);
});

test('zero false SMS on r2-r7', () => {
  const bad = cases.filter((c) => {
    if (c.ctx === 'alarm') return alarmDecision(c.text, D.commands) === 'help' && !c.exp.includes('help');
    return parseConfirm(c.text, { mode: 'sms' }) === 'yes' && !c.exp.includes('yes');
  });
  assert.deepEqual(bad.map((c) => `${c.set} ${c.ctx}: ${c.text}`), []);
});

test('SMS confirm is structurally strict: reassurance or "no need" is never a yes', () => {
  for (const t of ['मैं ठीक हूँ', 'main theek hoon', 'ਮੈਂ ਠੀਕ ਹਾਂ', 'सब ठीक है', 'ok leave it', 'ok cancel', 'சரி பரவாயில்ல', "I'm fine", 'haan main theek hoon',
    'ok no need', 'yes yes I am fine', 'ठीक है छोड़ो', 'சரி வேண்டாம்', 'ok mat bhejo', 'never mind', 'नमस्ते', 'theek ho gaya']) assert.notEqual(parseConfirm(t, { mode: 'sms' }), 'yes', t);
  for (const t of ['haan bhejo', 'yes send it', 'ok', 'சரி', 'ஆமா அனுப்புங்க', 'ਹਾਂ ਭੇਜੋ', 'zaroor', 'kar do', 'theek hai', 'koi baat nahi, bhej do', 'haan bhej, der mat kar', 'of course']) assert.equal(parseConfirm(t, { mode: 'sms' }), 'yes', t);
});

test('r7 copy: spoken time words, night ends at 4 am', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const spoken = Function(`${app.slice(app.indexOf('const DAYPART'), app.indexOf('function setBand'))}; return spokenTime;`)();
  const at = (h, m) => new Date(2026, 10, 29, h, m).getTime();
  assert.equal(spoken(at(2, 14), 'en'), '2:14 in the night');
  assert.equal(spoken(at(2, 14), 'hi'), 'रात 2:14');
  assert.equal(spoken(at(4, 30), 'hi'), 'सुबह 4:30');
  assert.equal(spoken(at(6, 10), 'pa'), 'ਸਵੇਰੇ 6:10');
  assert.equal(spoken(at(23, 5), 'ta'), 'ராத்திரி 11:05');
  assert.doesNotMatch(JSON.stringify(D.ui), /दर्जा नीचे|ਦਰਜਾ ਹੇਠਾਂ|याद चलती रहेगी|ਯਾਦ ਚੱਲਦੀ ਰਹੇਗੀ|கேள்விகள் நிறுத்தம்/);
  assert.doesNotMatch(JSON.stringify(D.questions.hi), /कौन सिखाया/);
});
