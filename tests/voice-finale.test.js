// Finale voice lane: voice ranking per platform, chunking of long lines, the language
// fallback (pa -> hi -> en, ta -> en -> hi), and the mic invariant with chunking: speak()
// resolves only after the LAST chunk has finished, so the mic never opens over the app's voice.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  pickVoiceFrom, chunkText, guardTimes, planSpeech, identifyLine, transliterate,
  speechRate, speechPitch, LOUD_PITCH, FALLBACK, SENTENCE_PAUSE, CLAUSE_PAUSE,
} from '../public/lib/speech.js';

const D = JSON.parse(fs.readFileSync(new URL('../public/lines.json', import.meta.url), 'utf8'));
const v = (name, lang, extra = {}) => ({ name, lang, voiceURI: extra.voiceURI || name, localService: true, default: false, ...extra });
// banned copy words, base64 so this file does not trip tests/wording.test.js
const BANNED = new RegExp(`\\b(${["c2FmZQ==","ZHJvd3NpbmVzcw==","ZmF0aWd1ZQ==","YWxjb2hvbA==","ZGl6emluZXNz","Y28tZHJpdmVy","c2FhdGhp","aHVtc2FmYXI="].map((b) => Buffer.from(b, 'base64').toString()).join('|')})\\b`, 'i');

// ---------- what each platform exposes (names as the browsers report them) ----------
const PLATFORMS = {
  androidChrome: [ // Google TTS engine: every Indian language it has data for, network-backed
    v('Google हिन्दी', 'hi-IN'), v('Google English India', 'en-IN'), v('Google ਪੰਜਾਬੀ', 'pa-IN'), v('Google தமிழ்', 'ta-IN'), v('Google US English', 'en-US'),
  ],
  iosSafari: [ // Apple voices; compact by default, Enhanced if downloaded; no Punjabi voice
    v('Lekha', 'hi-IN', { voiceURI: 'com.apple.voice.compact.hi-IN.Lekha' }), v('Lekha (Enhanced)', 'hi-IN', { voiceURI: 'com.apple.voice.enhanced.hi-IN.Lekha' }),
    v('Rishi', 'en-IN', { voiceURI: 'com.apple.voice.compact.en-IN.Rishi' }), v('Vani', 'ta-IN', { voiceURI: 'com.apple.voice.compact.ta-IN.Vani' }),
    v('Samantha', 'en-US', { default: true }), v('Eddy', 'en-US', { voiceURI: 'com.apple.eloquence.en-US.Eddy' }),
  ],
  macChrome: [ // macOS voices + Chrome's network Google voices (no en-IN / pa / ta Google voice)
    v('Lekha', 'hi-IN'), v('Rishi', 'en-IN'), v('Vani', 'ta-IN'), v('Samantha', 'en-US', { default: true }),
    v('Google हिन्दी', 'hi-IN', { localService: false }), v('Google US English', 'en-US', { localService: false }), v('Google UK English Female', 'en-GB', { localService: false }),
  ],
  windowsChrome: [ // Windows voices (Tamil only with the language pack) + Chrome's Google voices
    v('Microsoft Heera - English (India)', 'en-IN', { default: true }), v('Microsoft Kalpana - Hindi (India)', 'hi-IN'),
    v('Google हिन्दी', 'hi-IN', { localService: false }), v('Google US English', 'en-US', { localService: false }),
  ],
  edge: [ // Microsoft Natural (neural, online) voices
    v('Microsoft Heera - English (India)', 'en-IN', { default: true }), v('Microsoft Kalpana - Hindi (India)', 'hi-IN'),
    v('Microsoft Swara Online (Natural) - Hindi (India)', 'hi-IN', { localService: false }),
    v('Microsoft Neerja Online (Natural) - English (India)', 'en-IN', { localService: false }),
    v('Microsoft Pallavi Online (Natural) - Tamil (India)', 'ta-IN', { localService: false }),
  ],
};

test('ranking per platform: the voice each language gets', () => {
  const pick = (p, l, o) => pickVoiceFrom(PLATFORMS[p], l, o)?.name ?? null;
  assert.equal(pick('androidChrome', 'pa-IN'), 'Google ਪੰਜਾਬੀ');
  assert.equal(pick('androidChrome', 'en-IN'), 'Google English India');
  assert.equal(pick('iosSafari', 'hi-IN'), 'Lekha (Enhanced)'); // enhanced beats compact
  assert.equal(pick('iosSafari', 'pa-IN'), null);               // no Punjabi voice on iOS
  assert.equal(pick('iosSafari', 'ta-IN'), 'Vani');
  assert.equal(pick('macChrome', 'hi-IN'), 'Google हिन्दी');
  assert.equal(pick('macChrome', 'en-IN'), 'Rishi');             // exact region beats Google en-US
  assert.equal(pick('windowsChrome', 'ta-IN'), null);
  assert.equal(pick('edge', 'hi-IN'), 'Microsoft Swara Online (Natural) - Hindi (India)');
  assert.equal(pick('edge', 'en-IN'), 'Microsoft Neerja Online (Natural) - English (India)');
  assert.equal(pick('edge', 'ta-IN'), 'Microsoft Pallavi Online (Natural) - Tamil (India)');
});

test('ranking: offline, a local voice beats a network voice that cannot speak', () => {
  assert.equal(pickVoiceFrom(PLATFORMS.windowsChrome, 'hi-IN', { online: false }).name, 'Microsoft Kalpana - Hindi (India)');
  assert.equal(pickVoiceFrom(PLATFORMS.edge, 'hi-IN', { online: false }).name, 'Microsoft Kalpana - Hindi (India)');
  // the only voice is a network one: still picked (better than silence)
  assert.equal(pickVoiceFrom(PLATFORMS.edge, 'ta-IN', { online: false }).name, 'Microsoft Pallavi Online (Natural) - Tamil (India)');
});

test('ranking: robotic voices (compact, eSpeak) lose to any plain voice; Siri beats plain', () => {
  assert.equal(pickVoiceFrom([v('eSpeak Hindi', 'hi-IN'), v('Kalpana', 'hi-IN')], 'hi-IN').name, 'Kalpana');
  assert.equal(pickVoiceFrom([v('Rishi', 'en-IN', { voiceURI: 'x.compact.Rishi' }), v('Veena', 'en-IN')], 'en-IN').name, 'Veena');
  assert.equal(pickVoiceFrom([v('Rishi', 'en-IN'), v('Aman (Siri)', 'en-IN')], 'en-IN').name, 'Aman (Siri)');
});

test('rate and pitch per language; loud lines slower and slightly higher', () => {
  assert.equal(speechRate('pa-IN'), 1.0);
  assert.equal(speechRate('ta-IN'), 1.0);
  assert.equal(speechRate('hi-IN'), 1.08);
  for (const l of ['en-IN', 'hi-IN', 'pa-IN', 'ta-IN', 'kn-IN']) {
    assert.equal(speechPitch(l), 1.0);
    assert.equal(speechPitch(l, { loud: true }), LOUD_PITCH);
    assert.equal(speechRate(l, { loud: true }), 1.0);
  }
});

// ---------- chunking ----------
test('chunking: short lines stay whole, long consent lines split at sentences and commas', () => {
  for (const [l, lines] of Object.entries(D.lines)) {
    assert.equal(chunkText(lines.askRoute).length, 1, l);
    const parts = chunkText(lines.consent);
    assert.ok(parts.length >= 6, `${l} consent: ${parts.length} chunks`);
    // no words lost or reordered
    assert.equal(parts.map((p) => p.text).join(' '), lines.consent.replace(/\s+/g, ' ').trim(), l);
    // every chunk short enough for Chrome's ~15 s Google-voice cut-off
    for (const p of parts) assert.ok(p.text.length <= 120, `${l}: ${p.text}`);
    assert.equal(parts.at(-1).pause, 0);
    assert.ok(parts.slice(0, -1).every((p) => p.pause === SENTENCE_PAUSE || p.pause === CLAUSE_PAUSE));
  }
  // a decimal is not a sentence end
  assert.ok(chunkText('Your replies are 1.4× slower than at the start of the trip, so let us stop at the next dhaba for tea.').every((p) => !/^4×/.test(p.text)));
  assert.deepEqual(chunkText(''), []);
});

test('mic guard: per-chunk backup timer keeps the old formula and never exceeds 60 s', () => {
  const g = guardTimes('a'.repeat(40), 1.08);
  assert.equal(g.readMs, 1500 + 40 * 55);
  assert.equal(g.firstCheck, g.readMs * 2 + 4000);
  assert.ok(g.cap >= g.firstCheck);
  assert.equal(guardTimes('a'.repeat(5000), 1).cap, 60000);
});

// ---------- language fallback ----------
const only = (...keys) => (k) => (keys.includes(k) ? { name: k } : null);
const sample = { name: 'ਗੁਰਪ੍ਰੀਤ', value: '5', route: 'Delhi', stop: 'ਢਾਬਾ', km: '12', min: '20', x: '1.4', time: '10:30' };
const fillT = (t) => t.replace(/\{(\w+)\}/g, (_, n) => sample[n]);

test('fallback: every pa, ta and kn line has a hi / en version that is spoken instead', () => {
  for (const lang of ['pa', 'ta', 'kn']) {
    const strings = Object.values(D.lines[lang]).flatMap((x) => (typeof x === 'string' ? [x] : Array.isArray(x) ? x : []));
    const qs = (o) => (typeof o === 'string' ? [o] : Object.values(o).flatMap(qs));
    for (const t of [...strings, ...qs(D.questions[lang])]) {
      const p = planSpeech(fillT(t), lang, only('hi', 'en'), D);
      assert.equal(p.mode, 'fallback', `${lang}: ${t}`);
      assert.equal(p.lang, FALLBACK[lang][0]);
      assert.ok(!/[਀-੿]/.test(p.text) || p.lang !== 'hi', `Gurmukhi left in Hindi: ${p.text}`);
    }
  }
});

test('fallback: chain order, native first, caption when nothing fits', () => {
  const line = fillT(D.lines.pa.tripStart);
  assert.equal(planSpeech(line, 'pa', only('pa', 'hi'), D).mode, 'native');
  const hi = planSpeech(line, 'pa', only('hi'), D);
  assert.equal(hi.text, 'चलो गुरप्रीत भाई। पहले दो छोटी बातें।'); // name transliterated to Devanagari
  assert.equal(planSpeech(line, 'pa', only('en'), D).lang, 'en');
  assert.equal(planSpeech(fillT(D.lines.ta.help), 'ta', only('hi', 'en'), D).lang, 'en'); // Tamil -> English first
  assert.equal(planSpeech(fillT(D.lines.kn.help), 'kn', only('hi', 'en'), D).lang, 'en'); // Kannada -> English first
  assert.equal(planSpeech(fillT(D.lines.kn.help), 'kn', only('kn', 'en'), D).mode, 'native'); // a kn-IN voice speaks Kannada
  assert.deepEqual(planSpeech(line, 'pa', only(), D), { mode: 'caption' });
  assert.deepEqual(planSpeech('ਕੋਈ ਹੋਰ ਗੱਲ', 'pa', only('hi'), D), { mode: 'caption' }); // not a known line
  // the alarm line "{name} {honorific}! {sayOk}"
  const alarm = planSpeech(`ਗੁਰਪ੍ਰੀਤ ${D.langs.pa.honorific}! ${D.ui.pa.sayOk}`, 'pa', only('hi'), D);
  assert.equal(alarm.text, `गुरप्रीत ${D.langs.hi.honorific}! ${D.ui.hi.sayOk}`);
  // questions keep their index
  assert.equal(planSpeech(D.questions.pa.chai[3], 'pa', only('hi'), D).text, D.questions.hi.chai[3]);
  assert.deepEqual(identifyLine(fillT(D.lines.pa.chaiBreak), 'pa', D).vars, { min: '20' });
  assert.equal(transliterate('ਗੁਰਪ੍ਰੀਤ', 'pa', 'hi'), 'गुरप्रीत');
  assert.equal(transliterate('Ravi', 'pa', 'hi'), 'Ravi');
});

test('no banned words in the new voice code', () => {
  for (const f of ['../public/lib/speech.js', '../public/voice.js']) assert.ok(!BANNED.test(fs.readFileSync(new URL(f, import.meta.url), 'utf8')), f);
});

// ---------- speak() with a fake speech engine: the mic invariant with chunking ----------
let clock = 0;
const spoken = [];
const synth = {
  speaking: false, pending: false, cur: null,
  getVoices: () => synth.voices, voices: [], addEventListener() {},
  speak(u) { spoken.push(u); synth.cur = u; synth.speaking = true; },
  cancel() { const u = synth.cur; synth.cur = null; synth.speaking = false; u?.onerror?.({ error: 'interrupted' }); },
};
const endCurrent = () => { const u = synth.cur; synth.cur = null; synth.speaking = false; u.onend(); };
class Utt { constructor(text) { this.text = text; } }

async function loadVoice(voices) {
  synth.voices = voices;
  globalThis.window = { speechSynthesis: synth, isSecureContext: true };
  globalThis.SpeechSynthesisUtterance = Utt;
  Object.defineProperty(globalThis, 'performance', { value: { now: () => clock }, configurable: true });
  const V = await import(`../public/voice.js?${Math.random()}`);
  V.setLineData(D);
  return V;
}
const tick = async (ms) => { for (let t = 0; t < ms; t += 50) { clock += 50; mock.timers.tick(50); await Promise.resolve(); } };
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

test('mic invariant: speak() ends only after the last chunk, pauses included', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    spoken.length = 0;
    const V = await loadVoice([v('Google हिन्दी', 'hi-IN')]);
    let resolved = null;
    V.speak(D.lines.hi.consent, 'hi-IN', { volume: 0.9, rate: speechRate('hi-IN') }).then((r) => { resolved = r; });
    await settle();
    const n = chunkText(D.lines.hi.consent).length;
    for (let i = 0; i < n; i++) {
      await tick(1000);
      assert.equal(spoken.length, i + 1, `chunk ${i} queued alone`);
      assert.equal(resolved, null, `still speaking at chunk ${i}`);
      assert.equal(V.isSpeaking(), true);
      endCurrent();
      await settle();
      if (i < n - 1) { assert.equal(resolved, null, 'not done during the pause'); assert.equal(V.isSpeaking(), true); }
    }
    await settle();
    assert.equal(resolved?.spoken, true);
    assert.equal(V.isSpeaking(), false);
    assert.equal(spoken[0].rate, 1.08);
    assert.equal(spoken[0].pitch, 1.0);
  } finally { mock.timers.reset(); }
});

test('mic invariant: a lost onend waits while the voice is still audible, then moves on', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    spoken.length = 0;
    const V = await loadVoice([v('Google हिन्दी', 'hi-IN')]);
    let resolved = null;
    const text = 'आ '.repeat(100).trim(); // one long chunk with no comma: cap > first check
    assert.equal(chunkText(text).length, 1);
    assert.ok(guardTimes(text, 1.08).cap > guardTimes(text, 1.08).firstCheck + 4000);
    V.speak(text, 'hi-IN', { volume: 0.9 }).then((r) => { resolved = r; });
    await settle();
    const { firstCheck } = guardTimes(text, 1.08);
    await tick(firstCheck + 3000); // past the first check, engine still speaking, onend never comes
    assert.equal(resolved, null, 'mic stays closed while synth.speaking');
    synth.speaking = false; synth.cur = null; // audio stops, onend lost
    await tick(600);
    assert.equal(resolved?.spoken, true);
    // stuck engine (speaking forever): bounded by the cap
    let r2 = null;
    V.speak(text, 'hi-IN', { volume: 0.9 }).then((r) => { r2 = r; });
    await settle();
    await tick(guardTimes(text, 1.08).cap + 1000);
    assert.ok(r2, 'a stuck engine never hangs the trip');
  } finally { mock.timers.reset(); synth.speaking = false; }
});

test('barge-in: cancelSpeech during a pause ends the line and queues nothing more', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    spoken.length = 0;
    const V = await loadVoice([v('Google हिन्दी', 'hi-IN')]);
    let resolved = null;
    V.speak(D.lines.hi.consent, 'hi-IN', { volume: 0.9 }).then((r) => { resolved = r; });
    await settle();
    endCurrent(); // first chunk done, now in the pause
    await settle();
    V.cancelSpeech();
    await settle();
    assert.ok(resolved);
    await tick(2000);
    assert.equal(spoken.length, 1);
  } finally { mock.timers.reset(); }
});

test('speak(): Punjabi line on a phone with only a Hindi voice is spoken in Hindi', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    spoken.length = 0;
    const V = await loadVoice([v('Lekha', 'hi-IN')]);
    assert.equal(V.hasVoice('pa-IN'), true); // app.js then skips its "no voice" chime and banner
    let resolved = null;
    V.speak(fillT(D.lines.pa.tripStart), 'pa-IN', { volume: 0.9, rate: speechRate('pa-IN') }).then((r) => { resolved = r; });
    await settle();
    assert.equal(spoken[0].text, 'चलो गुरप्रीत भाई। पहले दो छोटी बातें।');
    assert.equal(spoken[0].lang, 'hi-IN');
    assert.equal(spoken[0].rate, speechRate('hi-IN'));
    endCurrent(); await settle();
    assert.equal(resolved.mode, 'fallback');
  } finally { mock.timers.reset(); }
});

test('speak(): no voice at all reads the caption for its reading time, nothing spoken', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    spoken.length = 0;
    const V = await loadVoice([v('Thomas', 'fr-FR')]);
    assert.equal(V.hasVoice('ta-IN'), false);
    let resolved = null;
    const text = D.lines.ta.askRoute;
    V.speak(text, 'ta-IN').then((r) => { resolved = r; });
    await settle();
    await tick(Math.min(1500 + text.length * 55, 8000) - 200);
    assert.equal(resolved, null);
    await tick(400);
    assert.deepEqual([resolved.spoken, resolved.mode, spoken.length], [false, 'caption', 0]);
  } finally { mock.timers.reset(); }
});
