// r9: a more natural voice. Voice ranking, speaking rate, and the guards that keep the app
// from hearing itself at the faster rate.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pickVoiceFrom, speechRate, RATES, LOUD_RATE } from '../public/lib/speech.js';
import { timings } from '../public/lib/schedule.js';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const app = read('../public/app.js');
const voice = read('../public/voice.js');
const D = JSON.parse(read('../public/lines.json'));
const v = (name, lang) => ({ name, lang });

test('voice ranking: Google first for the exact language', () => {
  const list = [v('Microsoft Heera', 'hi-IN'), v('Lekha Enhanced', 'hi-IN'), v('Google हिन्दी', 'hi-IN')];
  assert.equal(pickVoiceFrom(list, 'hi-IN').name, 'Google हिन्दी');
});

test('voice ranking: then Natural / Neural / Premium / Enhanced', () => {
  for (const tag of ['Natural', 'Neural', 'Premium', 'Enhanced']) {
    const list = [v('Rishi', 'en-IN'), v(`Veena (${tag})`, 'en-IN'), v('Google UK English', 'en-GB')];
    assert.equal(pickVoiceFrom(list, 'en-IN').name, `Veena (${tag})`, tag);
  }
  assert.equal(pickVoiceFrom([v('Vani', 'ta-IN'), v('Vani neural', 'ta-IN')], 'ta-IN').name, 'Vani neural'); // any case
});

test('voice ranking: the old fallback chain is unchanged', () => {
  // exact language beats a Google or Natural voice of another region
  assert.equal(pickVoiceFrom([v('Google US English', 'en-US'), v('Aria Natural', 'en-US'), v('Rishi', 'en-IN')], 'en-IN').name, 'Rishi');
  // then same base language, first listed
  assert.equal(pickVoiceFrom([v('Samantha', 'en-US'), v('Google UK English', 'en-GB')], 'en-IN').name, 'Samantha');
  // underscores and case in the voice lang
  assert.equal(pickVoiceFrom([v('Lekha', 'HI_in')], 'hi-IN').name, 'Lekha');
  // nothing for the language: no voice (the line is shown on screen with a chime instead)
  assert.equal(pickVoiceFrom([v('Google US English', 'en-US')], 'pa-IN'), null);
  assert.equal(pickVoiceFrom([], 'ta-IN'), null);
  assert.equal(pickVoiceFrom(undefined, 'ta-IN'), null);
  // a Natural voice of another language is never chosen
  assert.equal(pickVoiceFrom([v('Aria Natural', 'en-IN')], 'hi-IN'), null);
});

test('speaking rate: normal pace for check-ins, 1.0 for loud lines', () => {
  // finale: pa/ta voices are mostly older non-neural ones; 1.0 keeps long words clear
  assert.deepEqual(RATES, { en: 1.05, hi: 1.08, pa: 1.0, ta: 1.0, kn: 1.0 });
  for (const [l, code] of Object.entries(D.langs)) {
    const r = speechRate(code.code);
    assert.ok(r >= 1.0 && r <= 1.12, `${l} ${r}`);
    assert.equal(speechRate(code.code, { loud: true }), 1.0, l);
  }
  assert.equal(LOUD_RATE, 1.0);
  assert.equal(speechRate('hi_IN'), 1.08);
  assert.equal(speechRate('xx-YY'), 1.05); // unknown language: the English pace
  assert.equal(speechRate(undefined), 1.05);
});

test('say() passes the per-language rate; loud lines are slower', () => {
  assert.match(app, /V\.speak\(text, code\(\), \{ volume: loud \? 1 : 0\.9, rate: speechRate\(code\(\), \{ loud \}\)(?:, urgent)? \}\)/); // finale-voiceq: urgent = the alarm pre-empt
  assert.match(app, /import \{ speechRate \} from '\.\/lib\/speech\.js';/);
  assert.match(voice, /rate = speechRate\(langCode\)/); // direct speak() calls get the same pace
  assert.match(voice, /export const pickVoice = \(langCode\) => pickVoiceFrom\(voices, langCode, \{ online: online\(\) \}\);/);
});

test('never hears itself: listening stops before speaking, onend guard and read time unchanged', () => {
  // finale-voiceq: speak() queues the line (lib/voicequeue.js); speakNow() is the old body
  const speak = voice.slice(voice.indexOf('async function speakNow'), voice.indexOf('export function cancelSpeech'));
  assert.match(speak, /^[^\n]*\n\s*await stopListening\(\);/); // the first thing speak() does
  assert.match(speak, /const readMs = Math\.min\(1500 \+ text\.length \* 55, 8000\);/);
  // finale: the backup timer runs per chunk (lib/speech.js guardTimes keeps the old formula; tests/voice-finale.test.js)
  assert.match(speak, /const \{ firstCheck, cap \} = guardTimes\(c\.text, r\);/);
  assert.match(speak, /guard = setTimeout\(check, firstCheck\);/);
  assert.match(speak, /if \(synth\.speaking && performance\.now\(\) - started < cap\) \{ guard = setTimeout\(check, 500\); return; \}/);
  assert.match(speak, /synth\.cancel\(\);/);
  assert.match(voice, /export function cancelSpeech\(\) \{ queue\.cancel\(\); speaking = false; \}/); // barge-in: stops now and drops queued lines
  assert.match(voice, /stopNow: \(\) => \{ if \(synth\) synth\.cancel\(\); pendingRead\?\.\(\); \}/);
  // the no-answer ladder is counted from the end of the question, so a faster voice does not move it
  assert.match(app, /(?:const|let) \{ endAt: t0 \} = await say\(question, \{ loud, re \}\);\n\s*const askedAt = Date\.now\(\);\n[\s\S]{0,600}?\/\/ No-answer ladder[^\n]*\n\s*(?:const|let) r1 = await hearAnswer\(t0 \+ t\.repeatAt\);/); // let: finale P1-6 repeat re-asks; depth: hearAnswer is hearUntil unless the demo Silence control is armed
});

test('alarm and SMS timing ladder unchanged', () => {
  const real = timings(false), demo = timings(true);
  assert.equal(real.repeatAt, 8_000); assert.equal(real.alarmAt, 16_000); assert.equal(real.escalateAt, 46_000);
  assert.equal(demo.escalateAt - demo.alarmAt, 14_000);
});

test('reworded lines keep their meaning (banned words: see the repo-wide wording test)', () => {
  const L = D.lines;
  assert.match(L.en.badNumber, /ten digits/);
  assert.match(L.en.askContact, /family or owner's number, one digit at a time/);
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) {
    const t = L[l].offlinePause;
    assert.ok(t.length < 160, l);
  }
  assert.match(L.en.offlinePause, /stop the truck and call home/);
  assert.match(L.hi.offlinePause, /गाड़ी रोककर फ़ोन करो/);
  assert.match(L.pa.offlinePause, /ਗੱਡੀ ਰੋਕ ਕੇ ਫ਼ੋਨ ਕਰੋ/);
  assert.match(L.ta.offlinePause, /வண்டிய நிறுத்திட்டு போன் பண்ணுங்க/);
});
