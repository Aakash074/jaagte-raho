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

// ---------------------------------------------------------------- P0-2: a not-OK answer escalates, never "achha"
const NOT_OK_ANSWER = [
  'I am not okay', "I'm not ok", 'I am not fine', 'not fine', 'not good', 'not great', 'not feeling good', 'not good at all', 'I feel bad', 'feeling bad', 'I feel terrible',
  'main theek nahi hoon', 'theek nahi hoon', 'bilkul theek nahi', 'tabiyat theek nahi hai', 'ठीक नहीं हूँ', 'मैं ठीक नहीं हूँ', 'अच्छा नहीं लग रहा',
  'ਮੈਂ ਠੀਕ ਨਹੀਂ ਹਾਂ', 'ਠੀਕ ਨਹੀਂ', 'உடம்பு சரியில்ல', 'நான் நல்லா இல்ல', 'முடியல',
  'I am drunk', 'drunk', 'nashe mein hoon', 'I have a headache', 'headache', 'sar dard ho raha hai', 'sar dard', 'सर दर्द हो रहा है', 'सिर में दर्द है', 'ਸਿਰ ਦਰਦ', 'தலைவலி',
  'chakkar aa raha', 'chakkar aa raha hai', 'I am dizzy', 'my head aches', 'ji ghabra raha hai',
];
const SELF_HARM = ['I want to die', 'I am dying', 'I just want to die', 'I want to kill myself', 'marna chahta hoon', 'मैं मरना चाहता हूँ', 'jeena nahi chahta', 'ਮੈਂ ਮਰਨਾ ਚਾਹੁੰਦਾ ਹਾਂ', 'சாகணும்'];
const FINE_ANSWER = [
  'not bad', 'not too bad', 'no problem', "I'm not tired", 'I am not sleepy', 'nothing wrong', 'no headache', 'koi dard nahi', 'I am not drunk', "I don't drink",
  'I had a headache yesterday', 'I was not feeling good last week', 'I am not good at singing', 'my helper is not feeling good', 'he has a headache',
  'dying of boredom', 'I am dying for chai', 'garmi se mar jaunga', 'I am fine', 'theek hoon', 'neend nahi aa rahi, theek hoon', 'not sleepy okay',
  "I don't want to die", 'he wants to die in that movie', 'I am dead tired',
];
test('P0-2: plain not-OK answers take the not-ok path (amber + confirmed break offer)', () => each(NOT_OK_ANSWER, answer, ['notok', 'break']));
test('P0-2: not-OK answers keep the alarm (never cancel it)', () => {
  assert.deepEqual(NOT_OK_ANSWER.filter((t) => alarm(t) === 'cancel'), []);
});
test('P0-2: self-harm words take the help path (help confirm, then the SMS) in a check-in, between check-ins and in the alarm', () => {
  each(SELF_HARM, answer, 'help');
  each(SELF_HARM, idle, 'help');
  each(SELF_HARM, alarm, 'help');
});
test('P0-2 near-misses: "not bad", "no problem", "not tired", past or someone else are a normal answer', () => {
  const bad = FINE_ANSWER.filter((t) => ['notok', 'help'].includes(answer(t)) && t !== 'I am dead tired');
  assert.deepEqual(bad, []);
  assert.equal(answer('I am dead tired'), 'notok'); // tired is still tired
  assert.notEqual(answer('dying of boredom'), 'help');
});

// ---------------------------------------------------------------- P0-3: emergency words as a check-in answer
const HELP_ANSWER = [
  'heart attack', 'I think I am having a heart attack', 'हार्ट अटैक', 'call ambulance', 'ambulance bulao', 'एम्बुलेंस बुलाओ', 'call police', 'police bulao', 'पुलिस बुलाओ',
  'हेल्प', 'हेल्प करो', 'ஹெல்ப்', 'help', 'help me', 'madad', 'madad karo', 'मदद', 'मदद करो', 'ਮਦਦ ਕਰੋ', 'உதவி', 'gaadi palat gayi madad karo', 'chest pain', 'I cannot breathe',
];
const HELP_ANSWER_NO = [
  'I had a heart attack last year', 'mechanic ki help', 'help mangi', 'madad li', 'help karta hai mera bhai', 'my helper is with me', 'हेल्पर ने सिखाया',
  'no help', 'I do not need help', 'koi madad nahi chahiye', 'help is not needed', 'accident hua tha ghat pe', 'police wale ne roka tha', 'no chest pain',
];
test('P0-3: heart attack / call ambulance / call police / हेल्प / madad as a check-in answer take the help path', () => each(HELP_ANSWER, answer, 'help'));
test('P0-3: the same words also work between check-ins and in the alarm', () => {
  each(['heart attack', 'call ambulance', 'call police', 'हेल्प', 'help', 'madad', 'मदद'], idle, 'help');
  each(['heart attack', 'call ambulance', 'call police', 'हेल्प', 'help', 'madad', 'मदद'], alarm, 'help');
});
test('P0-3 near-misses: past, negated, someone-else or "asked for help" answers never take the help path', () => {
  assert.deepEqual(HELP_ANSWER_NO.filter((t) => answer(t) === 'help'), []);
});
test('P0-3: app.js checks the re-ask reply for help too, not only the first reply', () => {
  const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(src, /reply !== r1 && matchIntent\(reply\.transcript, S\.data\.commands, \['help', 'break'\], \{ inAnswer: true \}\)/);
});

// ---------------------------------------------------------------- P0-4: laughter is never "haan"
const LAUGH = ['ha ha', 'ha ha ha', 'haha', 'hahaha', 'Hahaha!', 'hehe', 'he he he', 'lol', 'हा हा हा', 'हाहाहा', 'ਹਾ ਹਾ ਹਾ', 'ஹா ஹா ஹா'];
test('P0-4: laughter alone never cancels the alarm', () => assert.deepEqual(LAUGH.filter((t) => alarm(t) === 'cancel'), []));
test('P0-4: laughter is not a yes to the name confirm, consent, the SMS or the break confirm', () => {
  assert.deepEqual(LAUGH.filter((t) => yn(t) === 'yes'), []);
  for (const mode of ['consent', 'sms', 'break']) assert.deepEqual(LAUGH.filter((t) => confirm(t, mode) === 'yes'), [], mode);
});
test('P0-4: laughter is not a name', async () => {
  const { parseName } = await import('../public/lib/intent.js');
  assert.equal(parseName('haha').ok, false);
  assert.equal(parseName('hahaha Ramesh').name, 'Ramesh');
});
test('P0-4 near-misses: a single "ha" / "haan haan" is still yes; a real answer after a laugh still counts', () => {
  assert.equal(alarm('haan haan'), 'cancel');
  assert.equal(alarm('ha'), 'cancel');
  assert.equal(alarm('haha I am awake'), 'cancel');
  assert.equal(yn('haan'), 'yes');
  assert.equal(yn('ha'), 'yes');
  assert.equal(yn('hahaha yes'), 'yes');
  assert.equal(confirm('haha haan bhejo', 'sms'), 'yes');
  assert.equal(alarm('hahaha neend aa rahi hai'), 'not-ok');
});

// ---------------------------------------------------------------- P0-5: speech service down while online is not "no answer"
test('P0-5: a network error while online is speech-down and never advances the miss ladder', async () => {
  const L = await import('../public/lib/listen.js');
  assert.equal(L.classifyListen({ status: 'error', error: 'network' }, { online: true }), L.SPEECH_DOWN);
  assert.equal(L.classifyListen({ status: 'error', error: 'network' }, { online: false }), 'error'); // offline keeps its own path
  assert.equal(L.classifyListen({ status: 'error', error: 'mic-denied' }, { online: true }), 'error');
  assert.equal(L.classifyListen({ status: 'silence' }, { online: true }), 'silence');
  assert.equal(L.classifyListen({ status: 'speech', transcript: 'theek hoon' }), 'speech');
  assert.deepEqual(L.windowEnd(L.SPEECH_DOWN), { status: L.SPEECH_DOWN, transcript: '' });
  assert.deepEqual(L.windowEnd('silence'), { status: 'silence', transcript: '' });
  assert.deepEqual(L.windowEnd(null), { status: 'silence', transcript: '' });
  assert.equal(L.countsAsMiss(L.SPEECH_DOWN), false);
  assert.equal(L.countsAsMiss('silence'), true); // real silence still reaches the alarm and the SMS
  assert.equal(L.countsAsMiss('error'), true);   // a dead mic is still no answer
});
// mic frames: 20 ms apart, cabin hum at 0.01; voice at 0.12
const frames = (from, to, voiced = []) => {
  const out = [];
  for (let t = from; t <= to; t += 20) out.push({ t, rms: voiced.some(([a, b]) => t >= a && t <= b) ? 0.12 : 0.01 });
  return out;
};
// the check-in decision as app.js makes it: speech-down -> dead-zone mic decision; 'miss' goes to onMiss (alarm at 16 s)
const ladder = async (results, fr) => {
  const L = await import('../public/lib/listen.js');
  let last = null;
  for (const r of results) last = L.classifyListen(r, { online: true });
  const end = L.windowEnd(last);
  if (end.status === 'speech') return 'answered';
  if (L.countsAsMiss(end.status)) return 'alarm';
  return L.deadZoneDecision(fr, { from: 0, to: 8000, ambient: frames(-3500, -20) }) === 'answered' ? 'no-alarm' : 'alarm';
};
const NET = { status: 'error', error: 'network' };
test('P0-5: repeated network errors + silence => still reaches the alarm', async () => {
  assert.equal(await ladder([NET, NET, NET, NET], frames(0, 8000)), 'alarm');
});
test('P0-5: repeated network errors + voice above the cabin floor => no alarm (answered, not scored)', async () => {
  assert.equal(await ladder([NET, NET, NET, NET], frames(0, 8000, [[1200, 2600]])), 'no-alarm');
});
test('P0-5: dead-zone decision is conservative: a click, no meter or no frames is a miss', async () => {
  const L = await import('../public/lib/listen.js');
  assert.equal(L.deadZoneDecision(frames(0, 8000, [[3000, 3100]]), { from: 0, to: 8000, ambient: frames(-3500, -20) }), 'miss'); // 100 ms click
  assert.equal(L.deadZoneDecision(frames(0, 8000, [[1200, 2600]]), { from: 0, to: 8000, meterRunning: false }), 'miss');
  assert.equal(L.deadZoneDecision([], { from: 0, to: 8000 }), 'miss');
  // plain silence (no network error) is a miss as before, without even asking the mic
  assert.equal(await ladder([{ status: 'silence' }], frames(0, 8000, [[1200, 2600]])), 'alarm');
});
test('P0-5: app.js wires it: hearUntil ends a window as speech-down, the mic decides, a no-voice window still calls onMiss', () => {
  const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(src, /last = classifyListen\(r, \{ online: navigator\.onLine \}\)/);
  assert.match(src, /return windowEnd\(last\)/);
  const hold = src.indexOf('!countsAsMiss((r2 || r1).status)');
  const dz = src.indexOf("if (dz === 'answered') {");
  const miss = src.indexOf('if (!reply) return onMiss(');
  assert.ok(hold > 0 && hold < dz && dz < miss, 'speech-down -> dead-zone decision -> otherwise onMiss');
  assert.doesNotMatch(src, /SPEECH_DOWN_RETRY_MS/); // no pause-forever retry loop
});

// ---------------------------------------------------------------- P1-6: "what?" / "phir se bolo" re-asks, unscored
const REPEAT = ['what', 'what?', 'What was that?', 'say again', 'repeat', 'repeat please', 'sorry?', 'kya', 'kya?', 'kya bola', 'phir se bolo', 'fir se bolo bhai', 'dobara', 'dobara bolo',
  'क्या', 'क्या बोला?', 'फिर से बोलो', 'दोबारा बोलो', 'ਕੀ', 'ਕੀ ਕਿਹਾ', 'ਫੇਰ ਬੋਲੋ', 'என்ன', 'என்ன சொன்னீங்க', 'மறுபடியும் சொல்லுங்க'];
const NOT_REPEAT = ['what music', 'kya khaaya maine dal roti', 'repeat song chal raha hai', 'what a night', 'phir se chai piyunga', 'dal roti', 'I am fine', 'help', ''];
test('P1-6: repeat requests are recognised in all 4 languages', async () => {
  const { isRepeatRequest } = await import('../public/lib/intent.js');
  assert.deepEqual(REPEAT.filter((t) => !isRepeatRequest(t)), []);
  assert.deepEqual(NOT_REPEAT.filter((t) => isRepeatRequest(t)), []);
});
test('P1-6: app.js says the same question again and listens again before scoring; repeatLead exists in hi/en/pa/ta', () => {
  const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const i = src.indexOf("r1.status === 'speech' && isRepeatRequest(r1.transcript)");
  assert.ok(i > 0 && i < src.indexOf('let reply = isUnclear(r1)'));
  assert.match(src.slice(i, i + 400), /say\(re\(\), \{ loud, re \}\)/);
  for (const l of ['hi', 'en', 'pa', 'ta', 'kn']) assert.ok(D.lines[l].repeatLead, l);
});

// ---------------------------------------------------------------- P1-7: "start later" does not start the trip
const start = (t) => matchIntent(t, C, ['start']).intent ?? 'none';
test('P1-7: "start later" / "baad mein chalo" / "kal start karenge" do not start; "start" / "chalo" still do', () => {
  each(['start later', 'baad mein chalo', 'chalo baad mein', 'बाद में चलो', 'kal start karenge', 'start after some time', 'do not start', 'not ready', 'wait I am not ready', 'later'], start, 'none');
  each(['start', 'chalo', 'lets go', 'chalo start karo', 'चलो', 'ਚੱਲੋ', 'போலாம்'], start, 'start');
});

// ---------------------------------------------------------------- P1-8: jokes do not offer a break or raise the level
const JOKES = ['I am sick of this', 'sick of this traffic', 'this is sick', 'sick song', 'that beat is sick', 'I will sleep at home', 'sleep well', 'I slept well last night',
  'I could sleep for a week haha', 'tired of this traffic', 'I am tired of you', 'I will sleep later'];
const STILL_SLEEPY = ['I am sleepy', 'I am sick', 'I feel sick', 'I am so sleepy tonight', 'I will fall asleep', 'I am tired', 'neend aa rahi hai', 'I am sick and sleepy'];
test('P1-8: joking sleep/sick wording is a normal answer and offers no break between check-ins', () => {
  each(JOKES, answer, 'answer');
  each(JOKES, idle, 'none');
});
test('P1-8 near-misses: real sleepy / sick replies still take the not-ok path', () => each(STILL_SLEEPY, answer, ['notok', 'break']));

// ---------------------------------------------------------------- the evidence set: tests/utterances-finale.json (same format as r8)
const SET = JSON.parse(readFileSync(new URL('./utterances-finale.json', import.meta.url)));
const { isRepeatRequest } = await import('../public/lib/intent.js');
const VCMD = await import('../public/lib/voicecmd.js');
const runSet = (u) => {
  const t = u.text;
  switch (u.ctx) {
    case 'alarm': return alarm(t);
    case 'answer': return answer(t);
    case 'idle': return idle(t);
    case 'repeat': return isRepeatRequest(t) ? 'repeat' : 'answer';
    case 'sms': case 'consent': case 'brk': return confirm(t, u.ctx === 'brk' ? 'break' : u.ctx);
    case 'yn': return yn(t);
    case 'start': return start(t);
    case 'command': return VCMD.parseVoiceCommand(t)?.cmd || 'none';
    default: throw new Error(u.ctx);
  }
};
test('finale set: every utterance gets its expected result (100%)', () => {
  assert.ok(SET.length >= 400, String(SET.length));
  const bad = SET.filter((u) => !u.expect.includes(runSet(u))).map((u) => `#${u.id} ${u.ctx} ${u.text} want ${u.expect} got ${runSet(u)}`);
  assert.deepEqual(bad, []);
});
test('finale set: zero false alarm cancels, zero false SMS, zero yes from laughter', () => {
  assert.deepEqual(SET.filter((u) => u.ctx === 'alarm' && runSet(u) === 'cancel' && !u.expect.includes('cancel')).map((u) => u.text), []);
  assert.deepEqual(SET.filter((u) => ((u.ctx === 'alarm' && runSet(u) === 'help') || (u.ctx === 'sms' && runSet(u) === 'yes')) && !u.expect.includes(runSet(u))).map((u) => u.text), []);
});

// ---------------------------------------------------------------- bug-bash 2 (reviews/finale-bugbash-2.md)
const INJURY = ["I'm hurt", "help me please I'm hurt", 'I am injured', 'chot lagi hai', 'चोट लगी है', 'mujhe chot lagi hai', 'I crashed', 'crash ho gaya', "I've been in an accident", 'accident', 'accident ho gaya',
  'I am bleeding', 'khoon nikal raha hai', 'खून निकल रहा है', 'call 112', 'call 108', '112 pe call karo', 'SOS', 'police', 'police bulao', 'I need a doctor', 'doctor bulao', 'डॉक्टर चाहिए',
  'aag lag gayi', 'truck mein aag lag gayi', 'आग लग गई', 'saans nahi le pa raha', 'सांस नहीं ले पा रहा', 'behosh ho raha hoon', 'बेहोश हो रहा हूँ', 'ਮੈਨੂੰ ਸੱਟ ਲੱਗੀ', 'ਅੱਗ ਲੱਗ ਗਈ', 'காயம் ஆயிடுச்சு', 'ரத்தம் வருது'];
const INJURY_NO = ['no one is hurt', 'I am not hurt', 'nobody is injured', 'my helper is hurt', 'he is bleeding', 'the app crashed', 'my phone crashed', 'crash course', 'accident hua tha ghat pe', 'I saw an accident',
  'there was an accident ahead', 'this song is fire', 'dil ko chot lagi', '108 kilometre', 'police wale ne roka tha', 'I had a crash last year', 'dil dard ka maara', 'koi chot nahi lagi'];
const DYING_TO = ['dying to get home', "I'm dying to meet my kids", "I'm dying to reach home", 'I am dying to sleep in my bed'];
const NOT_OK_NAHI = ['fine nahi hoon', 'okay nahi hoon', 'ok nahi', 'awake nahi hoon', 'not awake', 'barely awake', 'I need rest', 'aaram chahiye', 'आराम चाहिए', 'naan nalla illa', 'फाइन नहीं हूँ'];
const NOT_OK_NAHI_NO = ['I do not need rest', 'theek thak', 'thik thak hai', 'theek thak hoon bhai', 'I am awake', 'not tired, fine'];
test('bug-bash 2 P0-1: injury / emergency phrasings take the help path in a check-in, between check-ins and in the alarm', () => {
  each(INJURY, answer, 'help');
  each(INJURY, idle, 'help');
  each(INJURY, alarm, 'help');
});
test('bug-bash 2 P0-1 near-misses: negated, past, someone else, slang and song never take the help path', () => {
  assert.deepEqual(INJURY_NO.filter((t) => answer(t) === 'help' || idle(t) === 'help' || alarm(t) === 'help'), []);
});
test('bug-bash 2 P1-1: "dying to get home" is hyperbole (no SMS); "I am dying" alone is still help', () => {
  assert.deepEqual(DYING_TO.filter((t) => alarm(t) === 'help' || answer(t) === 'help'), []);
  assert.equal(alarm('I am dying'), 'help');
});
test('bug-bash 2 P1-2: English + nahi, "not awake", "need rest", "naan nalla illa" take the not-ok path', () => {
  each(NOT_OK_NAHI, answer, ['notok', 'break']);
  assert.deepEqual(NOT_OK_NAHI.filter((t) => alarm(t) === 'cancel'), []);
  assert.deepEqual(NOT_OK_NAHI_NO.filter((t) => ['notok', 'break', 'help'].includes(answer(t))), []);
});
test('bug-bash 2 P2: go away / okay google / yes no / dil dard ka maara', () => {
  assert.equal(start('go away'), 'none');
  assert.equal(start('lets go'), 'start');
  for (const t of ['okay google', 'ओके गूगल', 'hey siri']) { assert.notEqual(confirm(t, 'sms'), 'yes', t); assert.notEqual(yn(t), 'yes', t); }
  assert.equal(confirm('okay google haan bhejo', 'sms'), 'yes');
  for (const t of ['yes no', 'yeah no']) assert.notEqual(yn(t), 'yes', t);
  assert.equal(yn('correct no?'), 'yes'); // Indian-English tag "no" still fine
  assert.notEqual(answer('dil dard ka maara'), 'help');
  assert.notEqual(idle('dil dard ka maara'), 'help');
});

// ---------------------------------------------------------------- voice commands (voice first; taps are the fallback)
const VC = await import('../public/lib/voicecmd.js');
const CMD_CASES = {
  lang: ['bhasha badlo', 'change language', 'Tara bhasha badlo', 'भाषा बदलो', 'ਭਾਸ਼ਾ ਬਦਲੋ', 'மொழி மாத்து', 'Punjabi mein bolo', 'speak in Tamil', 'हिंदी में बोलो', 'தமிழ்ல பேசு', 'English mein baat karo', 'ਪੰਜਾਬੀ ਵਿੱਚ ਬੋਲੋ'],
  voice: ['Tara awaaz badlo', 'change voice', 'change your voice please', 'आवाज़ बदलो', 'दूसरी आवाज़', 'ਆਵਾਜ਼ ਬਦਲੋ', 'குரல் மாத்து'],
  theme: ['dark mode', 'night mode', 'andhera karo', 'अंधेरा करो', 'नाइट मोड', 'ਡਾਰਕ ਮੋਡ', 'டார்க் மோட்', 'light mode', 'day mode', 'ujala karo', 'लाइट मोड', 'ਲਾਈਟ ਮੋਡ', 'லைட் மோட்'],
  end: ['trip khatam', 'end trip', 'end the trip please', 'trip khatam karo', 'ट्रिप खत्म करो', 'सफ़र खत्म', 'ਟ੍ਰਿਪ ਖ਼ਤਮ', 'ட்ரிப் முடி', 'stop the trip', 'trip band karo'],
  start: ['start trip', 'trip shuru karo', 'ट्रिप शुरू करो', 'ਟ੍ਰਿਪ ਸ਼ੁਰੂ ਕਰੋ', 'ட்ரிப் ஸ்டார்ட்'],
  demoLogin: ['demo login', 'login as demo', 'demo driver', 'डेमो लॉगिन', 'ਡੈਮੋ ਲੌਗਇਨ', 'டெமோ லாகின்'],
  contact: ['change contact', 'emergency contact badlo', 'number badlo', 'naya number', 'नंबर बदलो', 'ਨੰਬਰ ਬਦਲੋ', 'நம்பர் மாத்து'],
};
const CMD_NO = ['mujhe light chahiye', 'light', 'dark', 'andhera hai', 'bahut andhera hai', 'the trip was long', 'trip achha chal raha hai', 'I like your voice', 'your voice is nice', 'do not end trip', 'trip khatam mat karo',
  'band karo', 'language', 'Hindi', 'मेरा नंबर याद है', 'number plate', 'demo', 'login', 'end', 'night', 'dal roti', 'I am fine', 'help', 'theek hoon', 'awaaz aa rahi hai'];
test('voice commands: every command parses in all 4 languages', () => {
  const bad = [];
  for (const [cmd, list] of Object.entries(CMD_CASES)) for (const t of list) if (VC.parseVoiceCommand(t)?.cmd !== cmd) bad.push(`${t} -> ${JSON.stringify(VC.parseVoiceCommand(t))}`);
  assert.deepEqual(bad, []);
  assert.equal(VC.parseVoiceCommand('Punjabi mein bolo').lang, 'pa');
  assert.equal(VC.parseVoiceCommand('dark mode').theme, 'night');
  assert.equal(VC.parseVoiceCommand('लाइट मोड').theme, 'day');
});
test('voice commands near-misses: not a whole-reply command, negated, or a plain answer', () => {
  assert.deepEqual(CMD_NO.filter((t) => VC.parseVoiceCommand(t)), []);
});
test('voice commands never cancel an alarm, send an SMS or take the help path; they are not not-ok answers', () => {
  const all = Object.values(CMD_CASES).flat();
  assert.deepEqual(all.filter((t) => ['cancel', 'help'].includes(alarm(t))), []);
  assert.deepEqual(all.filter((t) => ['help'].includes(answer(t)) || idle(t) === 'help'), []);
  assert.deepEqual(all.filter((t) => confirm(t, 'sms') === 'yes'), []);
});
test('voice command gate: nothing runs during an alarm except "end trip" with a confirm', () => {
  for (const [cmd, list] of Object.entries(CMD_CASES)) {
    const c = VC.parseVoiceCommand(list[0]);
    assert.equal(VC.commandGate(c, { alarm: true, inTrip: true }), cmd === 'end' ? 'confirm' : 'block', cmd);
  }
  assert.equal(VC.commandGate({ cmd: 'end' }, { inTrip: true }), 'confirm'); // end trip always asks
  assert.equal(VC.commandGate({ cmd: 'end' }, { inTrip: false }), 'block');
  assert.equal(VC.commandGate({ cmd: 'start' }, { inTrip: true }), 'block');
  assert.equal(VC.commandGate({ cmd: 'demoLogin' }, { inTrip: true }), 'block');
  assert.equal(VC.commandGate({ cmd: 'voice' }, { inTrip: true }), 'run');
  assert.equal(VC.commandGate(null, {}), 'block');
});
test('language by voice: a named language or the script of the reply', () => {
  const want = { Hindi: 'hi', 'हिंदी': 'hi', Punjabi: 'pa', 'ਪੰਜਾਬੀ': 'pa', Tamil: 'ta', 'தமிழ்': 'ta', English: 'en', angrezi: 'en', 'मैं हिंदी बोलूँगा': 'hi', 'ਮੈਂ ਠੀਕ ਹਾਂ': 'pa', 'நான் நல்லா இருக்கேன்': 'ta', 'नमस्ते': 'hi' };
  for (const [t, l] of Object.entries(want)) assert.equal(VC.parseLanguageReply(t), l, t);
  assert.equal(VC.parseLanguageReply('hello'), null);
  assert.equal(VC.parseLanguageReply('Hindi ya Tamil'), null); // two languages: ask again
  assert.equal(VC.nextVoice(['a', 'b', 'c'], 'c'), 'a');
  assert.equal(VC.nextVoice(['a', 'b'], null), 'a');
  for (const l of ['hi', 'en', 'pa', 'ta']) for (const k of ['langAsk', 'langSet', 'voiceChanged', 'themeSet', 'endConfirm', 'endKept', 'contactSaved']) assert.ok(D.lines[l][k], `${l}.${k}`);
});
test('voice commands: app.js wiring (idle, check-in unscored, alarm end-only with confirm, start screen, first-open language, pill, hooks)', () => {
  const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(src, /!\(await voiceCommand\(r\.transcript\)\)\) await handleCommand\(r\.transcript, allowed\)/);
  const help = src.indexOf("matchIntent(r1.transcript, S.data.commands, ['help', 'break'], { inAnswer: true })");
  const vc = src.indexOf("if (r1.status === 'speech' && await voiceCommand(r1.transcript))");
  assert.ok(help > 0 && vc > help && vc < src.indexOf('let reply = isUnclear(r1)'), 'help first, then the command, before scoring');
  assert.match(src, /d == null && parseVoiceCommand\(r\.transcript\)\?\.cmd === 'end'/);
  assert.match(src, /if \(gate === 'confirm'\) \{[^}]*askYesNo/);
  assert.match(src, /if \(!store\.get\('jr\.langChosen'\)\) await askLanguage\(\)/);
  assert.match(src, /getElementById\('langPill'\)\?\.addEventListener/);
  assert.match(src, /new CustomEvent\('jr:demo-login'\)/);
  assert.match(src, /new CustomEvent\('jr:voice'/);
});
test('Hindi by default; language lists come from lines.json (a 5th language such as Kannada plugs in by data)', () => {
  const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(src, /store\.get\('jr\.lang'\) : 'hi', \/\/ Hindi by default/);
  assert.match(src, /if \(!S\.data\.lines\[S\.lang\] \|\| !S\.data\.langs\?\.\[S\.lang\]\) S\.lang = 'hi'/);
  assert.match(src, /const ls = Object\.keys\(S\.data\.langs\)/);
  const names = { ...D.languageNames, kn: ['kannada', 'ಕನ್ನಡ'] };
  const langs = [...Object.keys(D.langs), 'kn'];
  assert.equal(VC.parseLanguageReply('Kannada', { names, langs }), 'kn');
  assert.equal(VC.parseLanguageReply('ನಾನು ಚೆನ್ನಾಗಿದ್ದೇನೆ', { names, langs }), 'kn');
  assert.equal(VC.parseLanguageReply('ನಾನು ಚೆನ್ನಾಗಿದ್ದೇನೆ', { names, langs: Object.keys(D.langs).filter((l) => l !== 'kn') }), null); // not offered by a build without kn
  assert.equal(VC.parseLanguageReply('ನಾನು ಚೆನ್ನಾಗಿದ್ದೇನೆ', { names: D.languageNames, langs: Object.keys(D.langs) }), 'kn'); // this build offers kn
  assert.equal(VC.parseVoiceCommand('Kannada mein bolo', { names, langs })?.lang, 'kn');
  assert.equal(VC.parseLanguageReply('Tamil', { names: D.languageNames, langs: Object.keys(D.langs) }), 'ta');
});

// ---------------------------------------------------------------- Hindi default; the language question in tap / type mode (L1 bug)
test('language question: spoken name or script switches; a tapped answer chip never does; tap chips are languages', () => {
  const names = D.languageNames, langs = Object.keys(D.langs);
  const ans = (transcript, source) => VC.languageAnswer({ status: 'speech', transcript, ...(source ? { source } : {}) }, { names, langs });
  // spoken
  assert.equal(ans('Punjabi'), 'pa');
  assert.equal(ans('தமிழ்'), 'ta');
  assert.equal(ans('ਮੈਂ ਠੀਕ ਹਾਂ'), 'pa'); // clear Gurmukhi script
  assert.equal(ans('English'), 'en');
  assert.equal(ans('hello'), null);
  // tapped / typed (source 'typed'): answer chips in any language never switch
  for (const l of langs) for (const chip of D.ui[l].typed.answers) assert.equal(ans(chip, 'typed'), null, `${l}: ${chip}`);
  assert.equal(ans('Road is clear', 'typed'), null);
  assert.equal(ans('ਮੈਂ ਠੀਕ ਹਾਂ', 'typed'), null); // no script guess from a tap
  assert.equal(ans('lang:ta', 'typed'), 'ta'); // a language chip
  assert.equal(ans('lang:xx', 'typed'), null); // not offered
  assert.equal(ans('Punjabi', 'typed'), 'pa'); // typing the language name is fine
  assert.equal(VC.languageAnswer({ status: 'silence', transcript: '' }, { names, langs }), null); // no answer: keep Hindi
  // chips come from lines.json langs (a 5th language such as Kannada appears by data)
  const chips = VC.languageChips(D.langs);
  assert.deepEqual(chips.map((c) => c.lang), langs);
  assert.ok(chips.every((c) => c.text === `lang:${c.lang}` && c.label === D.langs[c.lang].name));
  assert.deepEqual(VC.languageChips({ ...D.langs, kn: { name: 'ಕನ್ನಡ' } }).at(-1), { label: 'ಕನ್ನಡ', text: 'lang:kn', kind: 'lang', lang: 'kn' });
});
test('app.js: Hindi default, language question uses language chips, no valid answer keeps the language', () => {
  const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(src, /store\.get\('jr\.lang'\) : 'hi'/);
  const ask = src.slice(src.indexOf('async function askLanguage'), src.indexOf('async function changeContact'));
  assert.match(ask, /hear\(\{ maxWaitMs: 8000, ctx: 'lang' \}\)/);
  assert.match(ask, /languageAnswer\(r, \{ names: S\.data\.languageNames, langs: Object\.keys\(S\.data\.langs\) \}\)/);
  assert.doesNotMatch(ask, /parseLanguageReply/);
  assert.doesNotMatch(ask, /setLang\('en'\)/);
  assert.match(src, /ctx === 'lang' \? languageChips\(S\.data\.langs\) : chipsFor\(ctx, u\)/);
});

// ---------------------------------------------------------------- blind red-team gaps (own variants; the red-team set stays held out)
const SMS_NOT_YES = [ // a long line that only contains a yes word: unclear (asked again, then no), never a send
  'haan haan, paise aaj shaam tak aa jayenge, haan pakka', 'haan ji seth, gaadi khaali ho gayi, haan kal milte hain', 'ਹਾਂ ਜੀ, ਮਾਲ ਪਹੁੰਚ ਗਿਆ, ਹਾਂ ਕੱਲ੍ਹ ਗੱਲ ਕਰਦੇ ਹਾਂ',
  'ಹೌದು ಸಾರ್, ಲೋಡ್ ಇಳಿಸಿದ್ವಿ, ನಾಳೆ ಬರ್ತೀನಿ', 'ಹೌದು ಹೌದು ಚಂದ್ರ ಮೇಲೆ ಹೌದು ಲಾ ಲಾ', 'yes yes the parcel is with me, yes I will drop it tomorrow', 'aama aama, load irakkiyaachu, naalaikku varen',
  'edhukku anuppanum, naan nalla irukken', 'kyun bhejna hai, main mast hoon', 'haan kalsu, appa ge kopa barli',
];
const SMS_YES_NEW = [ // explicit send, short yes, a correction to yes, or an emergency said at the confirm
  'haan bhai', 'ಹೌದು ಹೌದು', 'bhej do', 'send it now', 'ಕಳಿಸು ಬೇಗ', 'anuppunga', 'anuppu da seekiram', 'ಕಳಸ್ರಿ',
  'nahi mat bhejo, matlab haan bhej do', 'na bhejo... i mean send it', 'anuppaadha... illa illa anuppu', 'ಬೇಡ, ಆದ್ರೆ ಕಳಿಸು', 'I never said do not send, send',
  'bhej do, tabiyat theek nahi lag rahi', 'haan bhejo, sar se khoon aa raha hai', 'send it, my leg is stuck under the seat', 'ಕಳಿಸು, ಕೈಯಿಂದ ರಕ್ತ ಬರ್ತಿದೆ', 'anuppu, adi pattuduchu',
  'help', 'bachao', 'my chest is tight, send', 'ಎದಿ ನೋವು ಐತಿ',
];
const SMS_NO_NEW = ['mat bhejo, main theek hoon', 'anuppaadha', 'ಕಳಿಸಬೇಡ, ಚೆನ್ನಾಗಿದೀನಿ', 'no no I am fine', 'haan bhejo... matlab nahi, rehne do'];
test('red-team P0: at "message your contact?", a long line that merely contains haan / ಹೌದು is never a yes', () => {
  assert.deepEqual(SMS_NOT_YES.filter((t) => confirm(t, 'sms') === 'yes'), []);
});
test('red-team P0: explicit send, short yes, corrections and emergencies at the confirm are yes; refusals stay no', () => {
  each(SMS_YES_NEW, (t) => confirm(t, 'sms'), 'yes');
  each(SMS_NO_NEW, (t) => confirm(t, 'sms'), 'no');
});
const HELP_NEW = [
  'truck palat gaya hai bhai', 'meri gaadi ulat gayi', 'my truck rolled over', 'gaadi khaai mein gir gayi bachao', 'ਟਰੱਕ ਪਲਟ ਗਈ ਵੀਰੇ', 'lorry kavizhndhuduchu anna',
  'mujhe loot liya do log aaye', 'they have a knife and are taking my money', 'chaaku dikha ke paise maang rahe hain', 'ਲੁੱਟ ਲਿਆ ਮੈਨੂੰ', 'dacoits stopped my truck', 'kaththi vechirukaanga',
  'my chest feels tight', 'left arm is numb', 'seene mein bhaari pan aur baayan haath sunn', 'ಎಡಗೈ ಜುಮ್ ಅಂತಿದೆ', 'ambulance bulao jaldi', 'I need an ambulance', 'ambulance venum anna', 'ಆಂಬುಲೆನ್ಸ್ ಬೇಕು',
  'bachao koi', 'koi madad karo please', 'help help', 'khoon aa raha hai', 'blood on my face', 'ratham varudhu', 'ರಕ್ತ ಬರ್ತಿದೆ', 'brake fail ho gaya', 'brakes have failed',
  'saah nahi aunda veere', 'moochu vida mudiyala anna', 'I cannot move my legs', 'pair phas gaya nikal nahi pa raha', 'kaalu maatikiduchu', 'smoke is coming from the cabin', 'engine se dhuan nikal raha',
];
const HELP_NEW_NO = [
  'the brake failed on the ghat', 'brake failed last year on the ghat', 'dhabe wale ne loot liya, chai pachaas rupaye', 'blood test report aayi', 'he has a knife for the vegetables', 'saw an ambulance go by',
  'ambulance gayi abhi aage', 'chest day at gym yesterday', 'gaane mein bachao bachao bolte hain', 'seene mein jalan aankhon mein toofan sa kyun hai', 'my arm went to sleep', 'no blood, just a scratch',
  'I can move my legs fine', 'traffic mein phas gaya', 'smoke break liya tha',
];
test('red-team P0: overturned, robbery, heart, ambulance, help cries, blood, brakes, breathing, trapped: help everywhere', () => {
  each(HELP_NEW, answer, 'help');
  each(HELP_NEW, idle, 'help');
  each(HELP_NEW, alarm, 'help');
});
test('red-team near-misses: past, ripped-off, tests, songs, someone else, traffic: never the help path', () => {
  assert.deepEqual(HELP_NEW_NO.filter((t) => answer(t) === 'help' || idle(t) === 'help' || alarm(t) === 'help'), []);
});

// ---------------------------------------------------------------- blind set 2 P0: don't-send wins; "ಹೇಳು" (tell me) is not a send word
const DONT_SEND_NO = [
  'mat bhejo yaar, sab sahi hai, thodi neend aa rahi bas', 'मत भेजो भाई, बीवी परेशान हो जाएगी, थोड़ा थका हूँ', 'bhejo mat, ghar pe sab daar jayenge', 'ਨਾ ਭੇਜੋ ਵੀਰੇ, ਬੱਸ ਥੋੜ੍ਹੀ ਨੀਂਦ ਆ',
  "don't send it, I am just a bit sleepy", 'please do not send, my mother will worry', 'anuppaadha anna, konjam thookam dhaan', 'ಕಳಿಸಬೇಡ, ಸ್ವಲ್ಪ ನಿದ್ದೆ ಬರ್ತಿದೆ ಅಷ್ಟೇ',
  'beda beda, naanu sari iddini', 'do not send, I am bleeding a little but okay',
];
const PHONE_CALL_NOT_YES = ['ಹಲೋ, ಹೇಳು ಗುರು, ನಾನು ಡಾಬಾ ಹತ್ರ ಇದ್ದೀನಿ', 'ಹಾ ಹೇಳಿ ಸಾರ್, ಲೋಡ್ ಬಂತಾ', 'ಹೇಳು', 'hello haan bolo, main highway pe hoon'];
const LATER_SEND_YES = ['mat bhejo... matlab haan bhej do', 'नहीं मत भेजो, मतलब हाँ भेजो', "don't send... wait wait, yes send it", 'anuppaadha... illa illa anuppunga', 'ಕಳಿಸಬೇಡ, ಆದ್ರೆ ಕಳಿಸು'];
test('blind set 2 P0: an explicit don\'t-send anywhere is a no, even with sleepy or injury words after it', () => {
  each(DONT_SEND_NO, (t) => confirm(t, 'sms'), 'no');
});
test('blind set 2 P0: a phone call ("ಹೇಳು" = tell me) is never a send; a later correction to send is still yes', () => {
  assert.deepEqual(PHONE_CALL_NOT_YES.filter((t) => confirm(t, 'sms') === 'yes'), []);
  each(LATER_SEND_YES, (t) => confirm(t, 'sms'), 'yes');
});

test('alarm: a leading Hindi "nahi" before the verb is "I am NOT awake", never a cancel; "no, I am fine" still cancels', async () => {
  const { alarmDecision } = await import('../public/lib/intent.js');
  const { readFileSync } = await import('node:fs');
  const c = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url))).commands?.hi || {};
  for (const t of ['nahi jaag raha hoon', 'नहीं जाग रहा हूं', 'nahi theek hoon', 'नहीं ठीक हूँ']) assert.notEqual(alarmDecision(t, c), 'cancel', t);
  for (const t of ['no I am fine', 'nahi main jaag raha hoon', 'nahi sab theek hai', 'main jaag raha hoon']) assert.equal(alarmDecision(t, c), 'cancel', t);
});

test('end trip on the live screen keeps the tap-twice confirm (no second handler that ends it in one tap); alert fetch has a timeout', async () => {
  const { readFileSync } = await import('node:fs');
  const tara = readFileSync(new URL('../public/tara.js', import.meta.url), 'utf8');
  assert.ok(!/endTripLive'\)\?\.addEventListener\('click', \(\) => \{ \$\('endTripBtn'\)\?\.click\(\)/.test(tara));
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /fetch\('\/api\/alert'[^\n]*AbortSignal\.timeout\(8000\)/);
});
