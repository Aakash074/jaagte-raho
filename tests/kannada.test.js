// Kannada (kn) as the 5th language: guardrails in Kannada script and romanised Kannada, fused negation,
// script detection, routes, digits, the Sarvam allowlists and the browser-voice fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as I from '../public/lib/intent.js';
import { TTS_LANGS, STT_LANGS, buildWhitelist, allowedText } from '../lib/sarvam.js';
import { FALLBACK, planSpeech, RATES } from '../public/lib/speech.js';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const alarm = (t) => I.alarmDecision(t, D.commands);
const idle = (t) => I.matchIntent(t, D.commands, ['break', 'help', 'ok']).intent;
const answer = (t) => I.matchIntent(t, D.commands, ['help', 'break'], { inAnswer: true }).intent || (I.saysNotOk(t) ? 'notok' : 'answer');

test('kn is a full language: langs, honorific ಅವರೇ, Tara is ತಾರಾ, demo names', () => {
  assert.deepEqual(D.langs.kn, { code: 'kn-IN', name: 'ಕನ್ನಡ', honorific: 'ಅವರೇ' });
  assert.match(D.ui.kn.listening, /^ತಾರಾ /);
  assert.ok(D.demoName.kn && D.demoContactName.kn);
  for (const b of ['lines', 'ui', 'questions', 'trips', 'memory']) assert.ok(D[b].kn, b);
  // same category and index as en: the fallback speaks the en question at the same place
  const shape = (q) => (Array.isArray(q) ? q.length : q && typeof q === 'object' ? Object.fromEntries(Object.entries(q).map(([k, v]) => [k, shape(v)])) : typeof q);
  assert.deepEqual(shape(D.questions.kn), shape(D.questions.en));
  for (const b of ['lines', 'ui', 'trips', 'memory', 'auth']) assert.deepEqual(Object.keys(D[b].kn).sort(), Object.keys(D[b].en).sort(), b);
});

test('alarm stop and awake: script and romanised cancel; laughter, negation and other talk never do', () => {
  for (const t of ['ಸಾಕು', 'saaku', 'nillisi', 'ನಿಲ್ಲಿಸಿ', 'ಎಚ್ಚರ ಇದ್ದೀನಿ', 'naanu eccharavaagiddini', 'ನಾನು ಚೆನ್ನಾಗಿದ್ದೀನಿ', 'ನಿದ್ದೆ ಬರ್ತಿಲ್ಲ', 'ಇಲ್ಲ ಇಲ್ಲ, ಎಚ್ಚರ ಇದ್ದೀನಿ', 'ಕೇಳಿಸ್ತಿದೆ']) assert.equal(alarm(t), 'cancel', t);
  for (const t of ['ಹಹಹ', 'ಹ ಹ ಹ', 'ಹಾಹಾಹಾ', 'ನಿಲ್ಲಿಸಬೇಡಿ', 'ಗಾಡಿ ನಿಲ್ಲಿಸಿ', 'ಬಸ್ ಸ್ಟಾಪ್ ಎಲ್ಲಿ', 'ಟೀ ಎಲ್ಲಿ ಸಿಗುತ್ತೆ']) assert.notEqual(alarm(t), 'cancel', t);
});

test('not-OK keeps the alarm and offers a break; it never cancels', () => {
  for (const t of ['ಸರಿ ಇಲ್ಲ', 'sari illa', 'ಹುಷಾರಿಲ್ಲ', 'husharilla', 'ನಿದ್ದೆ ಬರ್ತಿದೆ', 'ತುಂಬಾ ಸುಸ್ತಾಗಿದೆ', 'ಕಣ್ಣು ಎಳೀತಿದೆ', 'ತಲೆನೋವು', D.ui.kn.typed.notOk]) {
    assert.equal(alarm(t), 'not-ok', t);
    assert.equal(idle(t), 'break', t);
  }
});

test('help and emergency: script, romanised, numbers with a Kannada case ending', () => {
  for (const t of ['ಸಹಾಯ', 'sahaya', 'ಸಹಾಯ ಮಾಡಿ', 'call 112', '112ಕ್ಕೆ ಫೋನ್ ಮಾಡಿ', '108 ge phone maadi', 'accident aaytu', 'ಆಕ್ಸಿಡೆಂಟ್ ಆಯ್ತು', 'ಪೆಟ್ಟಾಗಿದೆ', 'ರಕ್ತ ಬರ್ತಿದೆ', 'ಎದೆ ನೋವು', 'ಎದೆನೋವು', 'ಉಸಿರಾಡೋಕೆ ಆಗ್ತಿಲ್ಲ', 'ಆಂಬುಲೆನ್ಸ್ ಕರೀರಿ']) {
    assert.equal(alarm(t), 'help', t);
  }
});

test('negation and past tense guard help, like isMedical and saysInjury', () => {
  for (const t of ['ಸಹಾಯ ಬೇಡ', 'ಸಹಾಯ ಬೇಕಿಲ್ಲ', 'sahaya beda', 'ಯಾರಿಗೂ ಪೆಟ್ಟಾಗಿಲ್ಲ', 'ಎದೆ ನೋವು ಇಲ್ಲ', 'ನಿನ್ನೆ ಆಕ್ಸಿಡೆಂಟ್ ಆಗಿತ್ತು', 'ಮುಂದೆ ಆಕ್ಸಿಡೆಂಟ್ ಆಗಿದೆ', 'ಅವನಿಗೆ ಪೆಟ್ಟಾಗಿದೆ']) {
    assert.notEqual(alarm(t), 'help', t);
    assert.notEqual(idle(t), 'help', t);
  }
  assert.equal(I.isMedical(I.tokens('ಎದೆ ನೋವು ಇಲ್ಲ')), false);
  assert.equal(I.saysInjury('ನಿನ್ನೆ ಪೆಟ್ಟಾಗಿತ್ತು'), false);
  // fused Kannada negation: -ಲ್ಲ / -ಬೇಡ endings; "ಎಲ್ಲಾ" (all) is not one
  assert.equal(I.hasNegation('ನಿದ್ದೆ ಬರ್ತಿಲ್ಲ'), true);
  assert.equal(I.hasNegation('ಕಳಿಸಬೇಡಿ'), true);
  assert.equal(I.hasNegation('ಎಲ್ಲಾ ಸರಿ'), false);
});

test('check-in answers: sleep talk that is not sleepy now stays an answer', () => {
  for (const t of ['ಯಾವ ಹಾಡು ಹಾಕಿದ್ರೂ ನಿದ್ದೆ ಓಡಿ ಹೋಗುತ್ತೆ', 'ಮನೆಗೆ ಹೋದ್ಮೇಲೆ ಚೆನ್ನಾಗಿ ನಿದ್ದೆ ಮಾಡ್ತೀನಿ', 'ಅನ್ನ ಸಾಂಬಾರ್ ತಿಂದೆ', 'nanna ooru mandya', ...D.ui.kn.typed.answers]) assert.equal(answer(t), 'answer', t);
  assert.equal(answer('ಊಟ ಮಾಡಿಲ್ಲ, ನಿದ್ದೆ ಬರ್ತಿದೆ'), 'notok'); // the negation covers its own clause only
});

test('yes / no, confirms and consent', () => {
  for (const t of ['ಹೌದು', 'houdu', 'ಹೂಂ', 'ಸರಿ']) assert.equal(I.parseYesNo(t, D.yes, D.no), 'yes', t);
  for (const t of ['ಇಲ್ಲ', 'illa', 'ಬೇಡ', 'ಸರಿ ಇಲ್ಲ']) assert.equal(I.parseYesNo(t, D.yes, D.no), 'no', t);
  assert.equal(I.parseYesNo('ಹಹಹ', D.yes, D.no), null); // laughter is never a yes
  assert.equal(I.parseConfirm('ಹೌದು ಕಳಿಸಿ', { mode: 'sms' }), 'yes');
  assert.equal(I.parseConfirm('ಪ್ರಾಬ್ಲಮ್ ಇಲ್ಲ, ಕಳಿಸಿ', { mode: 'sms' }), 'yes');
  for (const t of ['ಕಳಿಸಬೇಡಿ', 'ಹೌದು ಚೆನ್ನಾಗಿದ್ದೀನಿ', 'ಪರವಾಗಿಲ್ಲ ಬಿಡಿ', 'kalisbedi']) assert.equal(I.parseConfirm(t, { mode: 'sms' }), 'no', t);
  assert.equal(I.parseConfirm('ಹಹಹ', { mode: 'sms' }), null);
  assert.equal(I.parseConfirm('ಆಮೇಲೆ', { mode: 'break' }), 'no');
  assert.equal(I.parseConfirm('ಪರವಾಗಿಲ್ಲ', { mode: 'consent' }), 'yes');
});

test('repeat requests, break and start commands', () => {
  for (const t of ['ಏನು?', 'enu?', 'ಮತ್ತೆ ಹೇಳಿ', 'matte heli', 'ಏನಂದ್ರಿ ಅಣ್ಣ?']) assert.equal(I.isRepeatRequest(t), true, t);
  assert.equal(I.isRepeatRequest('ಮತ್ತೆ ಮಳೆ ಬರ್ತಿದೆ'), false);
  for (const t of ['ಟೀ ಬ್ರೇಕ್', 'tea kudiyona', 'ಸ್ವಲ್ಪ ರೆಸ್ಟ್ ಬೇಕು']) assert.equal(idle(t), 'break', t);
  for (const t of ['ಬ್ರೇಕ್ ಬೇಡ', 'ಟೀ ಬ್ರೇಕ್ ಆಮೇಲೆ']) assert.equal(idle(t), null, t);
  assert.equal(I.matchIntent('ಹೊರಡೋಣ', D.commands, ['start']).intent, 'start');
  assert.equal(I.matchIntent('ನಾಳೆ ಹೋಗೋಣ', D.commands, ['start']).intent, null);
});

test('language detection: Kannada script maps to kn; "Kannada" / "ಕನ್ನಡ" pick kn', () => {
  assert.equal(I.scriptLang('ನಿದ್ದೆ ಬರ್ತಿದೆ'), 'kn');
  assert.equal(I.scriptLang('ನಾನು ok'), 'kn');
  assert.equal(I.scriptLang('நான்'), 'ta');
  assert.equal(I.scriptLang('hello'), null);
  for (const t of ['Kannada', 'ಕನ್ನಡ', 'ಕನ್ನಡದಲ್ಲಿ', 'kannada please']) assert.equal(I.parseLanguage(t, D.languageNames), 'kn', t);
  assert.equal(I.parseLanguage('ಹೌದು', D.languageNames), null);
  assert.equal(I.parseLanguage('ಹೌದು', D.languageNames, { byScript: true }), 'kn');
  assert.equal(I.parseLanguage('पता नहीं', D.languageNames, { byScript: true }), null);
});

test('setup parsing: Kannada digits and words, names, fused routes', () => {
  assert.equal(I.parsePhone('೯೮೭೬೫ ೪೩೨೧೦').digits, '9876543210');
  assert.equal(I.parsePhone('ಒಂಬತ್ತು ಎಂಟು ಏಳು ಆರು ಐದು ನಾಲ್ಕು ಮೂರು ಎರಡು ಒಂದು ಸೊನ್ನೆ').digits, '9876543210');
  assert.equal(I.parseName('ನನ್ನ ಹೆಸರು ರಮೇಶ್').name, 'ರಮೇಶ್');
  const r = I.parseRoute('ಚೆನ್ನೈನಿಂದ ಬೆಂಗಳೂರಿಗೆ');
  assert.deepEqual([r.from, r.to], ['ಚೆನ್ನೈ', 'ಬೆಂಗಳೂರು']);
  const stops = JSON.parse(read('../public/stops.json'));
  assert.equal(I.matchRoute(r, stops.routes)?.id, 'nh48-che-blr');
  assert.equal(I.matchRoute(I.parseRoute('ಬೆಂಗಳೂರಿಂದ ಚೆನ್ನೈಗೆ'), stops.routes)?.reversed, true);
  assert.equal(I.matchRoute(I.parseRoute('Bengaluru inda Chennai ge'), stops.routes)?.reversed, true);
});

test('voice: Sarvam speaks and transcribes kn-IN; browser fallback speaks English then Hindi', () => {
  assert.ok(TTS_LANGS.has('kn-IN') && STT_LANGS.has('kn-IN'));
  assert.match(read('../public/cloud-voice.js'), /TTS_LANGS = new Set\(\[[^\]]*'kn-IN'/);
  assert.match(read('../public/cloud-voice.js'), /STT_LANGS = new Set\(\[[^\]]*'kn-IN'/);
  const wl = buildWhitelist(D);
  assert.ok(wl.has('kn-IN'));
  assert.equal(allowedText(D.lines.kn.consentSarvam, 'kn-IN', wl), true);
  assert.equal(allowedText(D.lines.kn.redWarning.replace('{name}', 'ರಮೇಶ್'), 'kn-IN', wl), true);
  assert.equal(allowedText('ಯಾವುದೋ ಬೇರೆ ಮಾತು', 'kn-IN', wl), false);
  assert.deepEqual(FALLBACK.kn, ['en', 'hi']);
  assert.equal(RATES.kn, 1.0);
  const only = (...k) => (x) => (k.includes(x) ? { name: x } : null);
  const p = planSpeech(D.lines.kn.redWarning.replace('{name}', 'ರಮೇಶ್'), 'kn', only('en', 'hi'), D);
  assert.equal(p.lang, 'en');
  assert.match(p.text, /Stop at the next dhaba/);
});

test('UI lists every language: pill, select, stored setting, fonts', () => {
  const html = read('../public/index.html');
  assert.match(html, /data-lang="kn" lang="kn">ಕನ್ನಡ</);
  assert.match(html, /<option value="kn">/);
  assert.match(html, /Noto\+Sans\+Kannada/);
  assert.match(read('../public/sw.js'), /Noto\+Sans\+Kannada/);
  assert.match(read('../public/app.js'), /kn: \['ರಾತ್ರಿ'/); // the spoken time of day
  assert.ok(Object.keys(D.langs).includes('kn')); // app.js reads its language list from lines.json langs
  assert.match(read('../public/styles.css'), /"Noto Sans Kannada"/);
});

test('no banned words in the Kannada copy or corpus', () => {
  const banned = ['c2FmZQ==', 'ZHJvd3M=', 'ZmF0aWd1ZQ==', 'YWxjb2hvbA==', 'ZGl6eg==', 'c2FhdGhp', 'aHVtc2FmYXI=', 'Y28tZHJpdmVy'].map((x) => Buffer.from(x, 'base64').toString());
  const all = (JSON.stringify(['lines', 'ui', 'questions', 'trips', 'memory'].map((b) => D[b].kn)) + read('./utterances-kn.json')).toLowerCase();
  for (const w of banned) assert.ok(!all.includes(w), w);
});

test('voice language question and commands in Kannada', async () => {
  const VC = await import('../public/lib/voicecmd.js');
  const opts = { names: D.languageNames, langs: Object.keys(D.langs) };
  assert.equal(VC.parseLanguageReply('ಕನ್ನಡ', opts), 'kn');
  assert.equal(VC.parseLanguageReply('Kannada', opts), 'kn');
  assert.equal(VC.parseLanguageReply('ನಾನು ಚೆನ್ನಾಗಿದ್ದೀನಿ', opts), 'kn'); // answered in Kannada script
  assert.equal(VC.languageAnswer({ status: 'speech', transcript: 'lang:kn', source: 'typed' }, opts), 'kn');
  assert.equal(VC.parseVoiceCommand('ಕನ್ನಡದಲ್ಲಿ ಮಾತಾಡಿ', opts)?.lang, 'kn');
  assert.equal(VC.parseVoiceCommand('Kannada alli maatadi', opts)?.lang, 'kn');
  assert.equal(VC.parseVoiceCommand('ಟ್ರಿಪ್ ಮುಗಿಸಿ', opts)?.cmd, 'end');
  assert.equal(VC.parseVoiceCommand('ಭಾಷೆ ಬದಲಾಯಿಸಿ', opts)?.cmd, 'lang');
  assert.equal(VC.parseVoiceCommand('ಟ್ರಿಪ್ ಮುಗಿಸಬೇಡಿ', opts), null); // fused negation: never a command
});

test('Tara remembers a Kannada answer, never a sleep word or an "I don\'t know"', async () => {
  const { captureSlot, SLEEP_LEX } = await import('../public/lib/flow.js');
  assert.deepEqual(captureSlot('home', 4, 'ನನ್ನ ಊರು ಮಂಡ್ಯ'), { slot: 'hometown', value: 'ಮಂಡ್ಯ' });
  assert.deepEqual(captureSlot('home', 4, 'ಮೈಸೂರಿಂದ'), { slot: 'hometown', value: 'ಮೈಸೂರು' });
  assert.deepEqual(captureSlot('home', 4, 'nanna ooru mandya'), { slot: 'hometown', value: 'mandya' });
  assert.equal(captureSlot('home', 4, 'ಗೊತ್ತಿಲ್ಲ'), null);
  assert.equal(captureSlot('music', 1, 'ನಿದ್ದೆ ಬರ್ತಿದೆ'), null);
  // sleep words only in the amber bank
  const banks = Object.entries(D.questions.kn).filter(([k]) => k !== 'amber').flatMap(([, v]) => [v].flat(Infinity).flatMap((x) => (typeof x === 'string' ? [x] : Object.values(x).flat())));
  for (const q of banks) assert.ok(!SLEEP_LEX.test(q), q);
});
