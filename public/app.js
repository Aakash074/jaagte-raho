// Jaagte Raho: orchestration. One sequential "conductor" loop owns the mic and the speaker,
// so speaking, listening and the alarm never race each other.
// Every reply is live voice. Demo mode only shortens the timers.

import * as V from './voice.js';
import { createScene } from './scene.js';
import { createOrb } from './orb.js';
import { createDial } from './dial.js';
import { scoreReply, computeBaseline, isUnclear, reasons, breakdownText, wordCount, wordsPerSecond } from './lib/scoring.js';
import { initialState, applyBand, applyMiss, dialTone, stepsDown, levelWordKey } from './lib/levels.js';
import { timings, nextCheckinAt, intervalFor, kmTravelled } from './lib/schedule.js';
import { matchIntent, alarmDecision, parseYesNo, parseConfirm, orientRoute, saysNotOk, isRepeatRequest, parsePhone, spellDigits, parseName, parseRoute, matchRoute, nextStop, fill } from './lib/intent.js';
import { noiseFloor, voiceThreshold, answerOnset, answerLatency, pauseStats, peaksPerSecond, relativeLoudness, answerShape } from './lib/signals.js';
import { assessReply, noisePolicy, noiseRobust } from './lib/vad.js';
import { startPause, pauseStatus, probeDue, micBack, onVisibility } from './lib/callpause.js';
import { mountNoiseMeter } from './noise-meter.js';
import { smsView, contactLinks, maskPhone } from './lib/sms.js';
import { plainBreakdown, ARROW } from './lib/plain.js';
import { speechRate } from './lib/speech.js';
// finale depth: demo Try-it simulations, dead-zone mode, live answer gauge (logic in lib/, tests in tests/depth.test.js)
import { initialSim, armSim, takeNext, simulateSlow, simAllowed, SIM_LOG } from './lib/simulate.js';
import { createAnswerBar } from './answerbar.js';
import { mountEars } from './ears.js';
import { earsParam } from './lib/ears.js';
import { createTryIt } from './tryit.js';
import { inputMode, isNetworkFailure, countsAsAnswer, offlineMeasures, scoreOffline, offlineBreakdown, ALARM_RUN_MS } from './lib/offline.js';
import { ladderNodes, ladderState, cursorText, smsDue, cabDue, CAB_LEAD_MS } from './lib/ladder.js';
import { heldStopNow, stopForCheckin } from './lib/stops.js';
import { traceRows, verdict } from './lib/trace.js';
import { alertText } from './lib/smstext.js';
import { createTypedInput, chipsFor, bannerKey, NO_VOICE_ERRORS, ERRORS_BEFORE_TYPED } from './typed.js';
import { recordTrip, openTrips } from './trips.js';
import { queueAlert } from './db-client.js';
import { parseVoiceCommand, commandGate, languageAnswer, languageChips, nextVoice } from './lib/voicecmd.js';
import { classifyListen, windowEnd, countsAsMiss, deadZoneDecision } from './lib/listen.js';
// finale flow: rotating micro-chats, gated sleep words, Tara's memory (docs/finale-flow-spec.md)
import { chooseQuestion, chooseAmber, prevStop, namedStop, captureSlot } from './lib/flow.js';
import { memory } from './lib/memory.js';
import { profileId, loadRecord, learnedBaseline, blendBaseline, recordReply, sampleRecord, baselineNote } from './lib/baseline.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];
const STOP = Symbol('stop');

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: run without persistence */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

// W2: his baseline across trips (lib/baseline.js). Numbers only, this phone only, never awaited.
const baseLs = () => { try { return globalThis.localStorage || null; } catch { return null; } };
const baseId = () => profileId(store.get('jr.session'));
function learnedFor(when) {
  try {
    if (S.profile?.demoPreset) return learnedBaseline(sampleRecord(), when, { sample: true }); // demo: SAMPLE, never stored
    return learnedBaseline(loadRecord(baseLs(), baseId()), when);
  } catch { return null; }
}
function learnReply(m, res, calibrating) {
  try { recordReply(baseLs(), baseId(), m, { trip: S.trip.startedAt, band: res.band, calibrating, demo: Boolean(S.profile?.demoPreset || S.demo) }); } catch { /* never blocks a check-in */ }
}
const tripBaseline = (tr) => blendBaseline(tr.learned || null, computeBaseline(tr.samples));

const params = new URLSearchParams(location.search);
const S = {
  data: null, stops: null,
  demo: params.get('demo') === '1' || (params.get('demo') !== '0' && store.get('jr.demo') === true), // the URL never persists
  // one setting for the screen language and the voice (STT + TTS); English by default
  lang: typeof store.get('jr.lang') === 'string' && store.get('jr.lang') ? store.get('jr.lang') : 'hi', // Hindi by default until he picks; checked against lines.json langs at boot
  profile: null, trip: null,
  phase: 'boot', running: false, stopped: false,
  sms: 'key not set', esc: null, wakeLock: null, banners: new Map(),
  sim: initialSim(), // demo Try-it controls (lib/simulate.js)
};
const T = () => timings(S.demo);
const L = () => S.data.lines[S.lang];
const U = () => S.data.ui[S.lang];
const code = () => S.data.langs[S.lang].code;
const hon = () => S.data.langs[S.lang].honorific;
const name = () => S.profile?.name || '';

// ---------------------------------------------------------------- UI primitives
function showScreen(id) {
  for (const s of ['screenStart', 'screenError', 'screenLive', 'tripEnd']) $(s).hidden = s !== id;
  scrollTo(0, 0);
}
function setCaption(text) {
  S.captionRe = null;
  const el = $('caption');
  if (el.textContent === text) return;
  el.textContent = text;
  // never truncated: long lines (consent, Tamil stop lines) step the type down instead of clamping
  const n = [...String(text || '')].length;
  el.classList.toggle('long', n > 95 && n <= 180);
  el.classList.toggle('xlong', n > 180);
  el.classList.add('swap');
  requestAnimationFrame(() => el.classList.remove('swap')); // 150 ms fade-in
}
function setHeard(text) {
  $('heard').textContent = text || '';
  if (text) { S.heardUntil = 0; $('heardChip').hidden = true; } // never both: live words replace the chip
}
// Mic level far below his own start-of-trip loudness for 3 replies in a row: "आवाज़ कम है, फ़ोन पास रखें".
// Only when loudness was measured (no meter or a typed answer: skipped). Display only; the score is unchanged.
const QUIET_RATIO = 0.4, QUIET_REPLIES = 3;
function quietCheck(ratio) {
  if (ratio == null) return;
  S.quietRun = ratio < QUIET_RATIO ? (S.quietRun || 0) + 1 : 0;
  if (S.quietRun >= QUIET_REPLIES) { const [t, b] = U().quietMic; banner('quiet', 'warn', t, b); }
  else if (S.quietRun === 0) banner('quiet');
}
// The heard chip: what it heard (or read) and what that did, for 8 s. Display only.
function showHeardChip(line1, line2) {
  setHeard('');
  $('hcLine1').textContent = line1; $('hcLine1').lang = S.lang;
  $('hcLine2').textContent = line2 || ''; $('hcLine2').lang = S.lang;
  const c = $('heardChip');
  c.hidden = false;
  c.classList.remove('enter'); void c.offsetWidth; c.classList.add('enter');
  S.heardUntil = Date.now() + 8000;
}
const secs = (ms) => (ms / 1000).toFixed(1);
function replyLine(e) {
  const hc = U().heardChip;
  if (e.typed && e.latencyMs == null) return U().typed.notTimed;
  if (e.latencyMs == null) return '';
  const usual = e.baseline?.latencyMs;
  return fill(hc.answeredIn, { s: secs(e.latencyMs) }) + (usual && e.kind !== 'calibration' ? ` · ${fill(hc.usual, { s: secs(usual) })}` : '');
}
let scene = null, orb = null, dial = null, startDial = null;
function setVoiceState(state) {
  $('gauge').dataset.state = state;
  S.voiceState = state;
  orb?.setState(S.trip?.alarm ? 'alarm' : state);
  $('stateWord').textContent = state === 'listening' ? U().listening : state === 'speaking' ? U().speaking : state === 'thinking' ? U().thinking : U().idleState;
}

// What the cluster shows. Nothing is claimed before the baseline exists:
// "setup" during setup and calibration, "paused" during a chai break.
function displayLevel() {
  const tr = S.trip;
  if (!tr) return 'setup';
  if (tr.alarm) return 'red';
  if (tr.pausedUntil) return 'paused';
  if (tr.calibDone < 2 && tr.level === 'steady') return 'calibrating';
  return tr.level;
}
const levelColor = (lvl) => getComputedStyle(document.documentElement).getPropertyValue(lvl === 'red' ? '--lvl-alarm' : lvl === 'amber' ? '--lvl-warn' : '--lvl-ok').trim();
// "रात 2:14", "2:14 at night": 12-hour time with the part of day, for speech
const DAYPART = { en: ['in the night', 'in the morning', 'in the afternoon', 'in the evening'], hi: ['रात', 'सुबह', 'दोपहर', 'शाम'], pa: ['ਰਾਤ', 'ਸਵੇਰੇ', 'ਦੁਪਹਿਰੇ', 'ਸ਼ਾਮ'], ta: ['ராத்திரி', 'காலை', 'மதியம்', 'சாயங்காலம்'], kn: ['ರಾತ್ರಿ', 'ಬೆಳಿಗ್ಗೆ', 'ಮಧ್ಯಾಹ್ನ', 'ಸಂಜೆ'] };
function spokenTime(ms, lang) {
  const d = new Date(ms); const h = d.getHours(); const m = String(d.getMinutes()).padStart(2, '0');
  const part = (DAYPART[lang] || DAYPART.en)[h < 4 || h >= 20 ? 0 : h < 12 ? 1 : h < 17 ? 2 : 3]; // 4:30 is morning
  const hm = `${h % 12 || 12}:${m}`;
  return lang === 'en' ? `${hm} ${part}` : `${part} ${hm}`;
}
function setBand(score) {
  $('gauge').dataset.band = score == null ? '' : score >= 75 ? 'steady' : score >= 40 ? 'amber' : 'red';
}
function setLevel(level) {
  const g = $('gauge');
  const shown = level === 'calibrating' || level === 'paused' ? 'setup' : level;
  if (g.dataset.level !== shown) {
    g.dataset.level = shown; S.dialColor = levelColor(shown); orb?.setTint(shown === 'amber' || shown === 'red' ? 'warn' : 'ok');
    // level change: the bezel glow cross-fades and the level word slides up
    g.classList.remove('glow-swap'); void g.offsetWidth; g.classList.add('glow-swap');
    const w = $('levelWord'); w.classList.remove('enter'); void w.offsetWidth; w.classList.add('enter');
  }
  $('twiceChip').hidden = true; // the level word already says "slow twice in a row"
  const scoredDone = S.trip ? S.trip.log.filter((e) => e.kind !== 'calibration').length : 0;
  $('levelWord').textContent = U()[levelWordKey(level, { scoredDone, redTwice: S.trip?.redTwice })] || '';
  const lastScored = S.trip ? [...S.trip.log].reverse().find((e) => e.kind !== 'calibration' || e.missed) : null;
  // after red, a good answer steps down to amber: say it is improving instead of a bare 100 under an amber word
  $('levelSub').textContent = level === 'red' ? fill(U().stepDown, { n: stepsDown('red') })
    : level === 'amber' && lastScored && !lastScored.missed && lastScored.band === 'steady' ? U().recovering : '';
  // at level red the level wins over the band: red digits and a red arc (amber / steady keep the band)
  const tone = dialTone(level, null) || g.dataset.band || null;
  if (tone && tone !== S.arcTone) { S.arcTone = tone; dial?.recolor(levelColor(tone)); }
  // steady and amber are already named by the bright zone word on the dial: keep the level word for screen readers only
  dial?.setActiveZone(level === 'red' ? 0 : level === 'amber' ? 1 : level === 'steady' ? 2 : -1);
  if (level === 'paused') $('levelWord').textContent = '';
  $('dialWord').textContent = level === 'paused' ? '' : level === 'calibrating' ? U().baselineLabel : U().alertLabel;
  document.querySelector('meta[name="theme-color"]').content = level === 'red' ? '#1A0705' : '#0B0F14';
}
const refreshLevel = () => setLevel(displayLevel());

// ---------------------------------------------------------------- the dial + odometer
// Rolling odometer: one 0-9 strip per digit column, staggered right to left.
// Barlow Condensed 600 digit advances (em), measured in Chrome
const ODO_W = { 0: 0.45, 1: 0.3, 2: 0.43, 3: 0.43, 4: 0.46, 5: 0.43, 6: 0.43, 7: 0.4, 8: 0.44, 9: 0.43 };
function renderOdo(text) {
  const el = $('scoreNum');
  if (!/^\d{1,3}$/.test(text)) {
    el.innerHTML = '';
    const span = document.createElement('span');
    span.className = text === '---' ? 'odo-text odo-dash' : 'odo-text';
    span.textContent = text === '---' ? '— —' : text;
    el.append(span);
    el.dataset.mode = 'text';
    $('odoUnit').hidden = true;
    $('scoreSr').textContent = text === '---' ? '' : text;
    return;
  }
  if (el.dataset.mode !== 'digits') {
    el.innerHTML = [0, 1, 2].map(() => `<span class="col"><span class="strip">${[...'0123456789'].map((d) => `<span>${d}</span>`).join('')}</span></span>`).join('');
    el.dataset.mode = 'digits';
  }
  $('odoUnit').hidden = false;
  const digits = text.padStart(3, ' ');
  [...el.querySelectorAll('.col')].forEach((col, i) => {
    const ch = digits[i];
    col.classList.toggle('off', ch === ' ');
    // proportional figures: each column is as wide as its own digit, so "50" never reads "5 0"
    if (ch !== ' ') col.style.width = `${ODO_W[ch]}em`; else col.style.removeProperty('width');
    const strip = col.firstChild;
    strip.style.transitionDelay = `${(2 - i) * 40}ms`;
    strip.style.transform = `translateY(-${(ch === ' ' ? 0 : Number(ch)) * 1.2}em)`;
  });
  $('scoreSr').textContent = `${U().alertLabel} ${text}/100`; // screen readers get the value, not the digit strips
}
// score null parks the needle with no arc; readout is the odometer text
function setDial(score, readout, opts) {
  if (score == null) setBand(null);
  const lvl = $('gauge').dataset.level;
  const tone = dialTone(lvl, score);
  if (tone) S.arcTone = tone;
  dial?.set(score, tone ? levelColor(tone) : S.dialColor || levelColor(lvl), opts);
  renderOdo(readout != null ? readout : score == null ? '---' : String(Math.round(score)));
}

function showConfirm(text) { $('confirmValue').textContent = text; $('confirmValue').hidden = !text; }

function banner(key, tone, label, text, action = null) {
  if (!label) S.banners.delete(key); else S.banners.set(key, { tone, label, text, action });
  const box = $('banners');
  box.replaceChildren(...[...S.banners.values()].map((b) => {
    const el = document.createElement('div');
    el.className = `banner ${b.tone}`;
    const l = document.createElement('b'); l.textContent = b.label;
    const t = document.createElement('span'); t.textContent = b.text; t.lang = S.lang;
    el.append(l, t);
    if (b.action) { // at most one action, e.g. "Try voice again"
      const a = document.createElement('button');
      a.type = 'button'; a.className = 'secondary banner-action'; a.textContent = b.action.label; a.lang = S.lang;
      a.onclick = b.action.run;
      el.append(a);
    }
    return el;
  }));
}

const ERRORS = {
  unsupported: [{ en: 'Open in Chrome', hi: 'Chrome में खोलो' }, 'This browser has no speech recognition. Open this page in Google Chrome (desktop or Android).'],
  insecure: [{ en: 'Needs an https link', hi: 'https लिंक चाहिए' }, 'The microphone needs https:// or http://localhost. Open the app from localhost:3000.'],
  'mic-denied': [{ en: 'Microphone not allowed', hi: 'माइक की इजाज़त नहीं मिली' }, "Allow the microphone for this site in your browser's site settings, then tap retry."],
  'no-mic': [{ en: 'No microphone found', hi: 'माइक नहीं मिला' }, 'No microphone found. Connect one, then tap retry.'],
  'other-tab': [{ en: 'Trip running in another tab', hi: 'दूसरे टैब में सफ़र चल रहा है' }, 'A trip is already running in another tab. Use that tab, or close it and tap retry.'],
  consent: [{ en: 'No permission given', hi: 'इजाज़त नहीं दी' }, 'Jaagte Raho needs your OK to measure voice timing. Tap retry to set up again.'],
  error: [{ en: 'Something went wrong', hi: 'कुछ गड़बड़ हुई' }, 'Something went wrong. Tap retry; your trip is saved.'],
};
// banner labels and texts in the current language (English if lines.json has not loaded yet)
const UB_EN = { noVoice: ['No voice', 'No {lang} voice on this device. Lines are shown on screen.'], mic: 'Microphone', micUnavailable: 'Microphone unavailable. Retrying…', micLost: 'Microphone disconnected. Reconnecting…', micAllow: 'Allow the microphone in the browser prompt to continue.', hidden: ['Tab was hidden', 'Keep this tab open and in front.'], offline: 'Offline', speech: 'Speech', sound: 'Sound', sms: 'SMS' };
const UB = () => (S.data && U().banners) || UB_EN;
function showFatal(kind) {
  S.stopped = true;
  V.stopAlarm(); V.cancelSpeech(); stopHearing(); // also releases a pending tap / type answer, so begin() is free again
  banner('sound');
  $('alarm').hidden = true;
  const loc = (S.data && U().errors) || null;
  const [title, body] = (loc && (loc[kind] || loc.error)) || [(ERRORS[kind] || ERRORS.error)[0].en, (ERRORS[kind] || ERRORS.error)[1]];
  $('errTitle').textContent = title;
  $('errBody').textContent = body;
  showScreen('screenError');
  const retry = $('retryBtn');
  if (kind === 'unsupported') {
    retry.textContent = U().copyLink;
    retry.onclick = async () => {
      try { await navigator.clipboard.writeText(location.href); retry.textContent = U().copied; } catch { retry.textContent = location.host; }
    };
  }
  if (kind === 'mic-denied' && S.profile) V.speak(L().micDenied, code()).catch(() => {});
}

class Fatal extends Error { constructor(kind) { super(kind); this.kind = kind; } }

// ---------------------------------------------------------------- voice wrappers
async function say(text, { loud = false, re = null, urgent = false } = {}) {
  if (S.stopped) throw STOP;
  setCaption(text);
  S.captionRe = re; // rebuilds this line in the current language on a switch
  setVoiceState('speaking');
  const voiced = V.hasVoice(code());
  if (!voiced && V.voicesReadyNow()) V.chime(); // no voice (pa/ta on desktop): a chime at the start of the line, not after it
  // urgent (the alarm only): fades out whatever Tara is saying; every other line waits its turn (voice.js queue)
  const r = await V.speak(text, code(), { volume: loud ? 1 : 0.9, rate: speechRate(code(), { loud }), urgent });
  if (!r.spoken && V.voicesReadyNow()) {
    banner('voice', 'warn', UB().noVoice[0], fill(UB().noVoice[1], { lang: S.data.langs[S.lang].name }));
    if (voiced) V.chime(); // a voice existed but failed: chime now
  }
  setVoiceState('idle');
  if (S.ladderArm) { S.ladderArm = false; S.ladderQ = { askedAt: Date.now(), reaskAt: null }; }
  if (S.stopped) throw STOP;
  return r;
}

const waitOnline = () => new Promise((res) => { if (navigator.onLine) return res(); window.addEventListener('online', res, { once: true }); });
let backoff = 0;

// One listen. Errors never end a trip: during a trip (or while waiting for "start") a lost
// mic, a phone call or a network drop shows a banner and retries with backoff, and the
// caller keeps its no-answer ladder running, so silence still reaches the alarm and the SMS.
// Before a trip exists, a denied or missing mic is a setup error screen.
async function hear({ quiet = false, ...opts } = {}) {
  if (S.stopped) throw STOP;
  // one precedence (lib/offline.js inputMode): dead zone (mic level + tap chips) > tap/type > recogniser
  const mode = inputMode({ typedWhy: S.typed, online: navigator.onLine, dz: S.dz, now: Date.now(), micOk: V.meterRunning(), inTrip: Boolean(S.trip) });
  if (mode === 'typed') return hearTyped({ quiet, ...opts });
  setVoiceState(quiet ? 'idle' : 'listening');
  if (!quiet) setHeard('');
  if (mode === 'dead-zone' && !S.dz) enterDeadZone(navigator.onLine ? 'speech' : 'offline');
  const voiceOnly = mode === 'dead-zone';
  const r = voiceOnly ? await hearDeadZone({ quiet, ...opts })
    : await V.listen({ lang: code(), silenceMs: T().silenceMs, ...opts, onInterim: quiet ? null : setHeard });
  if (S.stopped) throw STOP;
  if (!voiceOnly && S.dz?.why === 'speech' && r.status !== 'error') leaveDeadZone(); // the speech service is back
  setVoiceState(quiet ? 'idle' : 'thinking');
  // speech service unreachable (offline or venue Wi-Fi): enter the dead zone and decide this same listen from the mic level
  if (S.trip && !voiceOnly && isNetworkFailure(r)) {
    enterDeadZone(navigator.onLine ? 'speech' : 'offline');
    const left = opts.deadline ? opts.deadline - performance.now() : null;
    return hear({ quiet, ...opts, ...(left != null ? { maxWaitMs: Math.max(300, Math.min(opts.maxWaitMs ?? left, left)) } : {}) });
  }
  if (r.status !== 'error') {
    S.errRun = 0; S.lastSource = 'voice';
    if (backoff) { backoff = 0; banner('mic'); banner('net'); if (S.trip) event('listening-restored'); }
    return r;
  }
  // no recognition, mic denied or missing: never a dead end, answers come by tap or text instead
  if (NO_VOICE_ERRORS.has(r.error)) { enterTyped(r.error); return hearTyped({ quiet, ...opts }); }
  const inTrip = Boolean(S.trip) || S.phase === 'ready';
  if (r.error === 'network') {
    // only a browser that says it is offline pauses check-ins; a speech-service failure while online is
    // "no answer", so the 8/16/46 s ladder still reaches the alarm and the SMS
    if (!navigator.onLine) goOffline('browser');
    else banner('net', 'bad', UB().speech, U().speechUnreachable);
    if (!inTrip && !navigator.onLine) {
      if (!S.saidOffline) { S.saidOffline = true; await say(L().network).catch(() => {}); }
      await waitOnline();
      S.saidOffline = false;
    }
  } else if (r.error === 'mic-denied' || r.error === 'no-mic') {
    banner('mic', 'bad', UB().mic, UB().micUnavailable);
  }
  if (S.trip && backoff === 0) event('listening-error', { error: r.error });
  // venue Wi-Fi or a flaky speech service: after repeated failures, tap / type instead of waiting on it
  if (navigator.onLine && ++S.errRun >= ERRORS_BEFORE_TYPED) {
    enterTyped('network');
    await say(U().typed.say).catch((e) => { if (e === STOP) throw e; });
    return hearTyped({ quiet, ...opts });
  }
  backoff = Math.min(4000, backoff ? backoff * 2 : 1000);
  // never sleep past the caller's deadline: errors must not delay the alarm or the SMS
  await sleep(opts.deadline ? Math.max(0, Math.min(backoff, opts.deadline - performance.now())) : backoff);
  if (S.stopped) throw STOP;
  return r;
}

// ---------------------------------------------------------------- tap / type fallback (typed.js)
// Same contract as V.listen(), so every caller (check-in ladder, confirms, alarm, setup) is unchanged
// and a typed "not OK" or "help" goes through exactly the same guardrails as a spoken one.
const TI = createTypedInput();
function enterTyped(why) {
  if (S.typed) return;
  S.typed = why;
  document.body.classList.add('typed-mode');
  V.stopListening();
  const t = U().typed;
  // with recognition present (mic was denied, Dictation off, service failing) voice can come back without a reload
  const retry = V.support().recognition ? { label: t.retry, run: tryVoiceAgain } : null;
  banner('typed', 'warn', t.bannerTitle, t[bannerKey(why, navigator.userAgent)], retry);
  banner('mic');
  if (S.trip) event('typed-mode', { why });
}
// "Try voice again": the mic must open now; the next listen is by voice. A tap / type answer already being
// waited for is left to finish (cancelling it would count as no answer and speed up the alarm).
async function tryVoiceAgain() {
  try { await V.openMic(); } catch { toast(U().typed.stillBlocked); return; }
  S.typed = false; S.errRun = 0;
  document.body.classList.remove('typed-mode');
  banner('typed');
  if (S.trip) event('voice-back');
}
function renderTypedBox(ctx) {
  const box = $('typedBox');
  const host = S.trip?.alarm ? $('alarmTypedSlot') : $('typedSlot');
  if (box.parentElement !== host) host.append(box);
  box.hidden = false;
  box.dataset.ctx = ctx;
  setTypedWaiting(true);
  const u = U();
  $('typedChips').replaceChildren(...(ctx === 'lang' ? languageChips(S.data.langs) : chipsFor(ctx, u)).map((c) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = `typed-chip ${c.kind}`; b.textContent = c.label; b.lang = c.lang || S.lang;
    b.onclick = () => TI.submit(c.text, 'tap');
    return b;
  }));
  $('typedInput').placeholder = u.typed.placeholder;
  $('typedSend').textContent = u.typed.send;
}
async function hearTyped({ quiet = false, maxWaitMs = 8000, ctx = 'answer' } = {}) {
  setVoiceState(quiet ? 'idle' : 'listening');
  if (!quiet) setHeard('');
  renderTypedBox(quiet ? 'idle' : S.trip?.alarm ? 'alarm' : ctx);
  const r = await TI.listen({ maxWaitMs });
  setTypedWaiting(false); // between listens a tap would go nowhere: show it as not ready
  if (S.stopped) throw STOP;
  setVoiceState(quiet ? 'idle' : 'thinking');
  if (r.status === 'speech') { setHeard(r.transcript); S.lastSource = 'typed'; }
  return r;
}
function stopHearing() { V.stopListening(); TI.cancel(); }
function setTypedWaiting(on) {
  const box = $('typedBox');
  box.classList.toggle('waiting', on);
  if (!on) box.dataset.ctx = '';
  for (const b of box.querySelectorAll('button')) b.disabled = !on;
  $('typedInput').disabled = false; // keep the keyboard up; an early Send is simply ignored
}

// Listen until a deadline, retrying through errors. Silence (or a dead mic) returns 'silence'.
async function hearUntil(deadline, opts = {}) {
  let last = null;
  for (;;) {
    const left = deadline - performance.now();
    if (left < 300) return windowEnd(last); // finale audit P0-5: a speech-service outage while online is 'speech-down', not silence
    const r = await hear({ maxWaitMs: left, deadline, ...opts });
    last = classifyListen(r, { online: navigator.onLine });
    if (r.status === 'silence' && deadline - performance.now() > 300) continue; // a silent early end is not final
    if (r.status !== 'error') return r;
  }
}

// Every yes/no has a ~20 s deadline, so failing recognition can never freeze the flow.
const CONFIRM_DEADLINE_MS = 20_000;
const HMM = new Set(['hmm', 'hm', 'hmmm', 'हम्म', 'ஹான்']);
async function askYesNo() {
  const end = performance.now() + CONFIRM_DEADLINE_MS;
  for (let i = 0; i < 2; i++) {
    const left = end - performance.now();
    if (left < 500) return null;
    const r = await hear({ maxWaitMs: Math.min(7000, left), deadline: end, ctx: 'yn' });
    if (r.status === 'error') { i--; continue; }
    if (r.status === 'speech') {
      const yn = parseYesNo(r.transcript, S.data.yes.filter((w) => !HMM.has(w)), S.data.no); // a thinking "hmm" is not a yes
      if (yn) return yn;
    }
    await say(L().yesNoAgain);
  }
  return null;
}

// Action confirm (send SMS, start a break, consent): yes only for an explicit yes/send, any negation is no,
// anything else is asked once more and then returns null (callers treat it as no; consent waits).
async function askConfirm(mode = 'sms') {
  const end = performance.now() + CONFIRM_DEADLINE_MS; // timeout counts as no and the trip resumes
  for (let i = 0; i < 2; i++) {
    const left = end - performance.now();
    if (left < 500) return null;
    const r = await hear({ maxWaitMs: Math.min(7000, left), deadline: end, ctx: 'yn' });
    if (r.status === 'error') { i--; continue; }
    if (r.status === 'speech') {
      const c = parseConfirm(r.transcript, { mode });
      if (c) return c;
    }
    if (i === 0) await say(L().yesNoAgain);
  }
  return null;
}

// ---------------------------------------------------------------- setup by voice
async function step({ ask, parse, bad }) {
  for (;;) {
    await say(ask);
    const r = await hear({ maxWaitMs: 10000, ctx: 'free' });
    if (r.status === 'error') continue; // offline / mic: hear() already waited, just ask again
    if (r.status !== 'speech') { await say(L().notUnderstood); continue; }
    const p = parse(r.transcript);
    if (!p.ok) { await say(bad || L().notUnderstood); continue; }
    showConfirm(p.show);
    await say(fill(L().confirm, { value: p.read }));
    const yn = await askYesNo();
    showConfirm('');
    if (yn === 'yes') return p.value;
  }
}

async function stepConsent() {
  // with Sarvam on (the server has its key), replies may also go to Sarvam AI: the consent says so
  const sarvam = await V.sarvamOn();
  $('consentEn').textContent = sarvam ? S.data.consentEnSarvam : S.data.consentEn;
  $('consentEn').hidden = false;
  const consent = () => (sarvam ? L().consentSarvam : L().consent);
  // Silence is never a "no": keep asking, gently. Only two explicit "no" answers end setup.
  let nos = 0;
  await say(L().memoryConsent); // Tara remembers his name, town and a few likes (this phone; his account if signed in)
  await say(consent());
  for (;;) {
    const yn = await askConfirm('consent'); // "fine" / "no problem" are a yes; only a refusal is a no; "hmm" is unsure
    if (yn === 'yes') { $('consentEn').hidden = true; return new Date().toISOString(); }
    if (yn === 'no') {
      if (++nos >= 2) break;
      await say(L().consentRetry);
      await say(consent());
    } else {
      await sleep(3000);
      await say(consent());
    }
  }
  await say(L().consentNo);
  throw new Fatal('consent');
}

async function runSetup() {
  S.phase = 'setup';
  if (!store.get('jr.langChosen')) await askLanguage(); // first open: "Hindi, English, Punjabi ya Tamil?"
  let saved = store.get('jr.profile');
  if (saved?.demoPreset) { store.del('jr.profile'); saved = null; } // a demo preset never reaches real setup
  if (saved?.name && saved?.contact && saved?.consentAt && saved.consent === 'spoken') {
    S.profile = { ...saved, lang: S.lang };
    showConfirm(`${saved.name} · ${saved.routeLabel || ''}`);
    await say(fill(L().savedProfile, { name: saved.name }));
    let yn = null;
    while (!yn) { // silence asks again; only an explicit "no" starts a fresh setup
      yn = await askYesNo();
      if (!yn) { await sleep(2000); await say(fill(L().savedProfile, { name: saved.name })); }
    }
    showConfirm('');
    if (yn === 'yes') return waitForStart();
    S.profile = null;
  }
  // A refresh mid-setup resumes from the last confirmed step (draft kept for 1 hour).
  let draft = store.get('jr.draft');
  if (!draft || Date.now() - (draft.ts || 0) > 3600_000) draft = {};
  const saveDraft = (patch) => { draft = { ...draft, ...patch, ts: Date.now() }; store.set('jr.draft', draft); };
  if (!draft.consentAt) await say(L().parkedFirst);
  const consentAt = draft.consentAt || await stepConsent();
  saveDraft({ consentAt });
  const driverName = draft.name || await step({
    ask: L().askName,
    parse: (t) => { const p = parseName(t); return { ok: p.ok, value: p.name, show: p.name, read: p.name }; },
  });
  saveDraft({ name: driverName });
  memory.set('name', driverName);
  S.profile = { name: driverName, lang: S.lang, consentAt };
  let contact = draft.contact;
  if (!contact) {
    contact = await step({
      ask: L().askContact,
      bad: L().badNumber,
      parse: (t) => { const p = parsePhone(t); return { ok: p.ok, value: p.digits, show: p.digits.replace(/(\d{5})(\d{5})/, '$1 $2'), read: spellDigits(p.digits) }; },
    });
    saveDraft({ contact });
    await say(L().contactTell);
  }
  const route = await step({
    ask: L().askRoute,
    parse: (t) => {
      const p = parseRoute(t);
      const m = matchRoute(p, S.stops.routes);
      const label = m ? m.label[S.lang] : p.text;
      return { ok: p.ok, value: { id: m?.id || null, reversed: Boolean(m?.reversed), label, en: m ? m.label.en : p.text }, show: label, read: label.replace(/\s*\(.*\)/, '').replace(/\s*→\s*/, S.lang === 'en' ? ' to ' : ', ') };
    },
  });
  S.profile = { name: driverName, contact, lang: S.lang, routeId: route.id, routeReversed: route.reversed, routeLabel: route.label, routeEn: route.en, consentAt, consent: 'spoken' };
  store.set('jr.profile', S.profile);
  store.del('jr.draft');
  return waitForStart();
}

// ?demo=1 only: a preset driver so a viewer reaches the first live check-in in seconds.
// Consent is still shown on screen; every reply after this is still live voice.
async function demoDriver() {
  const r = S.stops.routes[0];
  V.warmClips(code()); // Tara's pre-rendered clips for this language: cached before the first question
  S.profile = { name: S.data.demoName[S.lang], contact: '9876543210', lang: S.lang, routeId: r.id, routeLabel: r.label[S.lang], routeEn: r.label.en, consentAt: new Date().toISOString(), demoPreset: true, contactName: S.data.demoContactName?.[S.lang] };
  $('consentEn').textContent = fill(U().demoConsent, { name: S.profile.name });
  $('consentEn').classList.add('flash-line');
  $('consentEn').hidden = false;
  showConfirm(`${S.profile.name} · ${r.label[S.lang]}`);
  // the demo tap counts as "start": straight into the trip so the first question comes in seconds
  S.phase = 'ready';
  renderProfileMeta();
  await sleep(1200);
  showConfirm('');
  setTimeout(() => { $('consentEn').hidden = true; $('consentEn').classList.remove('flash-line'); }, 1600);
  S.phase = 'trip';
  return startTrip();
}

async function waitForStart({ quick = false } = {}) {
  S.phase = 'ready';
  renderProfileMeta();
  if (quick) V.chime(); else await say(fill(L().setupDone, { name: name() }));
  for (;;) {
    if (S.tapStart) { S.tapStart = false; $('caption').classList.remove('ready-cue'); S.phase = 'trip'; return startTrip(); } // tapped while the line was spoken
    setCaption(U().waiting);
    $('caption').classList.add('ready-cue');
    const r = await hear({ maxWaitMs: 20000, ctx: 'start' });
    if (r.status === 'speech' && !S.tapStart && await voiceCommand(r.transcript)) continue; // "light mode", "bhasha badlo", "start trip"
    if (S.tapStart || (r.status === 'speech' && matchIntent(r.transcript, S.data.commands, ['start']).intent)) {
      S.tapStart = false;
      $('caption').classList.remove('ready-cue');
      S.phase = 'trip';
      showConfirm(''); $('consentEn').hidden = true;
      return startTrip();
    }
  }
}

// ---------------------------------------------------------------- trip
let routeCache = null;
const route = () => {
  const base = S.stops?.routes.find((r) => r.id === S.profile?.routeId) || null;
  if (!base) return null;
  const key = `${base.id}:${Boolean(S.profile.routeReversed)}`;
  if (routeCache?.key !== key) routeCache = { key, r: orientRoute(base, S.profile.routeReversed) };
  return routeCache.r;
};
// km along the route: the truck is parked during a chai break, so paused time does not count
function tripKm(now = Date.now()) {
  const tr = S.trip;
  if (!tr) return 0;
  const paused = (tr.pausedMs || 0) + (tr.pausedUntil && tr.pauseStart ? Math.max(0, Math.min(now, tr.pausedUntil) - tr.pauseStart) : 0);
  return kmTravelled(Math.max(0, now - tr.startedAt - paused), T());
}
// The stop that was spoken stays on every surface (sign, alarm plate, "nearest dhaba") until it is passed
// (lib/stops.js heldStopNow: same stop with its km counting down; moves on only once it is reached)
function currentStop() {
  const s = heldStopNow(S.heldStop, route(), tripKm());
  if (S.heldStop) {
    const moved = !s || s.km !== S.heldStop.km;
    S.heldStop = s;
    if (S.trip?.alarm && (moved || $('alarmSignKm').textContent !== `${s?.distanceKm} km`)) fillAlarmSign(s);
  }
  return s;
}
const persist = () => { if (S.trip) store.set('jr.trip', { trip: S.trip, profile: S.profile }); };

function event(type, data = {}) {
  S.trip?.events.push({ at: new Date().toISOString(), type, ...data });
  persist();
  renderLog();
}

function dueAt() {
  const tr = S.trip;
  if (tr.forceAt) return tr.forceAt;
  const scoredDone = tr.log.filter((e) => e.kind !== 'calibration').length;
  return nextCheckinAt({ startedAt: tr.startedAt, calibDone: tr.calibDone, lastEnd: tr.lastEnd, level: tr.level, scoredDone }, T());
}
const breakDueAt = () => S.trip.lastBreakAt + T().breakEvery;

async function startTrip() {
  const now = Date.now();
  S.trip = {
    id: 't' + now.toString(36), startedAt: now, lastEnd: now, lastBreakAt: now, forceAt: 0,
    ...initialState(), calibDone: 0, samples: [], baseline: null, usedQ: [], log: [], events: [],
    pausedUntil: 0, alarm: null, alertSeq: 0,
  };
  S.trip.learned = learnedFor(now); // null until >= 10 replies over >= 2 trips; blended in after the 2 start answers
  event('trip-start', { demo: S.demo, route: S.profile.routeEn || null });
  refreshLevel();
  $('tripClock').hidden = false;
  if (!S.trip.introDone) { S.trip.introDone = true; persist(); await say(L().taraIntro); } // Tara introduces herself once per trip
  await say(fill(L().tripStart, { name: name() }));
  S.trip.lastEnd = Date.now();
  persist();
  return driveLoop();
}

async function resumeTrip(saved) {
  S.profile = saved.profile;
  S.trip = saved.trip;
  S.profile.lang = S.lang;
  refreshLevel();
  if (S.trip.log.length) showScore(S.trip.log[S.trip.log.length - 1]);
  $('tripClock').hidden = false;
  renderProfileMeta();
  event('trip-resumed');
  if (S.trip.alarm) {
    S.esc = S.trip.alarm.esc || null;
    S.trip.alarm.manual = false;
    showAlarm(true);
    renderEsc();
    if (S.trip.alarm.escalated && (!S.esc || S.esc.state === 'sending')) escalate(S.trip.alarm.reason, S.trip.alarm.alertId);
    else if (S.trip.alarm.escalated && (S.esc.pending || S.esc.state === 'offline')) retryPendingSms(); // queued offline before the refresh
    V.startAlarm({ rampSec: 4 });
  }
  else await say(fill(L().resumed, { name: name() }));
  return driveLoop();
}

async function driveLoop() {
  S.phase = 'trip';
  $('nextRow').hidden = false;
  $('endTripBtn').hidden = false;
  for (;;) {
    const tr = S.trip;
    const now = Date.now();
    if (tr.alarm) { await alarmTick(); continue; }
    if (tr.pausedUntil) {
      if (now < tr.pausedUntil) { await idle(Math.min(tr.pausedUntil - now, 8000), ['help']); continue; } // on a break: only help is heard
      tr.pausedMs = (tr.pausedMs || 0) + Math.max(0, tr.pausedUntil - (tr.pauseStart || tr.pausedUntil)); tr.pauseStart = 0;
      tr.pausedUntil = 0; tr.lastBreakAt = now; tr.forceAt = now + 1500;
      if (tr.level === 'red') { tr.level = 'amber'; tr.midStreak = 0; tr.redTwice = false; } // a confirmed rest steps red down
      { const last = [...tr.log].reverse().find((e) => e.kind !== 'calibration' || e.missed); if (last) { setBand(last.score); setDial(last.score); } else setDial(null, '---'); }
      event('break-end');
      await say(L().breakOver);
      continue;
    }
    if (await callPauseHold(now)) { await sleep(1000); continue; } // the device says the mic is busy (a call): hold new check-ins
    if (tr.calibDone >= 2 && !tr.forceAt && now >= breakDueAt()) {
      tr.lastBreakAt = now;
      const stop = nextStop(route(), tripKm(now));
      event('break-reminder', { stop: stop ? `${stop.name.en} in ${stop.distanceKm} km (demo stop)` : null });
      await say(stop ? fill(L().breakReminderStop, { km: stop.distanceKm, stop: stop.name[S.lang] || stop.name.en }) : L().breakReminder);
      continue;
    }
    const due = dueAt();
    // offline: scheduled check-ins wait (recognition needs the network); break reminders above still run
    if (offlineHold(now) && !deadZoneOn()) { await sleep(1000); continue; } // dead zone: check-ins keep going
    if (now >= due) { await runCheckin(); continue; }
    await idle(Math.min(due - now, tr.calibDone >= 2 ? breakDueAt() - now : Infinity, 8000));
  }
}

// Between questions the mic listens only for commands; other speech (radio, passenger) is ignored.
async function idle(ms, allowed = ['break', 'help', 'ok']) {
  if (S.helpAsked) return askedHelp();
  if (ms < 700) return sleep(Math.max(ms, 50));
  if (!S.trip?.pausedUntil) setCaption(''); // on a break the caption shows "Chai break · back in m:ss"
  const r = await hear({ maxWaitMs: ms, quiet: true });
  if (S.helpAsked) return askedHelp();
  if (r.status === 'speech' && !(await voiceCommand(r.transcript))) await handleCommand(r.transcript, allowed);
}

// ---------------------------------------------------------------- voice commands (lib/voicecmd.js): voice first, taps are the fallback
// Language, Tara's voice, screen theme, start / end trip, demo login, emergency contact. Never during an alarm
// (only "end trip", after a spoken yes), never an SMS, never an alarm cancel. Returns true when it took the reply.
const VOICE_IDS = () => (Array.isArray(window.__jrVoices) && window.__jrVoices.length ? window.__jrVoices : ['tara-1', 'tara-2', 'tara-3']);
function setVoice(id) {
  if (!id) return;
  S.voiceId = id;
  store.set('jr.voice', id);
  window.dispatchEvent(new CustomEvent('jr:voice', { detail: { id } })); // the pre-render lane maps the id to a speaker
}
function chooseTheme(t) { store.set('jr.theme', t); setTheme(t); }
async function askLanguage() {
  for (let i = 0; i < 2; i++) {
    await say(L().langAsk);
    const r = await hear({ maxWaitMs: 8000, ctx: 'lang' }); // tap / type: language chips, not answer chips
    // spoken: a language name or its script; typed / tapped: only a language chip or a typed language name
    const lang = languageAnswer(r, { names: S.data.languageNames, langs: Object.keys(S.data.langs) });
    if (lang) { setLang(lang); store.set('jr.langChosen', true); await say(L().langSet); return lang; }
  }
  store.set('jr.langChosen', true); // no valid answer: keep the current language (Hindi by default); "bhasha badlo" or the pill change it later
  return null;
}
async function changeContact() {
  if (!S.profile || S.profile.demoPreset) return false;
  const contact = await step({
    ask: L().askContact, bad: L().badNumber,
    parse: (t) => { const p = parsePhone(t); return { ok: p.ok, value: p.digits, show: p.digits.replace(/(\d{5})(\d{5})/, '$1 $2'), read: spellDigits(p.digits) }; },
  });
  S.profile.contact = contact;
  if (S.profile.consentAt) store.set('jr.profile', S.profile);
  persist();
  await say(L().contactSaved);
  return true;
}
async function voiceCommand(text) {
  const c = parseVoiceCommand(text, { names: S.data.languageNames, langs: Object.keys(S.data.langs) });
  const gate = commandGate(c, { alarm: Boolean(S.trip?.alarm), inTrip: Boolean(S.trip) });
  if (gate === 'block') return false;
  event('voice-command', { cmd: c.cmd, heard: text });
  if (gate === 'confirm') { // "end trip": a spoken yes first, also during the alarm
    await say(L().endConfirm);
    if ((await askYesNo()) !== 'yes') { event('end-declined', { heard: text }); await say(L().endKept); return true; }
  }
  switch (c.cmd) {
    case 'lang': if (c.lang) { setLang(c.lang); store.set('jr.langChosen', true); await say(L().langSet); } else await askLanguage(); return true;
    case 'voice': setVoice(nextVoice(VOICE_IDS(), S.voiceId || store.get('jr.voice'))); await say(L().voiceChanged); return true;
    case 'theme': chooseTheme(c.theme); await say(L().themeSet); return true;
    case 'end': await say(fill(L().tripEnded, { name: name() })).catch(() => {}); endTrip(); throw STOP; // the one end-trip path (voice)
    case 'start': S.tapStart = true; return true; // waitForStart picks it up
    case 'demoLogin': window.dispatchEvent(new CustomEvent('jr:demo-login')); return true; // the login lane signs in the demo driver
    case 'contact': return changeContact();
    default: return false;
  }
}
// The Help button runs the same path as saying "madad": the spoken confirm first, never an SMS without a yes.
function askedHelp() { S.helpAsked = false; return handleCommand(S.data.commands.help[0], ['help']); }
function tapHelp() {
  if (!S.trip || S.trip.alarm || S.phase !== 'trip') return;
  S.helpAsked = true;
  showHelpCalls(true); // 112 and the contact are one tap away at once, even mid-question
  if (S.inCheckin) toast(U().helpQueued); else stopHearing(); // between questions: right now
}
const contactName = () => S.profile?.contactName || U().yourContact;
// What Tara says after the SMS step: sent / the public demo (a preview, nothing sent) / not sent
const alertLine = (state) => (state === 'sent' ? L().alertSent : state === 'demo-off' ? fill(L().alertDemo, { contact: contactName() }) : L().alertNotSent);
// "Call 112" and "Call <contact>" sit next to the help confirm (the demo preset number and 112 are never dialled from the demo)
function showHelpCalls(on) {
  const panel = $('helpPanel');
  panel.hidden = !on;
  if (!on) return;
  const demo = Boolean(S.profile?.demoPreset);
  const links = contactLinks(S.profile?.contact, '');
  const a112 = $('call112'), ac = $('callContact');
  a112.textContent = U().call112; a112.lang = S.lang;
  if (demo) a112.removeAttribute('href'); else a112.href = 'tel:112';
  ac.textContent = fill(U().callContact, { who: contactName() }); ac.lang = S.lang;
  ac.hidden = !links;
  if (links && !demo) ac.href = links.tel; else ac.removeAttribute('href');
}

async function handleCommand(text, allowed, opts = {}) {
  const m = matchIntent(text, S.data.commands, allowed, opts);
  if (!m.intent) return false;
  const tr = S.trip;
  event('command', { intent: m.intent, heard: text, source: S.lastSource || 'voice' });
  if (m.intent === 'break') {
    // "neend aa rahi hai" between check-ins offers a break; every break is confirmed first
    if (m.offered) await say(L().restOffer);
    await say(fill(L().breakConfirm, { min: 20 }));
    const yn = await askConfirm('break');
    if (yn !== 'yes') { event('break-declined'); await say(L().breakNotNow); persist(); return true; }
    tr.pausedUntil = Date.now() + T().chaiBreak;
    tr.pauseStart = Date.now();
    setHeard('');
    tr.lastBreakAt = Date.now();
    hideScore();
    refreshLevel();
    await say(fill(L().chaiBreak, { min: 20 }));
  } else if (m.intent === 'help') {
    // outside the alarm an SMS always needs a spoken yes (radio, songs, stories cannot send it)
    showHelpCalls(true);
    try {
      await say(fill(L().helpConfirm, { name: name() }));
      const yn = await askConfirm();
      if (yn !== 'yes') { event('help-declined', { heard: text }); await say(L().helpDeclined); persist(); return true; }
      await say(fill(L().help, { name: name() }));
      const out = await escalate('help', `${tr.id}-h${++tr.alertSeq}`);
      await say(alertLine(out.state));
    } finally { showHelpCalls(false); }
  } else if (m.intent === 'ok') {
    tr.forceAt = Date.now(); // "main theek hoon" outside an alarm = an extra check-in now
  }
  persist();
  return true;
}


// Steady / calibrating question: a rotating micro-chat (never the same topic twice in a row).
// Used questions are kept on this phone across trips, so night 2 does not start over.
// The demo driver never reads or writes the real driver's memory: a throwaway one for this visit
const demoMem = {};
const tara = () => (S.profile?.demoPreset ? { all: () => ({ ...demoMem }), set: (k, v) => { demoMem[k] = v; } } : memory);
function flowState() {
  const tr = S.trip;
  if (!tr.flow) tr.flow = { history: [], used: store.get('jr.flowUsed') || {}, recallDone: false };
  return tr.flow;
}
function pickQuestion(calibrating = false, { next = null, km = 0, level = 'steady' } = {}) {
  const tr = S.trip;
  const st = flowState();
  const demoStep = S.profile?.demoPreset ? tr.log.length : null; // demo: route -> chai -> attention before amber
  const q = chooseQuestion(S.data.questions[S.lang], st, {
    calibrating, level, next, prev: prevStop(route(), km), memory: tara().all(), name: name(),
    stopName: (x) => x.name[S.lang] || x.name.en,
  }, { demoStep });
  store.set('jr.flowUsed', st.used);
  S.liveQ = q;
  return q.text;
}

async function runCheckin() {
  S.inCheckin = true;
  try { await runCheckinInner(); } finally { S.inCheckin = false; S.ladderQ = null; S.ladderArm = false; if (!S.trip?.alarm) S.heldStop = null; if (S.dz?.why === 'simulated' && !S.trip?.alarm) leaveDeadZone(); }
}
async function runCheckinInner() {
  const tr = S.trip;
  const t = T();
  const calibrating = tr.calibDone < 2;
  tr.forceAt = 0;
  const sim = simKind(); // demo Try-it: 'silence' | 'network' for this check-in, else null
  hideScore();
  const levelBefore = tr.level;
  const km = tripKm();
  const stop = stopForCheckin(route(), km, kmTravelled(t.escalateAt, t)); // one he cannot pass before this check-in's alarm could end
  S.heldStop = stop; // the sign holds this exact stop and km while the question is open
  const stopName = stop && (stop.name[S.lang] || stop.name.en);
  const steadyNow = calibrating || tr.level === 'steady';
  let question = steadyNow ? pickQuestion(calibrating, { next: stop, km }) : null;
  const pre = [];
  if (!calibrating && tr.level === 'red') {
    question = pickQuestion(false, { next: stop, km, level: 'red' }); // red: unchanged warning first, then a question to time
    S.liveQ = { ...S.liveQ, topic: 'red' };
    pre.push(fill(L().redWarning, { name: name() }));
    if (stop) pre.push(fill(L().redDhaba, { km: stop.distanceKm, stop: stopName }));
  } else if (!calibrating && tr.level === 'amber') {
    // amber: the only place sleep words are used; the dhaba nudge and short amber questions take turns
    pre.push(L().amberIntro);
    const st = flowState();
    const q = chooseAmber(S.data.questions[S.lang], st, { dhabaLine: stop ? fill(L().amberDhaba, { km: stop.distanceKm, stop: stopName }) : null });
    if (!stop) pre.push(L().amberNoStop);
    S.liveQ = q;
    question = q.text;
  } else if (!calibrating && !flowState().hinted) {
    flowState().hinted = true; // the "chai break" hint once more, at his first scored check-in
    pre.push(L().hintAgain);
  }
  if (sim === 'network') enterDeadZone('simulated');
  if (S.dz && !S.dz.said) { S.dz.said = true; pre.unshift(L().deadZoneSay); } // once per dead zone: questions go on, answer out loud
  const loud = tr.level === 'red';
  const qStart = performance.now();
  for (const line of pre) await say(line, { loud });
  const liveQ = S.liveQ;
  const re = () => question;
  S.ladderArm = true; // display only: the ladder starts its clock when this question ends
  let { endAt: t0 } = await say(question, { loud, re });
  const askedAt = Date.now();
  answerBar?.start(t0, calibrating ? null : tr.baseline);
  ears?.question(t0, calibrating ? null : tr.baseline);
  if (S.profile.demoPreset && tr.log.length === 0) toast(U().tryTip);
  // demo "Silence": his reply is not used, so the real re-ask -> alarm -> SMS ladder runs
  const hearAnswer = sim === 'silence' ? simSilence : hearUntil;

  // No-answer ladder: 8 s repeat louder in simpler words -> 16 s alarm -> 46 s SMS.
  let r1 = await hearAnswer(t0 + t.repeatAt);
  // finale audit P1-6: "what?" / "phir se bolo" / "dobara": say the same question again and listen again, unscored (once)
  if (r1.status === 'speech' && isRepeatRequest(r1.transcript)) {
    event('repeat-asked', { heard: r1.transcript });
    await say(L().repeatLead);
    ({ endAt: t0 } = await say(re(), { loud, re }));
    ears?.question(t0, calibrating ? null : tr.baseline);
    r1 = await hearAnswer(t0 + t.repeatAt);
  }
  if (r1.status === 'speech' && matchIntent(r1.transcript, S.data.commands, ['help', 'break'], { inAnswer: true }).intent) {
    await handleCommand(r1.transcript, ['help', 'break'], { inAnswer: true });
    tr.lastEnd = Date.now(); persist();
    return;
  }
  if (r1.status === 'speech' && await voiceCommand(r1.transcript)) { tr.lastEnd = Date.now(); persist(); return; } // "change voice" as an answer: a command, not scored
  let reply = isUnclear(r1) ? null : r1;
  if (!reply && r1.offline && countsAsAnswer(r1)) reply = r1; // dead zone: a voice heard counts as answered (lib/offline.js)
  let r2 = null;
  const reasked = !reply;
  if (!reply) {
    // the loud, simple yes/no line when a loud cab ate his reply twice in a row (lib/vad.js noisePolicy),
    // or when the mic heard voice but the recogniser got no words. Voice without words is never an
    // answer: if the re-ask also gets no words, the ladder goes on to the alarm and the SMS.
    const n1 = V.meterRunning() ? assessReply(V.framesBetween(t0 - 8000, performance.now()), { questionEnd: t0, start: t0, end: performance.now() }) : null;
    const yesNo = noisePolicy({ snrDb: n1 && (n1.onset != null || r1.status === 'speech') ? n1.snrDb : null, noisyStreak: tr.noisyStreak || 0 }).reask === 'loud-yesno'
      || (n1?.onset != null && !wordCount(r1.transcript));
    // built from the current language each time, so a language switch mid re-ask re-captions it (same line index)
    const ri = Math.floor(Math.random() * L().reask.length);
    const simple = () => (r1.status === 'speech' ? L().sayAgain + ' ' : `${name()} ${hon()}! `) + (yesNo ? L().reaskYesNo : L().reask[ri] ?? L().reask[0]);
    if (S.ladderQ) S.ladderQ.reaskAt = Date.now();
    try { navigator.vibrate?.([300, 150, 300, 150, 300]); } catch { /* no vibration motor: the louder re-ask still runs */ }
    await say(simple(), { loud: true, re: simple });
    r2 = await hearAnswer(Math.max(t0 + t.alarmAt, performance.now() + 2500));
    if (r2.status === 'speech' && !isUnclear(r2)) reply = r2;
    else if (r2.offline && countsAsAnswer(r2)) reply = r2; // dead zone
    else if (r1.status === 'speech' && wordCount(r1.transcript)) reply = r1;
    else if (r2.status === 'speech' && wordCount(r2.transcript)) reply = r2;
  }
  answerBar?.stop();
  // finale audit P0-5: speech service unreachable while online: the mic level decides (lib/listen.js deadZoneDecision).
  // Voice in the first listen window = answered (not scored, no miss); no voice or no meter = a miss, so the ladder goes on.
  if (!reply && !countsAsMiss((r2 || r1).status)) {
    const fr = V.framesBetween(qStart - 3500, t0 + t.repeatAt);
    const dz = deadZoneDecision(fr, { from: t0, to: t0 + t.repeatAt, ambient: fr.filter((f) => f.t < qStart), meterRunning: V.meterRunning() });
    event('speech-down', { question, decision: dz });
    if (dz === 'answered') { await say(L().speechDownHeard); tr.lastEnd = Date.now(); persist(); return; }
  }
  if (!reply) { answerBar?.hide(); ears?.cancel(); }
  if (!reply) return onMiss({ question, askedAt, calibrating, levelBefore });
  if (reply.offline) return finishOffline({ reply, t0, qStart, question, askedAt, calibrating, levelBefore, reasked }); // dead zone: scored on delay + loudness
  // finale audit P0-3: help / break said after the re-ask gets the same path as a first reply
  if (reply !== r1 && matchIntent(reply.transcript, S.data.commands, ['help', 'break'], { inAnswer: true }).intent) {
    await handleCommand(reply.transcript, ['help', 'break'], { inAnswer: true });
    tr.lastEnd = Date.now(); persist();
    return;
  }
  S.ladderQ = null; // an answer came: the ladder goes back to rest

  // Timing signals from the mic RMS frames.
  const firstHeard = r1.status === 'speech' && wordCount(r1.transcript) ? r1 : reply;
  const frames = V.framesBetween(qStart - 3500, reply.lastAt + 300);
  const ambient = frames.filter((f) => f.t < qStart);
  const floor = noiseFloor(ambient.length >= 10 ? ambient : frames.filter((f) => f.t >= t0));
  const thr = voiceThreshold(floor, ambient);
  const onsetFrom = firstHeard === r1 ? t0 : r2.startedAt;
  const nz = V.meterRunning() ? assessReply(frames, { questionEnd: t0, start: onsetFrom, end: reply.lastAt }) : null;
  const policy = noisePolicy({ snrDb: nz?.snrDb ?? null, noisyStreak: tr.noisyStreak || 0 });
  tr.noisyStreak = policy.noisyStreak; V.setReplySnr(nz?.snrDb ?? null);
  const bandOnset = nz?.onset != null && nz.onset <= firstHeard.speechAt + 400 ? nz.onset : null; // voice-band onset: noise-robust
  const energyOnset = V.meterRunning() ? (answerOnset(frames, thr, { sttFirstWord: firstHeard.speechAt, from: onsetFrom }) ?? bandOnset) : null;
  const latencyMs = answerLatency({ questionEnd: t0, energyOnset, sttFirstWord: firstHeard.speechAt });
  const speechStart = t0 + latencyMs;
  const durationMs = Math.max(0, reply.lastAt - (reply.speechAt ?? speechStart));
  const words = wordCount(reply.transcript);
  const ps = pauseStats(frames, thr, speechStart, reply.lastAt);
  const shape = answerShape(reply.transcript, question);
  const m = noiseRobust({
    latencyMs, words, durationMs, wps: wordsPerSecond(words, durationMs),
    peaksPerSec: V.meterRunning() ? peaksPerSecond(frames, thr, speechStart, reply.lastAt) : null,
    pauseRatio: V.meterRunning() ? ps.ratio : null, longestPauseMs: ps.longestMs,
    loudness: V.meterRunning() ? relativeLoudness(frames, thr, speechStart, reply.lastAt, floor) : null, // x above the cab floor
    confidence: reply.confidence, short: shape.short, onTopic: shape.onTopic, reasked,
    noiseFloor: Math.round(floor * 10000) / 10000,
    snrDb: nz?.snrDb ?? null, floorDb: nz?.floor?.floorDb ?? null,
    typed: reply.source === 'typed', // typed / tapped: counts as answered; timed to the first keystroke / tap
  }, policy.noisy);
  // typed: the reply delay is question end -> first keystroke / tap (typed.js speechAt); nothing else is timed
  if (m.typed) { m.latencyMs = Number.isFinite(firstHeard.speechAt) ? Math.max(0, Math.round(firstHeard.speechAt - t0)) : null; m.wps = 0; m.peaksPerSec = null; m.pauseRatio = null; m.longestPauseMs = 0; m.loudness = null; }
  if (S.sim.slow && !calibrating && simAllowed(S)) { Object.assign(m, simulateSlow(m)); event('simulated', { kind: SIM_LOG.slow }); }
  // sleepy during the start-of-trip questions: never part of his baseline; offer the break, then start the baseline over
  if (calibrating && saysNotOk(reply.transcript)) {
    event('calibration-sleepy', { heard: reply.transcript });
    tr.calibDone = 0; tr.samples = []; tr.baseline = null;
    persist();
    const took = await handleCommand(reply.transcript, ['break']);
    if (!took) await say(L().restOffer);
    tr.lastEnd = Date.now();
    if (!tr.pausedUntil) tr.forceAt = Date.now() + Math.max(T().calibAt[0], 5000); // a short pause, then baseline again
    persist();
    return;
  }
  const res = scoreReply(m, calibrating ? null : tr.baseline);
  if (calibrating) {
    tr.samples.push(m);
    tr.calibDone++;
    if (tr.calibDone === 2) tr.baseline = tripBaseline(tr);
  }
  learnReply(m, res, calibrating);
  const lv = applyBand({ level: tr.level, midStreak: tr.midStreak }, res.band, { calibrating });
  tr.redTwice = lv.level === 'red' && levelBefore === 'amber' && res.band === 'mid';
  tr.level = lv.level; tr.midStreak = lv.midStreak;
  const reasonText = reasonLine(res, m, calibrating);
  const entry = {
    n: tr.log.length + 1, kind: calibrating ? 'calibration' : 'check-in', at: new Date(askedAt).toISOString(),
    question, reasked, transcript: reply.transcript, ...m, baseline: tr.baseline,
    score: res.score, parts: res.parts, band: res.band, latencyRatio: res.latencyRatio, paceRatio: res.paceRatio,
    loudnessRatio: res.loudnessRatio, reason: reasonText, breakdown: breakdownText(res, m) + (m.simulated ? ` · ${SIM_LOG.slow}` : ''),
    levelBefore, levelAfter: tr.level, missed: false, source: reply.source || 'voice',
    topic: liveQ?.topic || null,
  };
  // attention task: did he name the stop? logged only, never scored (STT on names is noisy)
  if (liveQ?.topic === 'attention' && liveQ.expect) entry.attention = { task: liveQ.sub, stop: liveQ.expect.name.en, named: namedStop(reply.transcript, liveQ.expect) };
  // Tara remembers a few likes from exact questions (lib/flow.js captureSlot); unclear replies are never kept
  const cap = !m.typed && liveQ ? captureSlot(liveQ.topic, liveQ.index, reply.transcript, { isCommand: (x) => Boolean(matchIntent(x, S.data.commands, null, { inAnswer: true }).intent) }) : null;
  if (cap) { tara().set(cap.slot, cap.value); entry.remembered = cap.slot; }
  tr.log.push(entry);
  refreshLevel();
  showScore(entry);
  showHeardChip(`${entry.typed ? U().heardChip.typed : U().heardChip.heard}: “${reply.transcript}”`, replyLine(entry));
  answerBar?.result(entry, tr.baseline);
  ears?.result(entry, tr.baseline);
  quietCheck(res.loudnessRatio);
  persist(); renderLog();

  // he said he is sleepy/tired/unwell: never 'no change noticed' — at least amber, then offer a confirmed break
  const saidNotOk = !calibrating && saysNotOk(reply.transcript);
  if (saidNotOk && tr.level === 'steady') { tr.level = 'amber'; tr.midStreak = 1; entry.levelAfter = 'amber'; entry.saidNotOk = true; refreshLevel(); persist(); renderLog(); }
  if (saidNotOk && tr.level !== 'red') { await handleCommand(reply.transcript, ['break']); tr.lastEnd = Date.now(); persist(); return; }
  if (!calibrating && tr.level === 'red' && res.band !== 'steady') await raiseAlarm('red-level');
  else if (lv.improved) await say(L().improved);
  else if (calibrating && tr.calibDone === 2) await say(L().calibDone);
  else await say(pick(L().ack));
  tr.lastEnd = Date.now();
  persist();
}

function reasonLine(res, m, calibrating) {
  const R = L().reasons;
  if (calibrating) return R.calib;
  if (res.band === 'steady') return R.none;
  const top = reasons(res, m)[0];
  let text = R.none;
  if (top) {
    if (top.key === 'slow') text = top.x ? fill(R.slow, { x: top.x }) : R.slowPlain;
    else if (top.key === 'pace') text = top.x ? fill(R.pace, { x: top.x }) : R.pacePlain;
    else text = R[top.key] || R.none;
  }
  return `${text} — ${L().breakSuffix}`;
}

async function onMiss({ question, askedAt, calibrating, levelBefore }) {
  const tr = S.trip;
  const lv = applyMiss(tr);
  tr.level = lv.level; tr.midStreak = 0;
  tr.redTwice = false;
  const entry = {
    n: tr.log.length + 1, kind: calibrating ? 'calibration' : 'check-in', at: new Date(askedAt).toISOString(),
    question, reasked: true, transcript: '', latencyMs: null, words: 0, wps: 0, score: 0,
    parts: { latency: 0, pace: 0, pauses: 0, loudness: 0, answered: 0 }, band: 'bad',
    reason: `${L().reasons.missed} — ${L().breakSuffix}`, breakdown: 'no answer within 16 s · answered: no',
    levelBefore, levelAfter: 'red', missed: true,
  };
  tr.log.push(entry);
  refreshLevel();
  showScore(entry);
  tr.lastEnd = Date.now();
  await raiseAlarm('no-answer');
}

// ---------------------------------------------------------------- alarm + escalation
// Beeps resume only while the alarm is still up and he has not tapped "I'm awake".
// beeps pause under a real spoken line only; with no voice for the language they keep going
const duck = () => { if (V.hasVoice(code())) V.stopAlarm(); };
const alarmLive = () => Boolean(S.trip?.alarm && !S.trip.alarm.manual);
function resumeBeeps(opts) { if (alarmLive()) V.startAlarm(opts); }
async function raiseAlarm(reason) {
  const tr = S.trip;
  const t = T();
  tr.alarm = {
    since: Date.now(), reason, alertId: `${tr.id}-a${++tr.alertSeq}`,
    escalateAt: Date.now() + (t.escalateAt - t.alarmAt), escalated: false, nagAt: Date.now() + 12000,
  };
  tr.alarm.cabAt = tr.alarm.escalateAt - CAB_LEAD_MS; // the loud call-out to anyone else in the cab, before the SMS
  if (tr.alarm.nagAt >= tr.alarm.cabAt - 2000) tr.alarm.nagAt = tr.alarm.cabAt + 8000; // no nag on top of the call-out
  event('alarm', { reason });
  S.helpAsked = false; showHelpCalls(false); // the alarm has its own help path: no stale "send the message?" after it
  S.esc = null;
  renderEsc();
  showAlarm(true);
  // Spoken for every alarm: "अब रुकना है। अगले ढाबे या पेट्रोल पंप पे गाड़ी लगाओ, बीस मिनट सो लो।"
  const stop = S.heldStop ? currentStop() : nextStop(route(), tripKm());
  S.heldStop = stop; // held until the alarm ends
  fillAlarmSign(stop);
  if (!navigator.onLine || S.offline) { S.esc = { state: 'offline' }; renderEsc(); }
  resumeBeeps({ rampSec: 10 }); // the first beep comes with the overlay, before the spoken warning (and without a voice)
  const warn = () => fill(L().redWarning, { name: name() }) + (stop ? ' ' + fill(L().redDhaba, { km: stop.distanceKm, stop: stop.name[S.lang] || stop.name.en }) : '');
  await say(warn(), { loud: true, re: warn, urgent: true });
  if (!V.alarmOn()) resumeBeeps({ rampSec: 10 });
  persist();
}

async function alarmTick() {
  const tr = S.trip;
  const a = tr.alarm;
  if (a.manual) return cancelAlarm('(tapped)');
  if (cabDue(a, Date.now())) {
    duck();
    event('cab-callout');
    await say(L().cabCallout, { loud: true, urgent: true, re: () => L().cabCallout }).catch((e) => { if (e !== STOP) throw e; });
    a.cabSaid = Date.now();
    persist();
    if (tr.alarm?.manual) return cancelAlarm('(tapped)');
    resumeBeeps({ rampSec: 2, hz: a.fast ? 1.5 : 1 });
  }
  if (smsDue(a, Date.now())) {
    a.escalated = true;
    persist();
    escalate(a.reason, a.alertId); // UI only; the alarm keeps going
  }
  if (Date.now() >= a.nagAt) {
    duck();
    await say(`${name()} ${hon()}! ${U().sayOk}`, { loud: true, urgent: true, re: () => `${name()} ${hon()}! ${U().sayOk}` }).catch((e) => { if (e !== STOP) throw e; });
    if (tr.alarm?.manual) return cancelAlarm('(tapped)');
    resumeBeeps({ rampSec: 2, hz: a.fast ? 1.5 : 1 });
    a.nagAt = Date.now() + 12000;
  }
  // listen continuously until the next scheduled action (nag or SMS): no gaps for a reply to fall into
  const until = Math.min(a.nagAt, a.escalated ? Infinity : a.escalateAt, a.cabSaid || a.cabAt == null ? Infinity : a.cabAt) - Date.now();
  const r = await hear({ maxWaitMs: Math.max(2500, Math.min(12000, until)), silenceMs: 1200, ctx: 'alarm', minRunMs: ALARM_RUN_MS });
  if (tr.alarm?.manual) return cancelAlarm('(tapped)');
  if (!tr.alarm || r.status !== 'speech') return;
  if (r.offline) { await cancelAlarm(U().deadZoneHeard); return; } // dead zone: any voice (longer than a beep) cancels
  // lib/intent.js alarmDecision: "मैं ठीक हूँ" / "ठीक है" / "I'm not sleeping" cancel; a 3+ word reply
  // that sounds like him also cancels; "नींद आ रही है" / "I am sleepy" keep the alarm and repeat the warning.
  const d = alarmDecision(r.transcript, S.data.commands);
  if (d == null && parseVoiceCommand(r.transcript)?.cmd === 'end') { // the only command during an alarm, after a spoken yes
    duck();
    await voiceCommand(r.transcript);
    if (S.trip?.alarm && !S.trip.alarm.manual) resumeBeeps({ rampSec: 2, hz: a.fast ? 1.5 : 1 });
    return;
  }
  if (d === 'help') {
    duck();
    if (!a.escalated) {
      a.escalated = true;
      if (alarmLive()) await say(fill(L().help, { name: name() }), { loud: true });
      const out = await escalate('help', a.alertId);
      if (alarmLive()) await say(alertLine(out.state), { loud: true });
    } else if (S.esc?.state === 'sent') {
      await say(fill(L().alreadySent, { time: spokenTime(S.esc.sentAt, S.lang) }), { loud: true });
    } else await say(alertLine(S.esc?.state), { loud: true });
    if (tr.alarm?.manual) return cancelAlarm('(tapped)');
    resumeBeeps({ rampSec: 2, hz: a.fast ? 1.5 : 1 });
    return;
  }
  if (d === 'cancel') { await cancelAlarm(r.transcript); return; }
  if (d === 'not-ok') {
    event('alarm-reply', { heard: r.transcript, kept: true });
    duck();
    await say(fill(L().redWarning, { name: name() }), { loud: true, re: () => fill(L().redWarning, { name: name() }) }); // beeps ducked while speaking
    if (tr.alarm?.manual) return cancelAlarm('(tapped)');
    resumeBeeps({ rampSec: 2, hz: a.fast ? 1.5 : 1 });
    a.nagAt = Date.now() + 12000;
  }
}

async function cancelAlarm(heard) {
  const tr = S.trip;
  const a = tr.alarm;
  const smsUnsent = !a.escalated; // the SMS step never fired: nothing was sent or previewed
  banner('sound'); // the alarm is over: no "tap to resume sound" left behind
  V.stopAlarm();
  tr.alarm = null;
  S.heldStop = null;
  showAlarm(false);
  S.esc = null;
  renderEsc();
  hideScore();
  refreshLevel();
  event('alarm-cancelled', { afterMs: Date.now() - a.since, heard, source: heard === '(tapped)' ? 'tap' : S.lastSource || 'voice' });
  {
    const hc = U().heardChip;
    const how = heard === '(tapped)' ? hc.alarmOffTap : S.lastSource === 'typed' ? hc.alarmOffTyped : hc.alarmOffVoice;
    const tail = [`${secs(Date.now() - a.since)} s`, smsUnsent ? hc.noSms : null].filter(Boolean).join(' · ');
    if (heard === '(tapped)') showHeardChip(how, tail);
    else showHeardChip(`${S.lastSource === 'typed' ? hc.typed : hc.heard}: “${heard}”`, `${how} · ${tail}`);
  }
  if (S.dz?.why === 'simulated') leaveDeadZone();
  await say(L().alarmCancelled, { re: () => L().alarmCancelled });
  tr.forceAt = Date.now() + 1000; // a fresh measured check-in right away
  persist();
}

// Free-speech routes can be long; the SMS carries at most 60 characters, cut at a word boundary.
function clampRoute(s, max = 60) {
  const cp = [...String(s)];
  if (cp.length <= max) return String(s);
  const cut = cp.slice(0, max - 1).join('');
  return (cut.replace(/\s+\S*$/, '') || cut) + '…';
}
async function escalate(reason, alertId) {
  const tr = S.trip;
  // demo without DEMO_CONTACT: no "Sending…" step, the preview card comes straight away
  if (!(S.profile.demoPreset && !S.demoContact)) { S.esc = { state: 'sending' }; renderEsc(); }
  const body = {
    alertId, tripId: tr.id, name: name(), contact: S.profile.contact, reason, demo: Boolean(S.profile.demoPreset),
    route: clampRoute(S.profile.routeEn || ''), km: Math.round(tripKm()), time: Date.now(),
  };
  let out;
  try {
    if (S.dz?.why === 'simulated') throw new Error('simulated network drop'); // demo: nothing leaves the device
    // a hung request must not hold the alarm flow: give up after 8 s (stays pending, retried with the same id)
    const res = await fetch('/api/alert', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), ...(typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(8000) } : {}) });
    out = await res.json();
  } catch {
    out = !navigator.onLine || S.offline ? { state: 'offline', reason: 'No internet' } : { state: 'failed', reason: 'Could not reach the app server' };
  }
  if (S.dz?.why === 'simulated') out = { state: 'offline', reason: 'No internet (simulated)' };
  // a send that failed for a network reason (app server or Twilio unreachable) stays pending: retried with the same id
  if (out.state === 'offline' || (out.state === 'failed' && /network|reach/i.test(out.reason || ''))) out.pending = true;
  S.esc = { ...out, at: Date.now() };
  if (tr.alarm) { tr.alarm.esc = S.esc; persist(); }
  event('sms', { reason, state: out.state, detail: out.reason || null, sidLast4: out.sidLast4 || null, duplicate: Boolean(out.duplicate) });
  renderEsc();
  // his account keeps a record of the alert (level + SMS state, no words): queued, synchronous, never awaited
  const word = (x, d) => String(x || '').toLowerCase().replace(/[^a-z-]/g, '').replace(/^-+/, '').slice(0, 24) || d;
  queueAlert({ id: String(alertId || '').replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 64) || `a${Date.now()}`, tripId: tr.id ? String(tr.id).replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 64) : null, at: Date.now(), level: word(reason, 'alarm'), smsStatus: word(out.state, null) });
  return out;
}

function renderEsc() {
  const u = U();
  const demo = Boolean(S.profile?.demoPreset); // the preset number is nobody's: never show or link it
  const v = smsView(S.esc, demo ? null : S.profile?.contact, { strings: u.sms, name: name() });
  const box = $('alarmContact');
  if (!v) { box.hidden = true; banner('sms'); return; }
  box.hidden = false;
  const st = $('alarmSmsStatus');
  if (v.preview) {
    // demo: an honest preview of the exact SMS his contact would get (phone-style card)
    const h = document.createElement('span'); h.className = 'sms-preview-title'; h.textContent = v.title;
    const card = document.createElement('span'); card.className = 'sms-preview'; card.textContent = v.detail;
    st.replaceChildren(h, card);
  } else st.textContent = `${v.title}${/[.…:]$/.test(v.title) ? '' : '.'} ${v.detail}`;
  st.classList.toggle('has-preview', Boolean(v.preview));
  const links = contactLinks(S.profile?.contact, S.esc?.text);
  for (const [id, href, label] of [['telLink', links?.tel, u.sms.call], ['smsLink', links?.sms, u.sms.text]]) {
    const a = $(id);
    a.hidden = !(v.links && href && !demo);
    if (href && !demo) { a.href = href; a.textContent = `${label} ${maskPhone(S.profile.contact)}`; }
    else { a.removeAttribute('href'); a.textContent = label; } // the demo preset number never reaches the DOM
  }
  banner('sms', v.tone === 'ok' ? 'info' : v.tone, UB().sms, v.tone === 'bad' ? `${v.title}: ${v.detail}` : v.title);
}

function showAlarm(on) {
  $('alarm').hidden = !on;
  if (on) {
    toggleLog(false);
    toggleSheet(false);
    $('alarmTitle').textContent = U().stop;
    $('alarmSay').textContent = U().sayOk;
    $('alarmOkBtn').textContent = U().okBtn;
    $('alarmStopBtn').textContent = U().nearestStop;
    $('alarmStopInfo').hidden = true;
    $('alarm').style.setProperty('--alarm-period', S.trip?.alarm?.fast ? '0.667s' : '1s');
    // the climax keeps the identity: the last reading on the same meter scale
    const last = S.trip ? [...S.trip.log].reverse().find((e) => e.kind !== 'calibration' || e.missed) : null;
    $('alarmScore').textContent = `${last && Number.isFinite(last.score) ? Math.round(last.score) : '—'}/100 · ${U().alertLabel}`;
    if (!S.micRaf) S.micRaf = requestAnimationFrame(micLoop);
  }
  orb?.setState(on ? 'alarm' : S.voiceState || 'idle');
  orb?.setPaused(on); // the orb is hidden under the alarm: no frames spent on it
  syncSceneMode();
}

function showNearest() {
  const tr = S.trip;
  if (!tr) return;
  const stop = currentStop(); // the same stop and km as the alarm plate
  const info = $('alarmStopInfo');
  info.textContent = stop ? fill(L().redDhaba, { km: stop.distanceKm, stop: stop.name[S.lang] || stop.name.en }) : L().amberNoStop;
  info.hidden = false;
}

// Orb = mic button: in a trip it asks a check-in now; while waiting it starts the trip.
function tapOrb() {
  orb?.press();
  if (S.trip?.alarm) return;
  if (S.phase === 'ready') { S.tapStart = true; stopHearing(); return; }
  if (S.trip && S.phase === 'trip' && !S.inCheckin) { S.trip.forceAt = Date.now(); stopHearing(); }
}

// ---------------------------------------------------------------- scenery, theme, motion
const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)');
// desktop: the trend chart and baseline note sit under the route card (left column); phone: in the sheet
const deskMQ = matchMedia('(min-width: 1100px)');
function placeTrend() {
  const host = deskMQ.matches ? $('trendCard') : $('liveCard');
  if ($('spark').parentElement !== host) host.prepend($('spark'));
  if ($('liveBase').parentElement !== host) host.append($('liveBase'));
  $('trendCard').hidden = !deskMQ.matches;
}
deskMQ.addEventListener?.('change', placeTrend);
function syncSceneMode() {
  if (!scene) return;
  const theme = document.documentElement.dataset.theme;
  const mode = S.trip?.alarm ? 'alarm' : theme === 'dim' ? 'dim' : S.trip && S.phase === 'trip' && S.trip.calibDone >= 2 && !S.trip.pausedUntil ? 'drive' : 'idle';
  if (mode !== S.sceneMode) { S.sceneMode = mode; scene.setMode(mode); }
}
const SCENERY = ['on', 'still', 'off'];
function setScenery(v) {
  S.scenery = SCENERY.includes(v) ? v : 'on';
  store.set('jr.scenery', S.scenery);
  scene?.setSetting(S.scenery);
  $('sceneryBtn').dataset.mode = S.scenery;
  const lbl = S.data ? U()[`scenery_${S.scenery}`] : `Scenery: ${S.scenery}`;
  $('sceneryBtn').title = lbl;
  $('sceneryBtn').setAttribute('aria-label', lbl);
  if (S.data && S.sceneryToastReady) toast(U()[`scenery_${S.scenery}`]);
  S.sceneryToastReady = true;
}
function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.classList.remove('show'); void t.offsetWidth; t.classList.add('show');
}
const THEMES = ['day', 'night']; // light by default; dark (night) only by choice
const THEME_ICON = {
  night: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z',
  dim: 'M12 2a10 10 0 1 0 0 20a10 10 0 0 0 0-20Zm0 2a8 8 0 0 1 0 16Z',
  day: 'M12 7a5 5 0 1 0 0 10a5 5 0 0 0 0-10ZM11 1h2v3h-2ZM11 20h2v3h-2ZM1 11h3v2H1ZM20 11h3v2h-3ZM4.2 5.6l1.4-1.4 2.1 2.1-1.4 1.4ZM16.3 17.7l1.4-1.4 2.1 2.1-1.4 1.4ZM4.2 18.4l2.1-2.1 1.4 1.4-2.1 2.1ZM16.3 6.3l2.1-2.1 1.4 1.4-2.1 2.1Z',
};
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  $('themeIcon').setAttribute('d', THEME_ICON[t] || THEME_ICON.night);
  $('themeBtn').setAttribute('aria-label', `Screen: ${t}`);
  $('themeBtn').title = `Screen: ${t}`;
  S.dialColor = levelColor($('gauge').dataset.level);
  dial?.refreshTheme();
  startDial?.refreshTheme();
  orb?.setTheme?.(t);
  { const b = $('gauge').dataset.band; if (b) dial?.recolor(levelColor(b)); }
  S.sceneMode = null; syncSceneMode();
}

// Manual way out if voice fails: the conductor loop picks this up after its current listen.
function tapOk() {
  const a = S.trip?.alarm;
  if (!a || a.manual) return;
  a.manual = true;
  // instant: overlay gone and beeps stopped on the tap itself; the loop then finishes the cancel
  V.stopAlarm();
  V.cancelSpeech();
  stopHearing();
  showAlarm(false);
  event('alarm-tap', { afterMs: Date.now() - a.since });
}

// ---------------------------------------------------------------- score reveal + log
function showScore(e) {
  const card = $('scoreCard');
  card.hidden = false;
  card.classList.remove('reveal'); void card.offsetWidth; card.classList.add('reveal');
  $('scoreReason').textContent = entryReason(e);
  $('scoreText').textContent = e.breakdown;
  showCheckRow(e);
  const calibrating = e.kind === 'calibration' && !e.missed;
  $('plainRows').hidden = calibrating;
  $('howNormal').hidden = calibrating;
  if (calibrating) {
    // a baseline sample is not a score: no number, no bars
    const n = Math.min(2, S.trip.calibDone);
    dial?.set(n * 50, getComputedStyle(document.documentElement).getPropertyValue('--text-3').trim(), { reveal: true }); // progress, not a score: neutral grey
    renderOdo(fill(U().baselineN, { n }));
    return;
  }
  renderPlain(e);
  // the arc follows the score's band; the level stays in the word below
  S.dialColor = levelColor(e.score >= 75 ? 'steady' : e.score >= 40 ? 'amber' : 'red');
  setBand(e.score);
  setDial(e.score, null, { reveal: true });
}

// Each signal in plain words vs the start of the trip, with a "how normal" bar.
function renderPlain(e) {
  const u = U();
  const ul = $('plainRows');
  ul.dataset.level = e.levelAfter;
  ul.replaceChildren(...plainBreakdown(e).map((r) => {
    const li = document.createElement('li');
    li.className = `plain tone-${r.tone}`;
    const name = document.createElement('span'); name.className = 'p-name'; name.textContent = u[`sig_${r.key}`];
    const st = document.createElement('span'); st.className = 'p-status';
    const arrow = document.createElement('b'); arrow.setAttribute('aria-hidden', 'true'); arrow.textContent = ARROW[r.dir];
    st.append(arrow, ' ', u[`st_${r.status}`]);
    const bar = document.createElement('i'); bar.className = 'p-bar';
    const fillEl = document.createElement('b');
    if (r.frac == null) bar.classList.add('na');
    fillEl.style.transform = 'scaleX(0)';
    bar.append(fillEl);
    li.append(name, st, bar);
    requestAnimationFrame(() => requestAnimationFrame(() => { fillEl.style.transform = `scaleX(${r.frac ?? 0})`; }));
    return li;
  }));
}

// The reason line in the current language (entries keep numbers, not text, so a switch re-renders)
function entryReason(e) {
  if (e.missed) return `${L().reasons.missed} — ${L().breakSuffix}`;
  if (e.kind === 'calibration') return L().reasons.calib;
  return reasonLine({ band: e.band, parts: e.parts, latencyRatio: e.latencyRatio, paceRatio: e.paceRatio }, e, false);
}

function showCheckRow(e) {
  const row = $('checkRow');
  row.hidden = false;
  row.style.animation = 'none'; void row.offsetWidth; row.style.animation = '';
  $('checkScore').textContent = e.kind === 'calibration' && !e.missed ? `${Math.min(2, S.trip.calibDone)}/2` : String(e.score);
  const worst = e.kind === 'calibration' && !e.missed ? null : plainBreakdown(e).filter((r) => r.tone === 'alarm' || r.tone === 'warn')[0];
  $('checkReason').textContent = entryReason(e);
  $('checkMeta').textContent = worst ? `${U()[`sig_${worst.key}`]}: ${U()[`st_${worst.status}`]}` : U().howNormal + ': ' + U().st_normal;
}

const hideScore = () => { $('scoreCard').hidden = true; $('checkRow').hidden = true; };

function toggleSheet(open) {
  const p = $('checkPanel');
  const on = open ?? !p.classList.contains('open');
  p.classList.toggle('open', on);
  $('scrim').hidden = !on;
  $('checkRow').setAttribute('aria-expanded', String(on));
}

const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

// trip-log wording in the current language (English until lines.json has loaded)
const LT_EN = { sms: { none: 'not set up', twilio: 'Twilio configured', public: 'off on public demo' }, smsPreview: 'SMS preview shown (demo, nothing sent)', alarmTapped: "alarm cleared by the I'm awake button after {s} s", alarmCancelled: 'alarm cancelled after {s} s, heard “{heard}”', noAnswer: '(no answer)' };
const LT = () => (S.data && U().logText) || LT_EN;
function renderProfileMeta() {
  const p = S.profile;
  const b = S.trip?.baseline;
  $('logMeta').textContent = [
    p ? `${p.name} · ${p.routeEn || p.routeLabel || 'route not set'} · contact ${p.demoPreset ? 'demo contact' : maskPhone(p.contact)}` : 'Not set up yet',
    b ? `baseline: latency ${(b.latencyMs / 1000).toFixed(1)} s, ${b.wps} words/s` : 'baseline: after 2 calibration answers',
    ...(S.trip?.learned ? [`${baselineNote(S.trip.learned)} (70% learned, 30% today)`] : []),
    `SMS: ${LT().sms[S.smsMode || 'none']}`,
    S.demo ? 'demo timers (1 min = 1 s)' : 'real timers',
  ].join('  ·  ');
}

function renderLive(tr) {
  const list = $('liveList');
  // real check-ins only; the baseline answers collapse into one summary line at the end
  const entries = tr ? [...tr.log].filter((e) => e.kind !== 'calibration' || e.missed).reverse().slice(0, 6) : [];
  const baseN = tr ? tr.log.filter((e) => e.kind === 'calibration' && !e.missed).length : 0;
  if (!entries.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = U().emptyList; list.replaceChildren(li); }
  else list.replaceChildren(...entries.map((e) => {
    const li = document.createElement('li');
    const lv = document.createElement('span'); lv.className = `lv ${e.missed ? 'red' : e.score >= 75 ? 'steady' : e.score >= 40 ? 'amber' : 'red'}`;
    lv.title = e.levelAfter === 'steady' ? 'no change noticed' : e.levelAfter;
    const sc = document.createElement('span'); sc.className = 'sc';
    const isBase = e.kind === 'calibration' && !e.missed;
    sc.textContent = isBase ? fill(U().baselineN, { n: baseIndex(tr, e) }) : String(e.score);
    if (isBase) sc.classList.add('sc-base');
    const q = document.createElement('span'); q.className = 'q'; q.textContent = e.missed ? `(${U().st_noAnswer})` : e.transcript; q.title = e.question;
    const t = document.createElement('span'); t.className = 't'; t.textContent = e.latencyMs == null ? '—' : `${(e.latencyMs / 1000).toFixed(1)} s`;
    li.append(lv, sc, q, t);
    return li;
  }));
  if (baseN) {
    const li = document.createElement('li');
    li.className = 'base-row';
    const b = tr.baseline;
    li.textContent = b ? fill(U().baseSummary, { n: baseN, lat: (b.latencyMs / 1000).toFixed(1) }) : fill(U().baseProgress, { n: Math.min(2, baseN) });
    if (!entries.length) list.replaceChildren(li); else list.append(li);
  }
  // trend of the last 12 scored check-ins over the three bands
  const pts = tr ? tr.log.filter((e) => e.kind !== 'calibration' || e.missed).slice(-12) : [];
  const X0 = 8, X1 = 292, Y0 = 8, Y1 = 104;
  const y = (v) => Y1 - (v / 100) * (Y1 - Y0);
  const xs = (i) => (pts.length < 2 ? (X0 + X1) / 2 : X0 + 6 + (i * (X1 - X0 - 12)) / (pts.length - 1));
  const col = { steady: 'var(--lvl-ok)', amber: 'var(--lvl-warn)', red: 'var(--lvl-alarm)' };
  // finale spec fix 7: no coloured bands, no dashes; hairline rules at 40 and 75 labelled at the right edge,
  // a 2 px line and one 8 px end dot in the level colour
  const rule = (v) => `<line x1="${X0}" x2="${X1}" y1="${y(v)}" y2="${y(v)}" stroke="var(--hairline)" stroke-width="1"/><text x="${X1 + 4}" y="${y(v) + 4}" text-anchor="start" class="ax">${v}</text>`;
  let svgInner = [40, 75].map(rule).join('');
  if (pts.length > 1) svgInner += `<polyline points="${pts.map((e, i) => `${xs(i).toFixed(1)},${y(e.score).toFixed(1)}`).join(' ')}"/>`;
  const last = pts[pts.length - 1];
  if (last) svgInner += `<circle cx="${xs(pts.length - 1).toFixed(1)}" cy="${y(last.score).toFixed(1)}" r="4" fill="${col[last.levelAfter] || col.steady}"/>`;
  $('spark').innerHTML = svgInner;
  $('spark').hidden = pts.length < 2;
  $('spark').setAttribute('aria-label', `Last ${pts.length} scores`);
  const b = tr?.baseline;
  $('liveBase').textContent = b ? fill(U().yourBaseline, { lat: (b.latencyMs / 1000).toFixed(1), wps: b.wps }) : U().baselinePending;
}

// "Baseline 1/2" numbering for calibration rows
function baseIndex(tr, e) {
  const cal = tr.log.filter((x) => x.kind === 'calibration' && !x.missed);
  return Math.min(2, cal.indexOf(e) + 1 || cal.length);
}

function eventText(ev) {
  const { at, type, ...r } = ev;
  switch (type) {
    case 'alarm-cancelled': return r.heard === '(tapped)' ? fill(LT().alarmTapped, { s: Math.round((r.afterMs || 0) / 1000) }) : fill(LT().alarmCancelled, { s: Math.round((r.afterMs || 0) / 1000), heard: r.heard || '' });
    case 'alarm-tap': return fill(LT().alarmTapped, { s: Math.round((r.afterMs || 0) / 1000) });
    case 'sms': if (r.state === 'demo-off') return LT().smsPreview;
      return `SMS ${r.state}${r.detail ? ` — ${r.detail}` : ''}${r.sidLast4 ? ` (…${r.sidLast4})` : ''}${r.duplicate ? ' (duplicate, not re-sent)' : ''}`;
    case 'alarm': return `alarm — ${r.reason === 'no-answer' ? 'no answer within 16 s' : 'answers much slower than at the start'}`;
    case 'command': return `command “${r.intent}” — heard “${r.heard}”`;
    case 'break-reminder': return `2-hour break reminder${r.stop ? ` — ${r.stop}` : ''}`;
    case 'simulated': return `${r.kind} (demo control)`;
    case 'trip-start': return `trip started${r.route ? ` — ${r.route}` : ''}${r.demo ? ' (demo timers)' : ''}`;
    default: return type.replace(/-/g, ' ') + (Object.keys(r).length ? ' · ' + Object.entries(r).filter(([, v]) => v != null && v !== '' && v !== false).map(([k, v]) => `${k}: ${v}`).join(', ') : '');
  }
}

// "Why": the last decisions as rows, from the trip log and events (lib/trace.js). Display only.
const whyWide = matchMedia('(min-width: 1100px)');
function placeWhy() {
  const w = $('why');
  const host = whyWide.matches ? $('checkPanel') : $('whyPhoneSlot');
  const cc = $('contactCard');
  if (whyWide.matches) { if (w.nextElementSibling !== cc || cc.nextElementSibling !== $('liveCard')) $('liveCard').before(w, cc); }
  else if (w.parentElement !== host) host.append(w, cc);
  if (!S.whyTouched) w.open = whyWide.matches; // open in the desktop column, a closed "Why?" toggle on the phone
}
// "What your contact receives": the exact SMS text and the ladder step that sends it. Display only.
function renderContactCard() {
  const p = S.profile;
  const card = $('contactCard');
  card.hidden = !S.trip || !p;
  if (card.hidden) return;
  const c = U().contactCard;
  $('ccTitle').textContent = c.title; $('ccTitle').lang = S.lang;
  $('ccTag').textContent = c.preview; $('ccTag').lang = S.lang;
  $('ccSms').textContent = alertText({ name: p.name, reason: 'no-answer', route: p.routeEn || p.routeLabel || '', km: Math.round(tripKm()), time: Date.now() });
  $('ccStep').textContent = fill(c.step, { s: Math.round(T().escalateAt / 1000), ok: U().okBtn }); $('ccStep').lang = S.lang;
  $('ccNote').textContent = p.demoPreset ? `${contactName()} · ${c.demoNote}` : fill(c.realNote, { who: p.contactName ? `${p.contactName} (${maskPhone(p.contact)})` : maskPhone(p.contact) }); $('ccNote').lang = S.lang;
}
function renderWhy() {
  renderContactCard();
  const rows = traceRows(S.trip, { limit: 5 });
  $('whyVerdict').textContent = verdict(rows);
  $('whyRows').replaceChildren(...rows.map((r) => {
    const li = document.createElement('li');
    li.className = 'why-row';
    if (r.level) li.dataset.level = r.level;
    const time = document.createElement('time'); time.textContent = fmtTime(r.at);
    const dl = document.createElement('dl');
    const heard = r.heard ? `“${r.heard}”` : r.source === 'tap' ? '(button)' : '(no answer)';
    for (const [k, v, cls] of [['Heard', heard, r.source === 'typed' ? 'typed' : ''], ...(r.reply ? [['Reply', r.reply, 'reply']] : []), ['Read as', r.readAs], ['Rule', r.rule, 'rule'], ['Action', r.action]]) {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v; if (cls) dd.className = cls;
      if (k === 'Heard' && r.heard) dd.lang = S.lang;
      if (k === 'Heard' && r.source === 'typed') { const tag = document.createElement('span'); tag.className = 'why-tag'; tag.textContent = 'typed'; dd.append(' ', tag); }
      dl.append(dt, dd);
    }
    li.append(time, dl);
    return li;
  }));
}

function renderLog() {
  renderProfileMeta();
  renderLive(S.trip);
  renderWhy();
  const tr = S.trip || store.get('jr.lastTrip')?.trip;
  const body = $('logBody');
  if (!tr || !tr.log.length) {
    body.innerHTML = '<tr class="empty"><td colspan="8">No check-ins yet. They appear here as you answer.</td></tr>';
  } else {
    body.replaceChildren(...[...tr.log].reverse().map((e) => {
      const row = document.createElement('tr');
      const cells = [
        `${e.n}${e.kind === 'calibration' ? ' (cal)' : ''}`, fmtTime(e.at), e.question,
        e.missed ? LT().noAnswer : e.transcript,
        e.latencyMs == null ? '-' : `${e.latencyMs} ms`, e.wps ? String(e.wps) : '-', `${e.score}`, '',
      ];
      cells.forEach((c, i) => {
        const td = document.createElement('td');
        td.textContent = c;
        if ([0, 1, 4, 5, 6].includes(i)) td.className = 'num';
        if (i === 7) { const s = document.createElement('span'); s.className = `lv ${e.levelAfter}`; s.textContent = (U().levelShort || {})[e.levelAfter] || e.levelAfter; td.append(s); }
        if (i === 3 && !e.missed) td.title = e.breakdown;
        row.append(td);
      });
      return row;
    }));
  }
  const list = $('eventList');
  if (!tr || !tr.events.length) list.innerHTML = '<li class="empty">No events yet.</li>';
  else list.replaceChildren(...[...tr.events].reverse().slice(0, 60).map((ev) => {
    const li = document.createElement('li');
    const time = document.createElement('time'); time.textContent = fmtTime(ev.at);
    li.append(time, eventText(ev));
    return li;
  }));
}

function exportJson() {
  const tr = S.trip || store.get('jr.lastTrip')?.trip;
  const p = S.profile || store.get('jr.lastTrip')?.profile;
  const out = {
    app: 'Jaagte Raho', exportedAt: new Date().toISOString(),
    measures: 'how quickly and fluently the driver answers vs their own start-of-trip baseline',
    demo: S.demo, timings: T(),
    driver: p ? { name: p.name, lang: p.lang, route: p.routeEn || p.routeLabel, contact: p.demoPreset ? 'demo contact' : maskPhone(p.contact), consentAt: p.consentAt } : null,
    trip: tr ? { id: tr.id, startedAt: new Date(tr.startedAt).toISOString(), level: tr.level, baseline: tr.baseline, learned: tr.learned || null } : null,
    checkins: tr?.log || [], events: tr?.events || [],
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = `jaagte-raho-trip-${tr?.id || 'empty'}.json`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// End trip by tap needs a second tap within 5 s (the first one only arms it and says so).
const END_TAP_MS = 5000;
function tapEndTrip(e) {
  const b = e?.currentTarget?.id === 'endTripLive' ? $('endTripLive') : $('endTripBtn');
  if (S.endArmedAt && Date.now() - S.endArmedAt < END_TAP_MS) { S.endArmedAt = 0; b.textContent = b.dataset.label || b.textContent; return endTrip(); }
  S.endArmedAt = Date.now();
  b.dataset.label ||= b.textContent;
  b.textContent = U().endTripTapAgain; b.lang = S.lang;
  toast(U().endTripTapAgain);
  setTimeout(() => { if (S.endArmedAt && Date.now() - S.endArmedAt >= END_TAP_MS) { S.endArmedAt = 0; b.textContent = b.dataset.label; } }, END_TAP_MS + 50);
}
function endTrip() {
  if (!S.trip) return;
  const who = name();
  event('trip-end');
  S.stopped = true;
  V.stopAlarm(); V.cancelSpeech(); stopHearing(); // also releases a pending tap / type answer, so begin() is free again
  const demo = Boolean(S.profile?.demoPreset);
  if (demo) store.del('jr.lastTrip'); else store.set('jr.lastTrip', { trip: S.trip, profile: S.profile });
  const ended = recordTrip(S.trip, S.profile); // My trips: compact summary on this phone
  store.del('jr.trip');
  if (demo) { S.profile = null; if (store.get('jr.profile')?.demoPreset) store.del('jr.profile'); }
  // demo timers (1 min = 1 s) and armed Try-it controls end with the demo: the next real trip runs on real timers
  if (demo || S.demo) { setDemo(false, { persist: false }); S.sim = initialSim(); }
  S.trip = null; S.esc = null;
  $('alarm').hidden = true; $('tripClock').hidden = true; $('tripTimer').hidden = true; $('nextRow').hidden = true; $('endTripBtn').hidden = true; $('endTripLive').hidden = true;
  banner('sms');
  toggleLog(false);
  bootStartScreen();
  if (ended) showTripEnd(ended, who); // thanks + time, stops, alarms; My trips one tap away
}

// End-of-trip screen (#tripEnd): shown before My trips, with a link to it.
// "2 मिनट", "1 घंटा 5 मिनट": units from lines.json (ui.tripEnd.mins / hours), never English inside a Hindi trip
const drivenText = (ms) => { const c = U().tripEnd; const m = Math.round(ms / 60000); return m >= 60 ? fill(c.hours, { h: Math.floor(m / 60), m: m % 60 }) : m >= 1 ? fill(c.mins, { m }) : mmss(ms); };
function showTripEnd(ended, who) {
  const c = U().tripEnd;
  $('tripEndTitle').textContent = fill(c.title, { name: who || '' }).replace(/^(\S+), \./, '$1.');
  $('tripEndTime').textContent = fill(c.time, { t: drivenText(ended.end - ended.start) });
  $('tripEndStops').textContent = fill(c.stops, { n: (ended.stops || []).length });
  $('tripEndAlarms').textContent = fill(c.alarms, { n: ended.alarms || 0 });
  $('tripEndTrips').textContent = c.trips;
  $('tripEndClose').textContent = c.close;
  for (const id of ['tripEndTitle', 'tripEndTime', 'tripEndStops', 'tripEndAlarms', 'tripEndTrips', 'tripEndClose']) $(id).lang = S.lang;
  $('tripEndTrips').onclick = () => { showScreen('screenStart'); openTrips({ ended }); };
  $('tripEndClose').onclick = () => showScreen('screenStart');
  showScreen('tripEnd');
}

// ---------------------------------------------------------------- render loop
const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function renderClock(ms) {
  const sec = Math.floor(ms / 1000);
  const txt = sec < 3600 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : `${Math.floor(sec / 3600)}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  const el = $('tripClock');
  if (el.dataset.v === txt) return;
  const tt = $('tripTimer'); // elapsed trip time on the live screen too
  tt.hidden = false; tt.textContent = fill(U().tripTimer, { t: txt }); tt.lang = S.lang;
  el.dataset.v = txt;
  el.setAttribute('aria-label', `Trip time ${txt}`);
  el.innerHTML = [...txt].map((c) => (c === ':' ? '<span class="sep">:</span>' : `<span class="d">${c}</span>`)).join('');
}

function fillAlarmSign(stop) {
  const box = $('alarmSign');
  box.hidden = !stop;
  if (!stop) return;
  const r = route();
  $('alarmRoad').textContent = (r?.id.match(/^nh(\d+)/i) || ['', ''])[1] ? `NH ${r.id.match(/^nh(\d+)/i)[1]}` : 'NH';
  $('alarmSignLabel').textContent = U().nextStop;
  $('alarmSignName').textContent = stop.name[S.lang] || stop.name.en;
  $('alarmSignKm').textContent = `${stop.distanceKm} km`;
}
// desktop: a stop name stays on one line, shrinking a little if it must
function fitSignName() {
  const el = $('signName');
  el.style.fontSize = '';
  if (!matchMedia('(min-width: 1100px)').matches) return;
  let px = parseFloat(getComputedStyle(el).fontSize);
  while (el.scrollWidth > el.clientWidth + 1 && px > 20) { px -= 2; el.style.fontSize = `${px}px`; }
}
function renderLogHeaders() {
  const cols = U().logCols;
  if (cols) document.querySelectorAll('#log thead th').forEach((th, i) => { if (cols[i]) th.textContent = cols[i]; });
  $('closeLogBtn').setAttribute('aria-label', U().close || 'Close');
}
function renderSign(tr) {
  const r = route();
  const km = tripKm();
  const stop = S.phase === 'trip' ? (S.heldStop ? currentStop() : nextStop(r, km)) : null;
  const sign = $('nextSign');
  sign.hidden = !stop;
  $('routeCard').hidden = !stop;
  if (!stop) return;
  const nm = stop.name[S.lang] || stop.name.en;
  if (sign.dataset.stop && sign.dataset.stop !== nm && !sign.classList.contains('leaving')) {
    // like a sign passing overhead: old one slides up and out, new one rises in
    sign.classList.add('leaving');
    setTimeout(() => { sign.classList.remove('leaving'); sign.style.animation = 'none'; void sign.offsetWidth; sign.style.animation = ''; }, 200);
    setTimeout(() => fillSign(stop, nm, r), 200);
  } else if (!sign.classList.contains('leaving')) fillSign(stop, nm, r);
  const list = $('routeStops');
  if ((S.inCheckin || tr.alarm) && list.dataset.key) return; // the route list freezes with the sign
  const ahead = r.stops.filter((x) => x.km > km + 0.5).slice(0, 4);
  const dist = (x) => Math.max(1, Math.round(x.km - km)); // the same formula as nextStop().distanceKm on the sign
  const key = ahead.map((x) => `${x.km}:${dist(x)}`).join(',') + S.lang;
  if (list.dataset.key !== key) {
    list.dataset.key = key;
    list.replaceChildren(...ahead.map((x, i) => {
      const li = document.createElement('li');
      if (i === 0) li.className = 'next';
      const n = document.createElement('span'); n.textContent = x.name[S.lang] || x.name.en;
      const k = document.createElement('span'); k.className = 'km'; k.textContent = `${dist(x)} km`;
      li.append(n, k);
      return li;
    }));
  }
}
function fillSign(stop, nm, r) {
  const sign = $('nextSign');
  sign.dataset.stop = nm;
  $('signRoad').textContent = (r.id.match(/^nh(\d+)/i) || ['', ''])[1] ? `NH ${r.id.match(/^nh(\d+)/i)[1]}` : 'NH';
  $('signLabel').textContent = U().nextStop;
  $('signName').textContent = nm;
  $('signName').lang = S.lang;
  fitSignName();
  // the same rounded km the voice says (nextStop().distanceKm); frozen while a question or the alarm is live
  const txt = `${stop.distanceKm} km`;
  const kmEl = $('signKm');
  kmEl.dataset.stop = nm;
  if (kmEl.textContent !== txt) { // same formula and timing as the route list; held while a question/alarm is open
    S.kmAt = Date.now();
    kmEl.textContent = txt;
    kmEl.classList.remove('tick'); void kmEl.offsetWidth; kmEl.classList.add('tick');
  }
}

function renderTick() {
  const tr = S.trip;
  if (!tr) return;
  const now = Date.now();
  renderClock(now - tr.startedAt);
  refreshLevel();
  syncSceneMode();
  renderSign(tr);
  renderLadder(now);
  $('endTripLive').hidden = !(S.phase === 'trip' && !tr.alarm); // visible through the trip, never during the alarm
  { const hb = $('helpBtn'); hb.hidden = !(S.phase === 'trip' && !tr.alarm); if (hb.textContent !== U().helpBtn) { hb.textContent = U().helpBtn; hb.lang = S.lang; } }
  if (S.heardUntil && now > S.heardUntil) { S.heardUntil = 0; $('heardChip').hidden = true; }
  let label = U().next, remaining = 0, span = 1;
  if (tr.pausedUntil) {
    label = U().backIn; remaining = tr.pausedUntil - now; span = T().chaiBreak;
    // the dial shows the break and the minutes left (never 0/100)
    if (!S.breakShown) { S.breakShown = true; dial?.set(null); renderOdo(U().paused); }
  }
  else if (S.phase === 'trip') {
    S.breakShown = false;
    remaining = dueAt() - now;
    span = tr.calibDone < 2 ? Math.max(T().calibAt[0], 1500) : intervalFor(tr.level, new Date(), T());
    if (tr.calibDone < 2) label = U().calib;
  }
  const live = !tr.pausedUntil && S.phase === 'trip' && (S.inCheckin || (tr.calibDone >= 2 && remaining <= 1000)); // never "0:00"
  $('nextLabel').textContent = label;
  $('nextCountdown').textContent = !navigator.onLine && !S.dz && !S.inCheckin && !tr.pausedUntil ? U().offlinePaused : live ? U().now : remaining > 0 && !(tr.calibDone < 2 && !tr.pausedUntil) ? mmss(remaining) : '';
  if (live) remaining = 0;
  if (tr.pausedUntil && S.voiceState !== 'speaking' && S.voiceState !== 'listening' && remaining > 0) $('caption').textContent = fill(U().breakCaption, { t: mmss(remaining) });
  $('nextRow').classList.toggle('paused', Boolean(tr.pausedUntil));
  $('nextRow').classList.toggle('asking', Boolean(S.inCheckin && !tr.pausedUntil));
  const k = Math.max(0, Math.min(1, 1 - remaining / span));
  $('laneFill').style.clipPath = `inset(0 ${((1 - k) * 100).toFixed(1)}% 0 0)`;
  $('nextRow').classList.toggle('calib', tr.calibDone < 2 && !tr.pausedUntil);
  document.body.classList.toggle('in-trip', S.phase === 'trip');
  if (tr.alarm) {
    const a = tr.alarm;
    const age = (now - a.since) / 1000;
    // 1 Hz breathing; after 20 s unanswered at most 1.5 Hz. Volume rises, brightness does not.
    if (age > 20 && !a.fast && !a.manual) { a.fast = true; $('alarm').style.setProperty('--alarm-period', '0.667s'); resumeBeeps({ rampSec: 1, hz: 1.5 }); }
    if (!a.fast) $('alarm').style.setProperty('--alarm-period', '1s');
    if (now - (S.lastBuzz || 0) > 1000) { S.lastBuzz = now; navigator.vibrate?.([400, 600]); }
    if (S.esc?.pending && now - (S.esc.at || 0) > 15000) retryPendingSms();
    // the SMS timer runs on the wall clock, independent of listening or confirms
    if (smsDue(a, now)) { a.escalated = true; persist(); escalate(a.reason, a.alertId); }
    const left = Math.ceil(Math.max(0, a.escalateAt - now) / 1000);
    $('alarmEscalate').classList.toggle('done', a.escalated);
    // the same countdown, now naming who gets it ("13 सेकंड में सुनीता को SMS जाएगा")
    $('alarmSmsLine').textContent = fill(U().escInTo, { n: left, who: contactName() }); $('alarmSmsLine').lang = S.lang;
    $('alarmEscEn').textContent = S.lang === 'en' ? '' : `SMS to ${S.profile?.contactName || 'your contact'} in ${left} s unless you answer`;
  }
}

// ---------------------------------------------------------------- the escalation ladder (display only)
// question -> louder re-ask -> alarm -> SMS. Painted from renderTick (the existing 250 ms loop) with a
// linear CSS transition, so it moves smoothly without a timer of its own. Reads lib/ladder.js only.
const LADDER_ICON = {
  ask: '<path d="M4 5h16v10H10l-5 4v-4H4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="9" cy="10" r="1.2" fill="currentColor"/><circle cx="12" cy="10" r="1.2" fill="currentColor"/><circle cx="15" cy="10" r="1.2" fill="currentColor"/>',
  reask: '<path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  alarm: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M10 20a2 2 0 0 0 4 0" fill="none" stroke="currentColor" stroke-width="2"/>',
  sms: '<rect x="3" y="6" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3.5 7l8.5 6 8.5-6" fill="none" stroke="currentColor" stroke-width="2"/>',
};
function buildLadder(el, t) {
  const labels = U().ladder || {};
  const nodes = ladderNodes(t);
  el.dataset.built = `${S.lang}|${t.escalateAt}`;
  el.style.setProperty('--p1', `${(nodes[1].at / t.escalateAt) * 100}%`);
  el.style.setProperty('--p2', `${(nodes[2].at / t.escalateAt) * 100}%`);
  el.innerHTML = `<div class="lad-rail"><div class="lad-track"></div><div class="lad-fill"></div>
    <div class="lad-cur"><span class="lad-chip"></span></div>
    ${nodes.map((n) => `<div class="lad-node" data-key="${n.key}" data-state="todo" style="left:${(n.at / t.escalateAt) * 100}%">
      <span class="lad-t">${Math.round(n.at / 1000)}<small>s</small></span>
      <span class="lad-ring"><svg viewBox="0 0 24 24" aria-hidden="true">${LADDER_ICON[n.key]}</svg></span>
      <span class="lad-lab" lang="${S.lang}">${labels[n.key] || ''}</span></div>`).join('')}</div>`;
  el.setAttribute('aria-label', nodes.map((n) => `${labels[n.key] || n.key} ${Math.round(n.at / 1000)} s`).join(', '));
}
function renderLadder(now = Date.now()) {
  const t = T();
  const r = ladderState({ now, askedAt: S.ladderQ?.askedAt ?? null, reaskAt: S.ladderQ?.reaskAt ?? null, alarm: S.trip?.alarm || null }, t);
  for (const el of [$('ladder'), $('alarmLadder')]) {
    if (!el) continue;
    el.hidden = !S.trip;
    if (!S.trip) continue;
    if (el.dataset.built !== `${S.lang}|${t.escalateAt}`) buildLadder(el, t);
    el.dataset.stage = r.stage || '';
    el.style.setProperty('--k', r.frac.toFixed(4));
    el.querySelectorAll('.lad-node').forEach((n, i) => { if (n.dataset.state !== r.nodes[i].state) n.dataset.state = r.nodes[i].state; });
    el.querySelector('.lad-chip').textContent = cursorText(r.elapsedMs);
  }
}

// Mic level drives the listening rings, smoothed so real-mic jitter does not flicker.
let micSmooth = 0;
function micLoop() {
  if ($('alarm').hidden) { S.micRaf = 0; return; } // runs only while the alarm is visible
  micSmooth += (V.micLevel() - micSmooth) * 0.25;
  $('alarmMicRing').style.transform = `scale(${0.8 + micSmooth * 0.6})`;
  S.micRaf = requestAnimationFrame(micLoop);
}

// ---------------------------------------------------------------- environment states
async function requestWakeLock() {
  if (document.visibilityState !== 'visible') return; // asked again on visibilitychange
  try {
    if (!('wakeLock' in navigator)) throw new Error('no wake lock');
    S.wakeLock = await navigator.wakeLock.request('screen');
    banner('screen');
    // released by the system (battery saver, tab hidden): say so while the trip runs
    S.wakeLock.addEventListener?.('release', () => { S.wakeLock = null; if (S.trip && document.visibilityState === 'visible') screenOnBanner(); });
  } catch { if (S.trip || S.running) screenOnBanner(); }
}
// "Screen on rakhein" with one tap to ask for the wake lock again
function screenOnBanner() {
  const [title, text] = U().screenOn;
  banner('screen', 'warn', title, text, { label: U().screenOnRetry, run: requestWakeLock });
}

document.addEventListener('visibilitychange', () => {
  // call pause (lib/callpause.js onVisibility): hidden ends it; visible again = a check-in now
  const vis = onVisibility({ pause: S.callPause, trip: S.trip, visible: !document.hidden, now: Date.now() });
  if (vis.ended) endCallPause('hidden');
  if (vis.forceAt && S.phase === 'trip' && !S.inCheckin) { S.trip.forceAt = vis.forceAt; stopHearing(); }
  if (document.hidden) {
    document.title = '(!) Keep Jaagte Raho open';
    if (S.trip) event('tab-hidden');
  } else {
    document.title = 'Jaagte Raho';
    if (S.trip) {
      banner('hidden', 'warn', UB().hidden[0], UB().hidden[1]);
      requestWakeLock();
      clearTimeout(S.hiddenTimer);
      S.hiddenTimer = setTimeout(() => { if (!document.hidden) banner('hidden'); }, 10000);
    }
  }
});
// Offline: check-ins pause (they need the speech service); break reminders continue; an alarm already
// running continues (tap to cancel) and says SMS cannot go. Back online: resume after a short delay.
function goOffline(why) {
  if (!S.offline) { S.offline = true; S.offlineSince = Date.now(); event('offline', { why }); }
  if (S.trip) enterDeadZone('offline'); // dead zone: check-ins go on by voice loudness (lib/offline.js)
  else banner('net', 'bad', UB().offline, U().offlineBanner);
  if (S.trip?.alarm && (!S.esc || S.esc.state === 'sending')) { S.esc = { state: 'offline' }; renderEsc(); }
}
// An SMS that came due offline, or failed for a network reason, goes again (same alert id; the server never
// double-sends). Called on 'online', on resume after a refresh, and every 15 s from the tick while pending.
function retryPendingSms() {
  const a = S.trip?.alarm;
  if (!a || !a.escalated || !navigator.onLine || S.smsRetrying) return;
  if (!(S.esc?.pending || S.esc?.state === 'offline')) return;
  S.smsRetrying = true;
  escalate(a.reason, a.alertId).finally(() => { S.smsRetrying = false; });
}
function goOnline() {
  if (S.dz?.why === 'offline' || S.dz?.why === 'speech') leaveDeadZone();
  if (!S.offline) { banner('net'); retryPendingSms(); return; }
  S.offline = false; S.saidOfflineTrip = false; S.onlineAt = Date.now() + 4000;
  banner('net');
  if (S.trip) event('online');
  // an SMS that came due while offline goes now (same alert id: the server never double-sends)
  retryPendingSms();
  const a = S.trip?.alarm;
  if (a && !a.escalated && S.esc?.state === 'offline') { S.esc = null; renderEsc(); }
}
function offlineHold(now) {
  if (S.offline && navigator.onLine) goOnline(); // missed 'online' event
  if (!S.inCheckin && !S.trip?.alarm && !navigator.onLine && !S.offline) goOffline('browser');
  return !navigator.onLine || Boolean(S.onlineAt && now < S.onlineAt);
}
window.addEventListener('offline', () => goOffline('browser'));
window.addEventListener('online', goOnline);

function toggleLog(force) {
  const open = force ?? $('log').hidden;
  $('log').hidden = !open;
  $('logBtn').setAttribute('aria-expanded', String(open));
  if (open) renderLog();
}

function setDemo(on, { persist = true } = {}) {
  S.demo = on;
  if (persist) store.set('jr.demo', on);
  $('demoBadge').hidden = !on;
  $('demoToggle').checked = on;
  renderProfileMeta();
}

// Screen texts for the current language (the voice follows the same setting).
function applyTexts() {
  const u = U();
  document.documentElement.lang = S.lang;
  $('heroTitle').textContent = u.tagline;
  $('brandTag').textContent = u.tagline;
  $('browserNoteText').textContent = u.openInChrome; $('copyLinkBtn').textContent = u.copyLink;
  if (!$('startNote').textContent.startsWith('A trip') && !$('startNote').textContent.startsWith('Setup needs')) $('startNote').textContent = u.chromeNote;
  $('brandTag').lang = S.lang;
  $('heroTitle').lang = S.lang;
  $('stateWord').lang = S.lang;
  $('dialWord').lang = S.lang;
  $('dialWord').textContent = u.alertLabel;
  $('odoUnit').textContent = u.outOf;
  dial?.setLabels(['', '', '']); // live dial: no zone words inside the arc; the number, ALERTNESS and the level line carry the meaning
  $('checkTitle').textContent = u.checkins;
  $('sheetClose').textContent = u.close;
  $('routeTitle').textContent = u.routeTitle;
  $('howNormal').textContent = u.howNormal;
  $('detailsLabel').textContent = u.details;
  for (const id of ['checkTitle', 'routeTitle', 'howNormal', 'detailsLabel', 'dialWord']) if ($(id)) $(id).lang = S.lang;
  if (S.trip?.log.length) {
    const last = S.trip.log[S.trip.log.length - 1];
    if (!(last.kind === 'calibration' && !last.missed)) renderPlain(last);
    if (!$('checkRow').hidden) showCheckRow(last);
    if (!$('scoreCard').hidden) $('scoreReason').textContent = entryReason(last);
    renderLive(S.trip);
  }
  if (S.esc) renderEsc();
  if (S.trip?.alarm) showAlarm(true);
  refreshLevelSafe();
  $('heroSub').textContent = u.heroSub;
  $('previewLabel').textContent = u.nextStop;
  $('startWord').textContent = u.alertLabel; $('startWord').lang = S.lang;
  if (S.stops) { const st = S.stops.routes[0].stops[0]; $('previewName').textContent = st.name[S.lang] || st.name.en; $('previewName').lang = S.lang; }
  // the demo is the primary door (no setup, no mic prompt first); a saved trip to continue takes the amber button instead
  $('startBtn').textContent = S.resumable ? u.resume : u.startOwn;
  $('startBtn').className = S.resumable ? 'primary' : 'secondary start-own';
  $('demoDriverBtn').className = S.resumable ? 'secondary demo-cta' : 'primary demo-cta';
  $('newTripBtn').textContent = u.newTrip;
  for (const eb of [$('endTripBtn'), $('endTripLive')]) if (eb && u.endTrip && !S.endArmedAt) { eb.textContent = u.endTrip; eb.lang = S.lang; delete eb.dataset.label; }
  $('demoCtaMain').textContent = u.demoCta; $('demoCtaMain').lang = S.lang;
  $('demoCtaSub').textContent = u.demoSub; $('demoCtaSub').lang = S.lang;
  $('retryBtn').textContent = u.retry;
  $('langSelect').value = S.lang;
  $('langSelect').setAttribute('aria-label', u.langLabel);
  for (const b of document.querySelectorAll('#langPick [data-lang]')) b.setAttribute('aria-checked', String(b.dataset.lang === S.lang));
}

function refreshLevelSafe() { if (S.data && document.getElementById('gauge')) setLevel(displayLevel()); }

// Change language any time, also mid-trip: the next line is spoken and heard in it.
function setLang(lang) {
  if (!S.data.lines[lang] || lang === S.lang) { applyTexts(); return; }
  S.lang = lang;
  store.set('jr.lang', lang);
  if (S.profile) {
    S.profile.lang = lang;
    if (S.profile.demoPreset) { S.profile.name = S.data.demoName[lang]; S.profile.contactName = S.data.demoContactName?.[lang]; const r = route(); if (r) S.profile.routeLabel = r.label[lang]; }
    if (S.profile.consentAt && S.phase !== 'setup' && !S.profile.demoPreset) store.set('jr.profile', S.profile); // the demo preset is never saved
  }
  applyTexts();
  if (S.trip) { refreshLevel(); event('language', { lang }); persist(); }
  else if (S.phase === 'setup' || S.phase === 'ready') refreshLevel();
  if (S.trip?.alarm && S.heldStop) fillAlarmSign(S.heldStop); // the alarm plate in the new language
  setVoiceState(S.voiceState || 'idle'); // orb state word in the new language
  setHeard('');
  if (S.captionRe) { const re = S.captionRe; try { setCaption(re()); S.captionRe = re; } catch { /* line no longer applies */ } }
  renderLogHeaders();
  renderLadder();
  banner('voice');
  if (V.voicesReadyNow() && !V.hasVoice(code())) banner('voice', 'warn', UB().noVoice[0], fill(UB().noVoice[1], { lang: S.data.langs[S.lang].name }));
}

function bootStartScreen() {
  let saved = store.get('jr.trip');
  // a demo trip that was never ended is not offered on a plain visit (wrong driver, real timers): drop it silently
  if (saved?.profile?.demoPreset && !S.demo) { store.del('jr.trip'); saved = null; }
  const resumable = saved?.trip && saved?.profile && Date.now() - saved.trip.startedAt < 24 * 3600 * 1000;
  S.resumable = Boolean(resumable);
  applyTexts();
  $('newTripBtn').hidden = !resumable;
  $('startBtn').disabled = false;
  S.phase = 'start';
  showScreen('screenStart');
  S.resume = resumable ? saved : null;
  return resumable ? saved : null;
}

// The mic track can end mid-trip (phone call, Bluetooth switch). Keep the trip running and
// reopen the mic with backoff; meanwhile the signals show n/a and silence still alarms.
V.onMicLost(async () => {
  if (S.typed) return; // tap / type mode: nothing to reconnect
  banner('mic', 'bad', UB().mic, UB().micLost);
  if (S.trip) event('mic-lost');
  for (let wait = 1000; !S.stopped; wait = Math.min(wait * 2, 8000)) {
    await sleep(wait);
    try { await V.openMic(); banner('mic'); if (S.trip) event('mic-back'); return; } catch { /* keep trying */ }
  }
});

// Call pause (lib/callpause.js): ONLY the device's own busy-mic signals (V.onMicBusy) hold new
// check-ins, offlineHold-style, from driveLoop after the alarm branch, so a running alarm, its SMS
// countdown and the "I'm awake" button are never touched. Probe every 3 s; mic back = a check-in now;
// after 15 min the ladder resumes anyway (no mic -> the existing no-mic / tap-type path).
V.onMicBusy((signal) => {
  if (!S.trip || S.phase !== 'trip' || S.typed) return;
  const visible = document.visibilityState === 'visible'; // hidden = screen lock / background: never a call pause
  if (!visible) { if (S.callPause) endCallPause('hidden'); return; }
  const p = startPause({ signal, trip: S.trip, pause: S.callPause, now: Date.now(), visible });
  if (p && p !== S.callPause) { S.callPause = p; event('call-pause', { signal }); banner('call', 'warn', ...UB().callPause); }
});
function endCallPause(why) { S.callPause = null; banner('call'); event('call-pause-end', { why }); }
async function callPauseHold(now) {
  const st = pauseStatus({ pause: S.callPause, trip: S.trip, now, visible: document.visibilityState === 'visible' });
  if (st === 'end') { endCallPause('hidden'); return false; }
  if (st === 'run') return false;
  if (st === 'cap') { S.callPause.capped = true; banner('call'); event('call-pause-cap'); S.trip.forceAt = now; return false; }
  if (probeDue(S.callPause, now)) {
    S.callPause.lastProbe = now;
    if (await V.probeMic()) {
      const back = micBack({ pause: S.callPause, trip: S.trip, now: Date.now() });
      S.callPause = back.pause; banner('call'); event('call-pause-end');
      if (back.forceAt) S.trip.forceAt = back.forceAt; // an immediate check-in
      return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------- one tab only
const TAB = Math.random().toString(36).slice(2);
const otherTab = () => { const l = store.get('jr.lock'); return l && l.tab !== TAB && Date.now() - l.ts < 6000 ? l : null; };
const holdLock = () => store.set('jr.lock', { tab: TAB, ts: Date.now(), since: S.lockSince });
setInterval(() => {
  if (!S.running) { if (!S.trip) renderTabLock(); return; }
  const other = otherTab();
  // two running tabs: the one that started later steps down
  if (other && (other.since || 0) < S.lockSince) { showFatal('other-tab'); return; }
  holdLock();
}, 2000);
window.addEventListener('pagehide', () => { const l = store.get('jr.lock'); if (l?.tab === TAB) store.del('jr.lock'); });
function renderTabLock() {
  if (S.phase !== 'start') return;
  const busy = Boolean(otherTab());
  $('startBtn').disabled = busy;
  if (busy) { $('startNote').textContent = 'A trip is running in another tab. Use that tab.'; if ($('howItWorks')) $('howItWorks').open = true; }
  else $('startNote').textContent = U().chromeNote;
}

// iOS Safari: speechSynthesis and Web Audio are only unlocked by a call made synchronously inside the tap.
function unlockAudio() {
  try { if ('speechSynthesis' in window) speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(' '), { volume: 0 })); } catch { /* no TTS */ }
  try { V.audioContext(); } catch { /* no Web Audio */ }
}

// Android Back mid-trip must not silently leave a running trip: one history entry is held while the app
// runs; Back re-pushes it and says how to end the trip. Closing or reloading the tab asks first.
function guardBack() { if (!history.state?.jr) history.pushState({ jr: 'trip' }, ''); }
const tripLive = () => Boolean(S.running && !S.stopped && (S.trip || S.phase === 'ready' || S.phase === 'setup'));
addEventListener('popstate', () => { if (tripLive()) { history.pushState({ jr: 'trip' }, ''); toast(U().endTripFirst); } });
addEventListener('beforeunload', (e) => { if (tripLive() && S.trip) { e.preventDefault(); e.returnValue = ''; } });

async function begin(resume, opts = {}) {
  // no anonymous path: a trip (own or demo) needs a session; an alarm already running still resumes (safety)
  if (!store.get('jr.session')?.number && !resume?.trip?.alarm) { window.dispatchEvent(new CustomEvent('jr:needsession')); return; }
  if (!S.running && otherTab()) { showFatal('other-tab'); return; }
  if (S.running) return; // rapid taps
  S.running = true;
  S.stopped = false;
  S.lockSince = Date.now(); holdLock();
  $('startBtn').disabled = true;
  guardBack();
  try {
    V.audioContext();
    const hint = setTimeout(() => banner('mic', 'warn', UB().mic, UB().micAllow), 1500);
    try { if (!S.typed) await V.openMic(); }
    catch (e) { if (NO_VOICE_ERRORS.has(e?.code)) enterTyped(e.code); else throw e; } // denied / no mic: tap or type
    finally { clearTimeout(hint); banner('mic'); }
    await V.voicesReady();
    if (!V.hasVoice(code())) banner('voice', 'warn', UB().noVoice[0], fill(UB().noVoice[1], { lang: S.data.langs[S.lang].name }));
    requestWakeLock();
    showScreen('screenLive');
    if (!S.noiseMeter) S.noiseMeter = mountNoiseMeter($('liveCard'), { state: V.noiseState, truckNoise: V.truckNoise, demo: S.demo });
    try { mountEarsPanel(); } catch { /* display only: never blocks the trip */ }
    setLevel('setup');
    setDial(null, '---');
    dial.refreshTheme();
    dial.wake();
    if (resume) await resumeTrip(resume);
    else if (opts.demoDriver) await demoDriver();
    else await runSetup();
  } catch (e) {
    if (e !== STOP) {
      console.warn('[jaagte-raho]', e?.kind || e?.code || e?.message);
      showFatal(e?.kind || e?.code || 'error');
    }
  } finally {
    S.running = false;
    $('startBtn').disabled = false;
  }
}

async function boot() {
  const saved = store.get('jr.theme');
  const theme = saved === 'night' || saved === 'dim' ? 'night' : 'day'; // light by default; never switches by itself
  document.documentElement.dataset.theme = theme;
  try {
    memory.refresh(); // Tara's facts from his account, in the background (never awaited)
    [S.data, S.stops] = await Promise.all([fetch('lines.json').then((r) => r.json()), fetch('stops.json').then((r) => r.json())]);
    if (!S.data.lines[S.lang] || !S.data.langs?.[S.lang]) S.lang = 'hi'; // a saved language this build does not have
  } catch {
    $('errTitle').textContent = 'Could not load';
    $('errBody').textContent = 'Could not load the app files. Check that the server is running, then retry.';
    showScreen('screenError');
    return;
  }
  fetch('/api/config').then((r) => r.json()).then((c) => { S.smsMode = c.publicDemo ? 'public' : c.sms === 'twilio' ? 'twilio' : 'none'; S.demoContact = Boolean(c.demoContact); renderProfileMeta(); }).catch(() => {});
  setDemo(S.demo, { persist: false }); // ?demo=1 is for this visit only; only the log toggle remembers
  const sup = V.support();
  if (!sup.recognition) enterTyped('unsupported'); // no speech recognition (iOS in-app browsers, Firefox): tap / type
  // Safari / Firefox / other engines: a soft note with a copy-link button (the app is built on Chrome's speech service)
  const chromium = Boolean(window.chrome) || /CriOS|Chrome\/|Edg\//.test(navigator.userAgent);
  if (!chromium) {
    $('browserNote').hidden = false;
    $('copyLinkBtn').onclick = async () => {
      try { await navigator.clipboard.writeText(location.href); $('copyLinkBtn').textContent = U().linkCopied; } catch { $('copyLinkBtn').textContent = location.href; }
    };
  }
  if (!sup.secure) return showFatal('insecure');
  if (!navigator.onLine) {
    banner('net', 'bad', UB().offline, U().offlineBanner);
    $('startNote').textContent = 'Setup needs internet: Chrome speech recognition is an online service.';
    if ($('howItWorks')) $('howItWorks').open = true; // a warning must be seen, not folded away
  }
  bootStartScreen();
  // read the saved trip at tap time (S.resume is refreshed by bootStartScreen, also after End trip)
  // iOS: unlock speech and sound first, inside the tap itself, before any await
  for (const id of ['startBtn', 'demoDriverBtn']) $(id).addEventListener('click', unlockAudio);
  $('startBtn').onclick = () => begin(S.resume);
  $('demoDriverBtn').hidden = false; // the 2-minute demo is always one tap away
  // a tap on a language counts as his answer to the language question (it is not asked again)
  for (const b of document.querySelectorAll('#langPick [data-lang]')) b.onclick = () => { setLang(b.dataset.lang); store.set('jr.langChosen', true); };
  $('langSelect').onchange = (e) => { setLang(e.target.value); store.set('jr.langChosen', true); };
  // #langPill (design lane markup): the tap fallback for "bhasha badlo", same setter
  // voice first: a tap makes Tara ask "which language?" and listen (same askLanguage as first open);
  // with no speech recognition the tap cycles the language as before. The full list is in the ☰ sheet.
  let langAsking = false;
  document.getElementById('langPill')?.addEventListener('click', async () => {
    const ls = Object.keys(S.data.langs);
    if (S.trip || S.phase === 'setup') { setLang(ls[(ls.indexOf(S.lang) + 1) % ls.length]); store.set('jr.langChosen', true); return; }
    // a tap opens the visible language list (the ☰ sheet); "bhasha badlo" by voice still asks
    const sheetBtn = $('settingsBtn');
    if (sheetBtn) { sheetBtn.click(); setTimeout(() => document.querySelector('#settingsSheet [data-lang], #settingsSheet .lang-pick button')?.focus?.(), 60); return; }
    if (!V.support().recognition) { setLang(ls[(ls.indexOf(S.lang) + 1) % ls.length]); store.set('jr.langChosen', true); return; }
    if (langAsking) return;
    langAsking = true; document.body.classList.add('lang-asking');
    try { await askLanguage(); } catch { /* no mic: the sheet still has every language */ } finally { langAsking = false; document.body.classList.remove('lang-asking'); }
  });
  window.jrVoice = { setVoice, setLang, setTheme: chooseTheme }; // hooks for the login / pre-render lanes
  // the demo link turns demo timers on for this session only
  $('demoDriverBtn').onclick = () => {
    if (otherTab()) { showFatal('other-tab'); return; } // never wipe a trip running in another tab
    store.del('jr.trip'); setDemo(true, { persist: false }); begin(null, { demoDriver: true });
  };
  $('newTripBtn').onclick = () => { if (otherTab()) { showFatal('other-tab'); return; } store.del('jr.trip'); bootStartScreen(); };
  // a refresh during an alarm resumes the alarm (and its SMS timer) without waiting for a tap
  if (S.resume?.trip?.alarm) {
    begin(S.resume);
    if (!otherTab()) banner('sound', 'warn', UB().sound, U().tapSound); // never over the "another tab" screen
    addEventListener('pointerdown', () => { V.audioContext(); banner('sound'); }, { once: true });
  }
  $('retryBtn').onclick = () => location.reload();
  $('logBtn').onclick = () => toggleLog();
  $('closeLogBtn').onclick = () => toggleLog(false);
  $('exportBtn').onclick = exportJson;
  $('endTripBtn').onclick = tapEndTrip;
  $('endTripLive').onclick = tapEndTrip; // the same tap-twice confirm, on the live screen
  $('alarmOkBtn').onclick = tapOk;
  $('helpBtn').onclick = tapHelp;
  placeWhy(); whyWide.addEventListener?.('change', placeWhy);
  $('why').querySelector('summary').addEventListener('click', () => { S.whyTouched = true; });
  $('typedForm').onsubmit = (e) => { e.preventDefault(); const i = $('typedInput'); if (TI.submit(i.value, 'typed')) i.value = ''; };
  $('typedInput').oninput = () => TI.keystroke();
  $('demoToggle').onchange = (e) => setDemo(e.target.checked);
  $('themeBtn').onclick = () => {
    const next = THEMES[(THEMES.indexOf(document.documentElement.dataset.theme) + 1) % THEMES.length];
    store.set('jr.theme', next);
    setTheme(next);
  };
  $('sceneryBtn').onclick = () => setScenery(SCENERY[(SCENERY.indexOf(S.scenery) + 1) % SCENERY.length]);
  $('alarmStopBtn').onclick = showNearest;
  $('orbBtn').onclick = tapOrb;
  $('checkRow').onclick = () => toggleSheet();
  $('sheetClose').onclick = () => toggleSheet(false);
  $('scrim').onclick = () => toggleSheet(false);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('log').hidden) toggleLog(false);
    else if ($('checkPanel').classList.contains('open')) toggleSheet(false);
  });
  const rm = reduceMQ.matches;
  scene = createScene($('road'), { reducedMotion: rm });
  orb = createOrb($('orbCanvas'), { level: V.micRms, reducedMotion: rm, onEdge: (a) => document.documentElement.style.setProperty('--edge-a', a.toFixed(3)) });
  dial = createDial($('dialCanvas'), { reducedMotion: rm });
  startDial = createDial($('startDial'), { reducedMotion: rm });
  // hero: no zone words, just the cluster wake-up sweep, then it settles on a sample reading
  startDial.setLabels(['', '', '']);
  startDial.set(100, levelColor('steady'));
  setTimeout(() => startDial.set(86, levelColor('steady')), rm ? 0 : 750);
  setTimeout(() => { $('startReadout').hidden = false; }, rm ? 0 : 1500); // the sample number shows once the sweep settles
  dial.setLabels(['', '', '']);
  V.onBoundary(() => orb.kick());
  reduceMQ.addEventListener?.('change', (e) => { scene.setReducedMotion(e.matches); orb.setReducedMotion(e.matches); dial.setReducedMotion(e.matches); });
  setTheme(theme);
  placeTrend();
  setScenery(store.get('jr.scenery') || 'on');
  window.__jr = { scene: scene.stats };
  setDial(null, '---');
  setVoiceState('idle');
  setLevel('setup');
  setInterval(renderTick, 250);
  renderLog();
  mountDepth();
}

// ---------------------------------------------------------------- finale depth: Try-it panel, live answer gauge
let answerBar = null, tryIt = null, ears = null;
function simKind() {
  if (!simAllowed(S)) return null;
  const { kind, state } = takeNext(S.sim);
  S.sim = state;
  if (kind) event('simulated', { kind: SIM_LOG[kind] });
  return kind;
}
// "Silence": the mic keeps running but nothing he says is used until the deadline
async function simSilence(deadline) {
  setVoiceState('listening');
  while (performance.now() < deadline - 50) { if (S.stopped) throw STOP; await sleep(Math.min(200, deadline - performance.now())); }
  setVoiceState('thinking');
  return { status: 'silence', transcript: '' };
}
function tapSim(kind) {
  if (!(S.trip?.calibDone >= 2)) return; // during the start-of-trip answers nothing can be simulated yet
  S.sim = armSim(S.sim, kind);
  const tr = S.trip;
  // ask the next check-in now, so the viewer sees the effect straight away
  if (tr && !tr.alarm && !tr.pausedUntil && !S.inCheckin && tr.calibDone >= 2 && (kind === 'slow' ? S.sim.slow : S.sim.next)) { tr.forceAt = Date.now(); stopHearing(); }
  renderDepth();
}
function renderDepth() {
  tryIt?.render(S.sim, Boolean(S.trip && S.phase === 'trip' && simAllowed(S)), (S.trip?.calibDone ?? 0) >= 2);
  if (S.tested) {
    const t = fill(U().testedLine, { n: S.tested.total.toLocaleString('en-IN'), langs: S.tested.languages, fs: S.tested.falseSms, date: S.tested.dateLabel });
    for (const a of document.querySelectorAll('.tested-link')) if (a.textContent !== t) { a.textContent = t; a.lang = S.lang; }
  }
  if (S.dz && !S.banners.has('net')) dzBanner();
}

// Dead zone: S.dz = { why: 'offline' | 'speech' | 'simulated', since }. Check-ins, the re-ask -> alarm
// ladder and alarm cancel keep running on mic loudness; the SMS queues until the network is back.
function dzBanner() { banner('net', 'bad', UB().offline, U().deadZoneBanner + (S.dz?.why === 'simulated' ? ' (simulated)' : '')); }
function enterDeadZone(why) {
  if (S.dz?.why === why) { S.dz.since = Date.now(); return; }
  if (S.dz?.why === 'simulated' && why !== 'offline') return;
  S.dz = { why, since: Date.now(), said: Boolean(S.dz?.said) };
  if (S.trip) event('dead-zone', { why: why === 'speech' ? 'speech service unreachable' : why === 'simulated' ? SIM_LOG.network : 'offline' });
  dzBanner();
}
function leaveDeadZone() {
  if (!S.dz) return;
  S.dz = null;
  banner('net');
  if (!S.typed) { TI.cancel(); $('typedBox').hidden = true; } // the extra tap chips go with the dead zone
  if (S.trip) event('dead-zone-end');
  retryPendingSms(); // a queued SMS goes now (same alert id)
}
// Dead-zone listen: the mic level decides; the tap chips stay up, and whichever answers first wins.
async function hearDeadZone({ quiet = false, ...opts }) {
  const voice = V.listenVoiceOnly({ silenceMs: T().silenceMs, ...opts });
  if (quiet) return voice;
  renderTypedBox(S.trip?.alarm ? 'alarm' : opts.ctx || 'answer');
  const tap = TI.listen({ maxWaitMs: opts.maxWaitMs ?? 8000 }).then((x) => (x.status === 'speech' ? x : voice));
  const r = await Promise.race([voice, tap]);
  if (r.source === 'typed') { await V.stopListening(); S.lastSource = 'typed'; setHeard(r.transcript); }
  else TI.cancel();
  return r;
}
function deadZoneOn() {
  if (S.trip && !navigator.onLine && !S.dz) enterDeadZone('offline');
  return Boolean(S.dz);
}
// A voice-only answer: scored on latency and loudness only (lib/offline.js), then the same level rules.
async function finishOffline({ reply, t0, qStart, question, askedAt, calibrating, levelBefore, reasked }) {
  const tr = S.trip;
  const frames = V.framesBetween(qStart - 3500, reply.lastAt + 300);
  const m = { ...offlineMeasures(frames, { questionEnd: t0, speechAt: reply.speechAt, lastAt: reply.lastAt, threshold: reply.threshold ?? 0.02 }), reasked };
  if (S.sim.slow && !calibrating && simAllowed(S)) { Object.assign(m, simulateSlow(m)); event('simulated', { kind: SIM_LOG.slow }); }
  const res = scoreOffline(m, calibrating ? null : tr.baseline);
  if (calibrating) { tr.samples.push(m); tr.calibDone++; if (tr.calibDone === 2) tr.baseline = tripBaseline(tr); }
  const lv = applyBand({ level: tr.level, midStreak: tr.midStreak }, res.band, { calibrating });
  tr.redTwice = lv.level === 'red' && levelBefore === 'amber' && res.band === 'mid';
  tr.level = lv.level; tr.midStreak = lv.midStreak;
  const entry = {
    n: tr.log.length + 1, kind: calibrating ? 'calibration' : 'check-in', at: new Date(askedAt).toISOString(),
    question, reasked, transcript: `(${U().deadZoneHeard})`, ...m, baseline: tr.baseline,
    score: res.score, parts: res.parts, band: res.band, latencyRatio: res.latencyRatio, paceRatio: null, loudnessRatio: res.loudnessRatio,
    reason: reasonLine(res, m, calibrating), breakdown: offlineBreakdown(res, m) + (m.simulated ? ` · ${SIM_LOG.slow}` : ''),
    levelBefore, levelAfter: tr.level, missed: false,
  };
  tr.log.push(entry);
  setHeard(U().deadZoneHeard);
  refreshLevel();
  showScore(entry);
  answerBar?.result(entry, tr.baseline);
  ears?.result(entry, tr.baseline);
  persist(); renderLog();
  if (!calibrating && tr.level === 'red' && res.band !== 'steady') await raiseAlarm('red-level');
  else if (lv.improved) await say(L().improved);
  else if (calibrating && tr.calibDone === 2) await say(L().calibDone);
  else await say(pick(L().ack));
  tr.lastEnd = Date.now();
  persist();
}
// "Tara's ears" (public/ears.js): what the mic hears, for judges. Display only. It mounts inside the
// check-in panel (#checkPanel: the right column at >= 1100 px, the Details sheet on a phone), never on
// the driver's main screen. ?ears=1 opens it straight away for the demo.
const earsWide = matchMedia('(min-width: 1100px)');
function mountEarsPanel() {
  if (ears) return;
  const panel = $('checkPanel');
  ears = mountEars(panel, {
    frames: V.frameRing, noiseState: V.noiseState, speaking: V.isSpeaking, liveOnset: () => answerBar?.liveOnset?.() ?? null,
    strings: () => U()?.ears, english: () => S.data?.ui?.en?.ears,
    wide: Object.assign(() => earsWide.matches, { mq: earsWide }), reduced: reduceMQ,
  });
  if (!ears) return;
  $('scoreCard').after(ears.el); // top of the panel: next to the answer numbers and the Why trace
  if (earsParam(location.search)) {
    if (!earsWide.matches) toggleSheet(true);
    requestAnimationFrame(() => ears.el.scrollIntoView({ block: 'start' }));
  }
}
function mountDepth() {
  answerBar = createAnswerBar($('heard'), { framesBetween: V.framesBetween, strings: U });
  tryIt = createTryIt(document.querySelector('.col-main'), { strings: U, onTap: tapSim });
  // "Checked against N spoken answers": computed by scripts/build-tested.mjs, linked to /eval.html
  fetch('tested.json').then((r) => r.json()).then((t) => {
    S.tested = t;
    for (const host of [$('startNote'), $('liveCard')]) {
      const a = document.createElement('a'); a.className = 'tested-link'; a.href = 'eval.html'; a.lang = S.lang;
      host.after(a);
    }
    renderDepth();
  }).catch(() => {});
  setInterval(renderDepth, 500);
}

boot();
