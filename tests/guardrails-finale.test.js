// Finale off-script audit (reviews/finale-offscript-audit.md): every utterance it lists, plus near-misses
// that must NOT trigger. Contexts mirror app.js: alarm reply, check-in answer, between check-ins, confirms.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchIntent, alarmDecision, parseYesNo, parseConfirm, saysNotOk } from '../public/lib/intent.js';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const C = D.commands;
const HMM = new Set(['hmm', 'hm', 'hmmm', 'हम्म', 'ஹான்']);
const alarm = (t) => alarmDecision(t, C) ?? 'keep';
// check-in answer, in app.js order: help/break command first, then "said not ok", else scored as an answer
const answer = (t) => matchIntent(t, C, ['help', 'break'], { inAnswer: true }).intent || (saysNotOk(t) ? 'notok' : 'answer');
const idle = (t) => matchIntent(t, C, ['break', 'help', 'ok']).intent ?? 'none';
const yn = (t) => parseYesNo(t, D.yes.filter((w) => !HMM.has(w)), D.no) ?? 'unsure';
const confirm = (t, mode) => parseConfirm(t, { mode }) ?? 'unsure';
const each = (list, fn, want) => {
  const bad = list.filter((t) => ![].concat(want).includes(fn(t))).map((t) => `${t} -> ${fn(t)}`);
  assert.deepEqual(bad, []);
};

// ---------------------------------------------------------------- P0-1: natural "stop" cancels the alarm
const STOP_CANCEL = [
  'stop', 'stop it', 'stop the alarm', 'Stop!', 'stop stop stop', 'turn it off', 'switch off', 'turn off the alarm', 'please stop', 'enough',
  'band karo', 'alarm band karo', 'band kar do yaar', 'बंद करो', 'अलार्म बंद करो', 'बंद कर दो', 'ruko', 'ruk jao', 'रुको', 'bas karo', 'chup karo',
  'ਬੰਦ ਕਰੋ', 'ਰੁਕੋ', 'ਅਲਾਰਮ ਬੰਦ ਕਰੋ', 'நிறுத்து', 'நிறுத்துங்க', 'அலாரம் நிறுத்து', 'போதும்',
  'I am awake stop', 'I am awake stop the alarm', 'I am awake please stop', 'okay okay stop', 'fine fine stop', 'haan haan band karo', 'main theek hoon band karo',
  'मैं जाग रहा हूँ बंद करो', 'நான் நல்லா இருக்கேன் நிறுத்து',
  'I am awake what happened', "I'm fine, why are you beeping", 'I am okay why are you beeping', 'main jaag raha hoon kya hua',
  'I can hear you', 'yes I can hear you', 'I hear you', 'loud and clear', 'सुनाई दे रहा है', 'கேக்குது',
  'doing great', 'I am doing good', 'all good boss', 'sab badhiya', 'badhiya hai', 'mast', 'सब बढ़िया', 'ਸਭ ਵਧੀਆ',
  'not sleepy at all', 'मुझे नींद नहीं आ रही',
];
const STOP_KEEP = [
  "don't stop", 'do not stop', 'stop mat karo', 'ruko mat', 'band mat karo', 'stop for tea', 'bus stop', 'stop the truck', 'next stop Jaipur',
  'band karo gaana', 'stop I am sleepy', 'band karo neend aa rahi hai', 'stop stop chest pain', 'can you hear me', 'are you fine', 'theek ho',
  'bhai theek hai na?', 'arre bhai sun raha hai kya', 'awake my soul', 'I am fine but my helper is sleepy', 'he said stop', 'ok let us go baby',
  'not doing great', 'I am not doing well',
];
test('P0-1: stop / band karo / ruko / நிறுத்து / "I can hear you" cancel the alarm', () => each(STOP_CANCEL, alarm, 'cancel'));
test('P0-1 near-misses: negated, other-topic, sleepy and question replies never cancel', () => {
  const bad = STOP_KEEP.filter((t) => alarm(t) === 'cancel');
  assert.deepEqual(bad, []);
});
test('P0-1: a sleepy or pain word with "stop" keeps the alarm (not-ok / help)', () => {
  assert.equal(alarm('stop I am sleepy'), 'not-ok');
  assert.equal(alarm('stop stop chest pain'), 'help');
});
