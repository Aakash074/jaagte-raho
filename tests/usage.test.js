// The 44 usage cases from the language review (quality round 1), plus guards it asked for.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchIntent, parseYesNo, hasNegation } from '../public/lib/intent.js';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const yn = (t) => parseYesNo(t, D.yes, D.no);
// alarm context: ok + alarm-only ok list + help; okAlarm counts as ok
const alarm = (t) => { const i = matchIntent(t, D.commands, ['ok', 'okAlarm', 'help']).intent; return i === 'okAlarm' ? 'ok' : i; };
const answer = (t) => matchIntent(t, D.commands, ['help', 'break'], { inAnswer: true }).intent;
const idle = (t) => matchIntent(t, D.commands, ['break', 'help', 'ok']).intent;
const start = (t) => matchIntent(t, D.commands, ['start']).intent;

const CASES = [
  ['yn', 'हां ना', 'yes'], ['yn', 'ठीक है ना', 'yes'], ['yn', 'नहीं नहीं ठीक है', 'yes'], ['yn', 'कोई बात नहीं', 'yes'],
  ['yn', 'thik hai', 'yes'], ['yn', 'hmm', 'yes'], ['yn', 'चलेगा', 'yes'], ['yn', 'correct', 'yes'], ['yn', 'ਆਹੋ', 'yes'],
  ['yn', 'சரிங்க', 'yes'], ['yn', 'ஆமாங்க', 'yes'], ['yn', 'வேணாம்', 'no'], ['yn', 'कोन्या', 'no'], ['yn', 'नहीं', 'no'],
  ['yn', 'ना जी', 'no'], ['yn', 'गलत है', 'no'], ['yn', 'wrong', 'no'],
  ['alarm', 'ठीक है', 'ok'], ['alarm', 'theek hai', 'ok'], ['alarm', 'jaag raha hu', 'ok'], ['alarm', 'मैं ठीक सूं', 'ok'],
  ['alarm', 'हम ठीक बानी', 'ok'], ['alarm', 'ਠੀਕ ਆਂ', 'ok'], ['alarm', 'नहीं ठीक नहीं हूँ', null],
  ['alarm', 'main theek nahi hoon', null], ['alarm', 'जाग नहीं पा रहा हूँ', null],
  ['answer', 'हेल्पर रखते हैं साथ में', null], ['answer', 'helper ne sikhaya tha', null], ['answer', 'सेठ बहुत मदद करते हैं', null],
  ['answer', 'मदद करो', 'help'], ['idle', 'emergency', 'help'], ['idle', 'घर फ़ोन करो', 'help'],
  ['idle', 'चाय पीनी है', 'break'], ['idle', 'ब्रेक लेना है', 'break'], ['idle', 'चाय ब्रेक नहीं', null], ['idle', 'ਚਾਹ ਪੀਣੀ ਆ', 'break'],
  ['idle', 'டீ குடிக்கணும்', 'break'], ['idle', 'ब्रेक फ़ेल हो गया था', null], ['idle', 'घाट पे ब्रेक लगाया', null],
  ['idle', 'ब्रेक लेते हैं', 'break'], ['start', 'शुरू करो', 'start'], ['start', 'चलिए', 'start'], ['start', 'start', 'start'],
  ['start', 'निकलते हैं', 'start'],
];
const RUN = { yn, alarm, answer, idle, start };

test('44 usage cases from the language review', () => {
  assert.equal(CASES.length, 44);
  const fails = CASES.filter(([g, t, want]) => RUN[g](t) !== want).map(([g, t, want]) => `[${g}] ${t}: got ${RUN[g](t)}, want ${want}`);
  assert.deepEqual(fails, []);
});

test('whole words only: helper / हेल्पर / madadgaar never send help, even outside a check-in', () => {
  for (const t of ['मेरा हेल्पर आज छुट्टी पे है', 'khalasi aur helper dono', 'madadgaar aadmi hai', 'हेल्पर']) assert.equal(idle(t), null, t);
  assert.equal(idle('मदद'), 'help');
  assert.equal(idle('help'), 'help');
});

test('a bare help word inside a long answer is not a command; a short one is', () => {
  assert.equal(answer('मदद'), 'help');
  assert.equal(answer('भाई मदद'), 'help');
  assert.equal(answer('गाने में बचाओ बचाओ बोलते हैं'), null);
});

test('a break phrase inside a long answer is not a command', () => {
  assert.equal(answer('चाय ब्रेक पे दाल रोटी खाई थी भाई'), null);
  assert.equal(answer('चाय ब्रेक'), 'break');
});

test('never a bare "ब्रेक" / "break" in the break list (it also means brake)', () => {
  for (const p of D.commands.break) assert.ok(!['break', 'ब्रेक', 'ਬ੍ਰੇਕ', 'பிரேக்', 'brake'].includes(p.trim().toLowerCase()), p);
});

test('"ठीक है" cancels only the alarm; idle chatter does not force a check-in', () => {
  assert.equal(alarm('ठीक है'), 'ok');
  assert.equal(idle('ठीक है'), null);
  assert.equal(idle('मैं ठीक हूँ'), 'ok');
});

test('negation guard for ok, break and start, and for the 3-word alarm cancel', () => {
  assert.notEqual(idle('ठीक नहीं हूँ भाई'), 'ok'); // finale audit P0-2: it is not-ok now (a confirmed break offer)
  assert.equal(start('चलो नहीं'), null);
  assert.ok(hasNegation('main theek nahi hoon'));
  assert.ok(hasNegation('ਠੀਕ ਨਹੀਂ ਹਾਂ'));
  assert.ok(!hasNegation('आज दाल रोटी खाई'));
});

test('yes / no traps: "जी?" alone and "क्या जी" are not yes; "हाँ जी" is', () => {
  assert.equal(yn('जी'), null);
  assert.equal(yn('क्या जी'), null);
  assert.equal(yn('हाँ जी'), 'yes');
  assert.equal(yn('ना ना'), 'no');
});
