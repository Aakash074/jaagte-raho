// Finale flow: rotating micro-chats, amber-only sleep words, attention tasks from stops.json,
// Tara's intro / memory / consent, and the ladder untouched (docs/finale-flow-spec.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOPICS, CALIB_TOPICS, DEMO_ORDER, SLEEP_LEX, CAPTURE, availableTopics, pickTopic, chooseQuestion, chooseAmber, prevStop, namedStop, captureSlot } from '../public/lib/flow.js';
import { memory, useBackend, migrateLegacy, SLOTS as MEM_SLOTS } from '../public/lib/memory.js';
import { matchIntent, nextStop, alarmDecision } from '../public/lib/intent.js';
import { timings } from '../public/lib/schedule.js';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const STOPS = JSON.parse(readFileSync(new URL('../public/stops.json', import.meta.url)));
const APP = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const LANGS = ['en', 'hi', 'pa', 'ta'];
const flat = (o) => (typeof o === 'string' ? [o] : Object.values(o).flatMap(flat));
const seeded = (seed = 7) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const route = STOPS.routes[0];
const stopName = (s) => s.name.en;

// ---------------------------------------------------------------- 4-language parity
test('question banks: same types, sub-banks, counts and {placeholders} in all 4 languages', () => {
  const shape = (o) => (Array.isArray(o) ? o.map((t) => (t.match(/\{\w+\}/g) || []).sort().join()) : Object.fromEntries(Object.entries(o).map(([k, v]) => [k, shape(v)])));
  const ref = shape(D.questions.en);
  for (const l of LANGS) assert.deepEqual(shape(D.questions[l]), ref, `${l} differs from en`);
  for (const t of ['route', 'chai', 'home', 'cargo', 'music', 'road', 'amber']) assert.ok(D.questions.en[t].length >= 10, t);
  assert.ok(D.questions.en.attention.echo.length >= 5 && D.questions.en.attention.recall.length >= 5);
  for (const k of ['taraIntro', 'memoryConsent', 'endConfirm', 'endKept', 'tripEnded', 'hintAgain']) for (const l of LANGS) assert.ok(D.lines[l][k], `${l}.${k}`);
});

test('every steady-topic question is short, either-or or open, and never a quiz with numbers', () => {
  for (const l of LANGS) for (const t of ['route', 'chai', 'home', 'cargo', 'music', 'road']) for (const q of D.questions[l][t]) {
    assert.ok(q.split(/\s+/).length <= 12, `${l}.${t} too long: ${q}`);
    assert.ok(!/\d/.test(q), `${l}.${t} has a number: ${q}`);
  }
});

// ---------------------------------------------------------------- level-gated sleep lexicon
test('sleep / alertness words appear only in the amber bank (and red / rest lines), in all 4 languages', () => {
  for (const l of LANGS) {
    for (const [t, v] of Object.entries(D.questions[l])) {
      if (t === 'amber') continue;
      for (const q of flat(v)) assert.ok(!SLEEP_LEX.test(q), `${l}.${t}: "${q}"`);
    }
    assert.ok(D.questions[l].amber.filter((q) => SLEEP_LEX.test(q)).length >= 2, `${l}: the amber bank names the feeling`);
    for (const k of ['taraIntro', 'tripStart', 'calibDone', 'hintAgain', 'memoryConsent']) assert.ok(!SLEEP_LEX.test(D.lines[l][k]), `${l}.${k}`);
  }
});

test('banned words never appear in the questions or the new Tara lines', () => {
  const text = JSON.stringify(D.questions).toLowerCase() + ['taraIntro', 'memoryConsent', 'endConfirm', 'endKept', 'tripEnded', 'hintAgain'].map((k) => LANGS.map((l) => D.lines[l][k]).join(' ')).join(' ').toLowerCase();
  // encoded so the repo never spells them out (tests/wording.test.js)
  for (const w of ['c2FmZQ==', 'Y28tZHJpdmVy', 'c2FhdGhp', 'aHVtc2FmYXI='].map((b) => Buffer.from(b, 'base64').toString())) assert.ok(!text.includes(w), 'banned word');
});

test('amber is the only path to the amber bank: app.js calls chooseAmber in the amber branch only', () => {
  assert.equal(APP.match(/chooseAmber\(/g).length, 1);
  const amberBranch = APP.slice(APP.indexOf("tr.level === 'amber') {", APP.indexOf('async function runCheckinInner')), APP.indexOf('if (sim === \'network\')'));
  assert.match(amberBranch, /chooseAmber\(/);
  const steady = availableTopics({ level: 'steady', hasNext: true, hasPrev: true, memory: { chai: 'chai' } });
  assert.ok(!steady.includes('amber'));
});

// ---------------------------------------------------------------- rotation
test('rotation: never the same topic twice in a row, and the one before is avoided too', () => {
  const st = { history: [], used: {} };
  const rand = seeded(11);
  const seen = [];
  for (let i = 0; i < 300; i++) seen.push(chooseQuestion(D.questions.hi, st, { calibrating: false, next: nextStop(route, 5), prev: null, memory: {}, stopName }, { rand }).topic);
  for (let i = 1; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 1], `repeat at ${i}`);
  for (let i = 2; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 2], `A-B-A at ${i}`);
  assert.ok(new Set(seen).size >= 7, 'every steady topic comes up');
});

test('rotation: within a topic no question repeats until the bank is used up', () => {
  const st = { history: ['music'], used: {} };
  const got = [];
  const rand = seeded(3);
  for (let i = 0; i < 10; i++) { st.history = ['x', 'y']; got.push(chooseQuestion(D.questions.en, st, { calibrating: true, memory: {}, stopName }, { rand })); }
  const byTopic = {};
  for (const q of got) (byTopic[q.topic] ||= []).push(q.index);
  for (const [t, idx] of Object.entries(byTopic)) assert.equal(new Set(idx).size, idx.length, t);
});

test('calibration uses only the 1-2 word topics; the demo shows route -> chai -> attention', () => {
  const st = { history: [], used: {} };
  const rand = seeded(1);
  for (let i = 0; i < 50; i++) assert.ok(CALIB_TOPICS.includes(chooseQuestion(D.questions.en, st, { calibrating: true, next: nextStop(route, 0), memory: {}, stopName }, { rand }).topic));
  const demo = { history: [], used: {} };
  const topics = [0, 1, 2].map((step) => chooseQuestion(D.questions.en, demo, { calibrating: step < 2, next: nextStop(route, 1), memory: {}, stopName }, { demoStep: step }).topic);
  assert.deepEqual(topics, DEMO_ORDER);
  assert.equal(new Set(topics).size, 3);
  assert.match(APP, /demoStep = S\.profile\?\.demoPreset \? tr\.log\.length : null/);
});

test('amber: the dhaba nudge and the amber bank take turns', () => {
  const st = { history: [], used: {} };
  const kinds = [0, 1, 2, 3].map(() => chooseAmber(D.questions.en, st, { dhabaLine: 'Apna Dhaba is 4 kilometres ahead.' }).topic);
  assert.deepEqual(kinds, ['amber-dhaba', 'amber', 'amber-dhaba', 'amber']);
  assert.equal(chooseAmber(D.questions.en, { history: [] }, { dhabaLine: null }).topic, 'amber');
});

// ---------------------------------------------------------------- attention task (stops.json)
test('attention echo names the next stop from stops.json with its km', () => {
  const next = nextStop(route, 3);
  const st = { history: [], used: {} };
  const q = chooseQuestion(D.questions.hi, st, { next, memory: {}, stopName: (s) => s.name.hi }, { demoStep: 2 });
  assert.equal(q.topic, 'attention');
  assert.equal(q.sub, 'echo');
  assert.ok(q.text.includes(next.name.hi), q.text);
  assert.ok(!/\{\w+\}/.test(q.text));
  assert.equal(q.expect.km, next.km);
});

test('attention recall uses the stop just passed (≤ 40 km back), at most once a trip', () => {
  assert.equal(prevStop(route, 5), null, 'nothing passed yet');
  assert.equal(prevStop(route, 20).name.en, route.stops[0].name.en);
  assert.equal(prevStop(route, 12 + 41), route.stops.filter((s) => s.km <= 52.5 && s.km >= 12).pop() || null);
  const st = { history: [], used: {} };
  let recalls = 0;
  const rand = seeded(5);
  for (let i = 0; i < 200; i++) {
    const q = chooseQuestion(D.questions.en, st, { next: null, prev: prevStop(route, 20), memory: {}, stopName }, { rand });
    if (q.sub === 'recall') recalls++;
  }
  assert.equal(recalls, 1);
});

test('attention: naming the stop is checked in any script, logged only (never scored)', () => {
  const s = route.stops.find((x) => /Guru/.test(x.name.en));
  assert.equal(namedStop('guru kripa', s), true);
  assert.equal(namedStop('गुरु कृपा वाला', s), true);
  assert.equal(namedStop('ਗੁਰੂ ਕਿਰਪਾ', s), true);
  assert.equal(namedStop('apna dhaba', s), false, '"dhaba" alone is not his name');
  assert.equal(namedStop('', s), false);
  assert.match(APP, /entry\.attention = \{ task: liveQ\.sub/);
  const scoring = readFileSync(new URL('../public/lib/scoring.js', import.meta.url), 'utf8');
  assert.ok(!/attention|named/.test(scoring), 'scoring does not read the attention result');
});

test('stop names said back as an answer never trigger help or break', () => {
  for (const r of STOPS.routes) for (const s of r.stops) for (const n of Object.values(s.name)) {
    assert.equal(matchIntent(n, D.commands, ['help', 'break'], { inAnswer: true }).intent, null, n);
  }
});

// ---------------------------------------------------------------- Tara: intro, memory, consent
test('Tara introduces herself once per trip: at trip start, never on resume', () => {
  assert.equal(APP.match(/L\(\)\.taraIntro/g).length, 1);
  const start = APP.slice(APP.indexOf('async function startTrip'), APP.indexOf('async function resumeTrip'));
  assert.match(start, /if \(!S\.trip\.introDone\) \{ S\.trip\.introDone = true;/);
  const resume = APP.slice(APP.indexOf('async function resumeTrip'), APP.indexOf('async function driveLoop'));
  assert.ok(!resume.includes('taraIntro'));
  assert.match(D.lines.hi.taraIntro, /तारा/); assert.match(D.lines.pa.taraIntro, /ਤਾਰਾ/); assert.match(D.lines.ta.taraIntro, /தாரா/); assert.match(D.lines.en.taraIntro, /Tara/);
  for (const l of LANGS) assert.ok([...D.lines[l].taraIntro.matchAll(/'([^']{3,})'/g)].some((m) => matchIntent(m[1], D.commands, ['break']).intent === 'break'), `${l}: the hinted break phrase works`);
});

test('consent discloses what Tara remembers and where (phone; account only if signed in), before the consent question', () => {
  for (const [l, re] of [['en', /on this phone, and in your account if you sign in/], ['hi', /इसी फ़ोन.*साइन इन/], ['pa', /ਇਸੇ ਫ਼ੋਨ.*ਸਾਈਨ ਇਨ/], ['ta', /இந்த போன்ல.*சைன் இன்/]]) assert.match(D.lines[l].memoryConsent, re);
  const consent = APP.slice(APP.indexOf('async function stepConsent'), APP.indexOf('async function runSetup'));
  assert.ok(consent.indexOf('memoryConsent') > 0 && consent.indexOf('memoryConsent') < consent.indexOf('await say(consent())'));
});

test('memory: get / set behind one interface over the shared memory client, home -> hometown, never throws', () => {
  const box = {};
  useBackend({ get: (k) => box[k] || null, set: (k, v) => { if (v) box[k] = v; else delete box[k]; } });
  assert.deepEqual(MEM_SLOTS, ['name', 'hometown', 'chai', 'dhaba', 'family', 'music']);
  assert.equal(memory.get('chai'), null);
  assert.equal(memory.set('chai', 'kadak chai'), true);
  assert.equal(memory.get('chai'), 'kadak chai');
  assert.equal(memory.set('home', 'Ludhiana'), true);
  assert.equal(box.hometown, 'Ludhiana');
  assert.deepEqual(memory.all(), { hometown: 'Ludhiana', chai: 'kadak chai' });
  assert.equal(memory.set('password', 'x'), false);
  memory.set('chai', null);
  assert.equal(memory.get('chai'), null);
  useBackend({ get() { throw new Error('broken'); }, set() { throw new Error('broken'); } });
  assert.equal(memory.get('hometown'), null);
  assert.equal(memory.set('hometown', 'x'), false);
  assert.deepEqual(memory.all(), {});
  useBackend(null);
});

test('memory: old jr.tara values move into the client once (home -> hometown), known facts win', () => {
  const ls = { v: JSON.stringify({ home: 'Nagpur', chai: 'chai', music: 'Arijit' }), getItem() { return this.v; }, removeItem() { this.v = null; } };
  const box = { music: 'Diljit' };
  const target = { get: (k) => box[k] || null, set: (k, v) => { box[k] = v; } };
  assert.equal(migrateLegacy(ls, target), 2);
  assert.deepEqual(box, { music: 'Diljit', hometown: 'Nagpur', chai: 'chai' });
  assert.equal(ls.v, null, 'migrated once');
  assert.equal(migrateLegacy(ls, target), 0);
  assert.equal(migrateLegacy({ getItem() { throw new Error('blocked'); } }, target), 0);
});

test('memory is never awaited: refresh() runs in the background at start, and not in the check-in or escalation path', () => {
  assert.ok(!/await\s+memory\./.test(APP) && !/await\s+tara\(\)/.test(APP));
  assert.match(APP, /\n\s+memory\.refresh\(\); \/\/ Tara's facts/);
  const checkin = APP.slice(APP.indexOf('async function runCheckinInner'), APP.indexOf('function reasonLine'));
  assert.ok(!checkin.includes('refresh(') && !checkin.includes('forget('));
});

test('slot capture: exact questions only, postpositions stripped, unclear replies never kept', () => {
  assert.deepEqual(captureSlot('home', 4, 'Ludhiana mein'), { slot: 'hometown', value: 'Ludhiana' });
  assert.deepEqual(captureSlot('home', 4, 'नागपुर से'), { slot: 'hometown', value: 'नागपुर' });
  assert.deepEqual(captureSlot('home', 4, 'மதுரைல'), { slot: 'hometown', value: 'மதுரை' });
  assert.deepEqual(captureSlot('home', 1, 'meri wife'), { slot: 'family', value: 'wife' });
  assert.deepEqual(captureSlot('chai', 2, 'Chai.'), { slot: 'chai', value: 'Chai' });
  assert.deepEqual(captureSlot('music', 1, 'Sidhu Moosewala'), { slot: 'music', value: 'Sidhu Moosewala' });
  assert.equal(captureSlot('home', 1, 'koi nahi'), null);
  assert.equal(captureSlot('music', 1, 'radio'), null);
  assert.equal(captureSlot('music', 1, 'pata nahi'), null);
  assert.equal(captureSlot('chai', 2, 'neend aa rahi hai'), null);
  assert.equal(captureSlot('home', 4, 'woh bahut door ek chhota sa gaon hai'), null, 'too long');
  assert.equal(captureSlot('chai', 2, 'chai 2 cup'), null, 'digits');
  assert.equal(captureSlot('road', 0, 'Ludhiana'), null, 'not a capture question');
  assert.equal(captureSlot('home', 1, 'madad', { isCommand: (t) => Boolean(matchIntent(t, D.commands, null, { inAnswer: true }).intent) || t === 'madad' }), null);
  for (const k of Object.keys(CAPTURE)) { const [t, i] = k.split(':'); assert.ok(D.questions.en[t][Number(i)], k); }
});

test('memory callbacks only when the slot is filled; home town is asked once ever', () => {
  assert.ok(!availableTopics({ memory: {} }).includes('memory'));
  assert.ok(availableTopics({ memory: { dhaba: 'Apna' } }).includes('memory'));
  assert.ok(!availableTopics({ level: 'amber', memory: { dhaba: 'Apna' } }).includes('memory'), 'no callbacks at amber');
  const st = { history: [], used: {} };
  let callbacks = 0;
  const rand = seeded(9);
  for (let i = 0; i < 200; i++) {
    const q = chooseQuestion(D.questions.hi, st, { memory: { hometown: 'नागपुर' }, name: 'राजू', stopName }, { rand });
    if (q.topic === 'home') assert.notEqual(q.index, 4, 'home town already known');
    if (q.topic === 'memory') { callbacks++; assert.ok(q.text.includes('नागपुर') && !/\{\w+\}/.test(q.text), q.text); }
  }
  assert.ok(callbacks > 0);
});

// ---------------------------------------------------------------- escalation untouched
test('the persona never delays escalation: ladder timings and the timed-from-question-end ladder are unchanged', () => {
  const t = timings(false);
  assert.equal(t.repeatAt, 8_000); assert.equal(t.alarmAt, 16_000); assert.equal(t.escalateAt, 46_000);
  assert.equal(timings(true).escalateAt, 30_000);
  // the ladder clock starts when the question itself ends: Tara's extra lines are said before it (pre) or after the reply
  assert.match(APP, /let \{ endAt: t0 \} = await say\(question, \{ loud, re \}\);/);
  assert.match(APP, /let r1 = await hearAnswer\(t0 \+ t\.repeatAt\);/);
  for (const fn of ['async function onMiss', 'async function raiseAlarm', 'async function alarmTick', 'async function escalate']) {
    const body = APP.slice(APP.indexOf(fn), APP.indexOf('\n}\n', APP.indexOf(fn)));
    for (const k of ['taraIntro', 'hintAgain', 'memory.', 'chooseQuestion', 'memoryConsent']) assert.ok(!body.includes(k), `${fn} uses ${k}`);
  }
});

test('voice end-trip: one handler (lib/voicecmd.js), a spoken yes always; never an alarm cancel', async () => {
  const { parseVoiceCommand, commandGate } = await import('../public/lib/voicecmd.js');
  for (const p of ['trip khatam', 'सफ़र खत्म', 'ਸਫ਼ਰ ਖ਼ਤਮ', 'பயணம் முடிஞ்சது', 'end the trip', 'safar khatam karo', 'ட்ரிப் முடிஞ்சது', 'பயணத்த முடி']) assert.equal(parseVoiceCommand(p)?.cmd, 'end', p);
  for (const p of ['band karo', 'chai break', 'madad', 'theek hai']) assert.notEqual(parseVoiceCommand(p)?.cmd, 'end', p);
  assert.equal(commandGate({ cmd: 'end' }, { alarm: false, inTrip: true }), 'confirm');
  assert.equal(commandGate({ cmd: 'end' }, { alarm: true, inTrip: true }), 'confirm');
  // the second (flow) implementation is gone: no commands.end, no 'end' intent in handleCommand, one set of lines
  assert.ok(!('end' in D.commands));
  assert.doesNotMatch(APP, /m\.intent === 'end'/);
  assert.match(APP, /async function idle\(ms, allowed = \['break', 'help', 'ok'\]\)/);
  for (const l of LANGS) assert.ok(!('endDeclined' in D.lines[l]) && D.lines[l].endKept && D.lines[l].endConfirm, l);
  const vc = APP.slice(APP.indexOf('async function voiceCommand'), APP.indexOf("case 'end':"));
  assert.ok(vc.indexOf('askYesNo()') > 0 && vc.indexOf("if (gate === 'confirm')") < vc.indexOf('askYesNo()'));
  assert.notEqual(alarmDecision('trip khatam', D.commands), 'cancel', 'saying "trip khatam" in the alarm never cancels it');
});

test('"phone pe hoon" is not a command: it never pauses, cancels or relaxes amber / red', () => {
  for (const p of ['phone pe hoon', 'call pe hoon', 'फ़ोन पे हूँ', 'ਫ਼ੋਨ ਤੇ ਹਾਂ', 'போன்ல இருக்கேன்', 'on a call', "I'm on the phone"]) {
    assert.equal(matchIntent(p, D.commands, ['break', 'help', 'ok']).intent, null, `between check-ins: ${p}`);
    assert.equal(matchIntent(p, D.commands, ['help', 'break'], { inAnswer: true }).intent, null, `as an answer: ${p}`);
    assert.notEqual(alarmDecision(p, D.commands), 'cancel', `in the alarm: ${p}`);
  }
  assert.ok(!('call' in D.commands) && !('phone' in D.commands), 'no call-pause command');
  assert.ok(!/pausedUntil[^\n]*call|call[^\n]*pausedUntil/i.test(APP), 'no call pause in app.js');
});

test('amber and red: Tara gets firmer, never playful; no memory callbacks or hints at amber / red', () => {
  assert.ok(!availableTopics({ level: 'red', memory: { chai: 'chai', hometown: 'x' } }).includes('memory'));
  const st = { history: [], used: {} };
  const rand = seeded(21);
  for (let i = 0; i < 100; i++) assert.notEqual(chooseQuestion(D.questions.en, st, { level: 'red', memory: { chai: 'chai' }, stopName }, { rand }).topic, 'memory');
  assert.match(APP, /pickQuestion\(false, \{ next: stop, km, level: 'red' \}\)/);
  for (const l of LANGS) for (const q of D.questions[l].amber) {
    assert.ok(!/\{\w+\}/.test(q), `${l} amber has no fills: ${q}`);
    assert.ok(q.split(/\s+/).length <= 10, `${l} amber is short: ${q}`);
  }
  // the hint and Tara's intro are steady-only extras
  const red = APP.slice(APP.indexOf("tr.level === 'red') {\n    question"), APP.indexOf("} else if (!calibrating && tr.level === 'amber')"));
  assert.ok(!/hintAgain|taraIntro|memory/.test(red));
});
