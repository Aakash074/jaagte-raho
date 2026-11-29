// Jaagte Raho: orchestration. One sequential "conductor" loop owns the mic and the speaker,
// so speaking, listening and the alarm never race each other.
// Every reply is live voice. Demo mode only shortens the timers.

import * as V from './voice.js';
import { scoreReply, computeBaseline, isUnclear, reasons, breakdownText, wordCount, wordsPerSecond, MAX } from './lib/scoring.js';
import { initialState, applyBand, applyMiss } from './lib/levels.js';
import { timings, nextCheckinAt, intervalFor, kmTravelled } from './lib/schedule.js';
import { matchIntent, hasNegation, parseYesNo, parseLanguage, parsePhone, spellDigits, parseName, parseRoute, matchRoute, nextStop, fill } from './lib/intent.js';
import { noiseFloor, voiceThreshold, voiceOnset, answerLatency, pauseStats, peaksPerSecond, meanVoicedRms, answerShape } from './lib/signals.js';
import { smsView, contactLinks, maskPhone } from './lib/sms.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];
const STOP = Symbol('stop');

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: run without persistence */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

const params = new URLSearchParams(location.search);
const S = {
  data: null, stops: null,
  demo: params.get('demo') === '1' || (params.get('demo') !== '0' && store.get('jr.demo') === true),
  lang: 'hi', profile: null, trip: null,
  phase: 'boot', running: false, stopped: false,
  sms: 'key not set', esc: null, wakeLock: null, banners: new Map(),
};
const T = () => timings(S.demo);
const L = () => S.data.lines[S.lang];
const U = () => S.data.ui[S.lang];
const code = () => S.data.langs[S.lang].code;
const hon = () => S.data.langs[S.lang].honorific;
const name = () => S.profile?.name || '';

// ---------------------------------------------------------------- UI primitives
function showScreen(id) {
  for (const s of ['screenStart', 'screenError', 'screenLive']) $(s).hidden = s !== id;
}
function setCaption(text) { $('caption').textContent = text; }
function setHeard(text) { $('heard').textContent = text || ''; }
function setVoiceState(state) {
  $('gauge').dataset.state = state;
  $('stateWord').textContent = state === 'listening' ? U().listening : state === 'speaking' ? U().speaking : state === 'thinking' ? U().thinking : '';
}
function setLevel(level) {
  $('gauge').dataset.level = level;
  $('levelWord').textContent = U()[level];
  document.querySelector('meta[name="theme-color"]').content = level === 'red' ? '#3a0905' : '#0e1012';
}
function showConfirm(text) { $('confirmValue').textContent = text; $('confirmValue').hidden = !text; }

function banner(key, tone, label, text) {
  if (!label) S.banners.delete(key); else S.banners.set(key, { tone, label, text });
  const box = $('banners');
  box.replaceChildren(...[...S.banners.values()].map((b) => {
    const el = document.createElement('div');
    el.className = `banner ${b.tone}`;
    const l = document.createElement('b'); l.textContent = b.label;
    const t = document.createElement('span'); t.textContent = b.text; t.lang = 'en';
    el.append(l, t);
    return el;
  }));
}

const ERRORS = {
  unsupported: ['Chrome में खोलो', 'This browser has no speech recognition. Open this page in Google Chrome (desktop or Android).'],
  insecure: ['https लिंक चाहिए', 'The microphone needs https:// or http://localhost. Open the app from localhost:3000.'],
  'mic-denied': ['माइक की इजाज़त नहीं मिली', 'Click the lock icon in the address bar, set Microphone to Allow, then tap retry.'],
  'no-mic': ['माइक नहीं मिला', 'No microphone found. Connect one, then tap retry.'],
  consent: ['इजाज़त नहीं दी', 'Jaagte Raho needs your OK to measure voice timing. Tap retry to set up again.'],
  error: ['कुछ गड़बड़ हुई', 'Something went wrong. Tap retry; your trip is saved.'],
};
function showFatal(kind) {
  S.stopped = true;
  V.stopAlarm(); V.cancelSpeech(); V.stopListening();
  $('alarm').hidden = true;
  const [title, body] = ERRORS[kind] || ERRORS.error;
  $('errTitle').textContent = title;
  $('errBody').textContent = body;
  showScreen('screenError');
  if (kind === 'mic-denied' && S.profile) V.speak(L().micDenied, code()).catch(() => {});
}

class Fatal extends Error { constructor(kind) { super(kind); this.kind = kind; } }

// ---------------------------------------------------------------- voice wrappers
async function say(text, { loud = false } = {}) {
  if (S.stopped) throw STOP;
  setCaption(text);
  setVoiceState('speaking');
  const r = await V.speak(text, code(), { volume: loud ? 1 : 0.9, rate: loud ? 0.9 : 1 });
  if (!r.spoken) {
    banner('voice', 'warn', 'No voice', `No ${S.data.langs[S.lang].name} voice on this device. Lines are shown on screen.`);
    V.chime();
  }
  setVoiceState('idle');
  if (S.stopped) throw STOP;
  return r;
}

async function hear({ quiet = false, ...opts } = {}) {
  if (S.stopped) throw STOP;
  setVoiceState(quiet ? 'idle' : 'listening');
  if (!quiet) setHeard('');
  const r = await V.listen({ lang: code(), silenceMs: T().silenceMs, ...opts, onInterim: quiet ? null : setHeard });
  if (S.stopped) throw STOP;
  setVoiceState(quiet ? 'idle' : 'thinking');
  if (r.status === 'error') {
    if (r.error === 'mic-denied' || r.error === 'unsupported' || r.error === 'no-mic') throw new Fatal(r.error);
    if (r.error === 'network') {
      banner('net', 'bad', 'Offline', 'Speech service unreachable. Web Speech needs internet. Retrying…');
      await sleep(2500);
    } else await sleep(400);
  } else if (r.status === 'speech') banner('net');
  return r;
}

async function askYesNo() {
  for (let i = 0; i < 2; i++) {
    const r = await hear({ maxWaitMs: 7000 });
    if (r.status === 'speech') {
      const yn = parseYesNo(r.transcript, S.data.yes, S.data.no);
      if (yn) return yn;
    }
    await say(L().yesNoAgain);
  }
  return null;
}

// ---------------------------------------------------------------- setup by voice
async function step({ ask, parse, bad }) {
  for (;;) {
    await say(ask);
    const r = await hear({ maxWaitMs: 10000 });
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

async function stepLanguage() {
  for (;;) {
    S.lang = 'hi';
    setCaption(['hi', 'pa', 'ta'].map((l) => S.data.askLanguage[l]).join('\n'));
    let spoke = false;
    for (const l of ['hi', 'pa', 'ta']) {
      if (!V.hasVoice(S.data.langs[l].code)) continue;
      setVoiceState('speaking');
      await V.speak(S.data.askLanguage[l], S.data.langs[l].code);
      spoke = true;
    }
    if (!spoke) { V.chime(); await sleep(2500); }
    const r = await hear({ maxWaitMs: 10000 });
    const lang = r.status === 'speech' ? parseLanguage(r.transcript, S.data.languageNames) : null;
    if (!lang) { await say(L().notUnderstood); continue; }
    S.lang = lang;
    document.documentElement.lang = lang;
    showConfirm(S.data.langs[lang].name);
    await say(fill(L().confirm, { value: S.data.langs[lang].name }));
    const yn = await askYesNo();
    showConfirm('');
    if (yn === 'yes') return lang;
  }
}

async function stepConsent() {
  $('consentEn').textContent = S.data.consentEn;
  $('consentEn').hidden = false;
  // One "no" (or silence) gets the explanation once more; a second "no" ends setup.
  let nos = 0;
  for (let i = 0; i < 3 && nos < 2; i++) {
    await say(L().consent);
    const yn = await askYesNo();
    if (yn === 'yes') { $('consentEn').hidden = true; return new Date().toISOString(); }
    if (yn === 'no') nos++;
    if (nos < 2 && i < 2) await say(L().consentRetry);
  }
  await say(L().consentNo);
  throw new Fatal('consent');
}

async function runSetup() {
  S.phase = 'setup';
  const saved = store.get('jr.profile');
  if (saved?.name && saved?.contact && saved?.consentAt) {
    S.lang = saved.lang || 'hi';
    S.profile = saved;
    showConfirm(`${saved.name} · ${saved.routeLabel || ''}`);
    await say(fill(L().savedProfile, { name: saved.name }));
    const yn = await askYesNo();
    showConfirm('');
    if (yn === 'yes') return waitForStart();
    S.profile = null;
  }
  await stepLanguage();
  const consentAt = await stepConsent();
  const driverName = await step({
    ask: L().askName,
    parse: (t) => { const p = parseName(t); return { ok: p.ok, value: p.name, show: p.name, read: p.name }; },
  });
  S.profile = { name: driverName, lang: S.lang, consentAt };
  const contact = await step({
    ask: L().askContact,
    bad: L().badNumber,
    parse: (t) => { const p = parsePhone(t); return { ok: p.ok, value: p.digits, show: p.digits.replace(/(\d{5})(\d{5})/, '$1 $2'), read: spellDigits(p.digits) }; },
  });
  await say(L().contactTell);
  const route = await step({
    ask: L().askRoute,
    parse: (t) => {
      const p = parseRoute(t);
      const m = matchRoute(p, S.stops.routes);
      const label = m ? m.label[S.lang] : p.text;
      return { ok: p.ok, value: { id: m?.id || null, label, en: m ? m.label.en : p.text }, show: label, read: label.replace(/\s*\(.*\)/, '').replace('→', ',') };
    },
  });
  S.profile = { name: driverName, contact, lang: S.lang, routeId: route.id, routeLabel: route.label, routeEn: route.en, consentAt };
  store.set('jr.profile', S.profile);
  return waitForStart();
}

async function waitForStart() {
  S.phase = 'ready';
  renderProfileMeta();
  await say(fill(L().setupDone, { name: name() }));
  for (;;) {
    setCaption(U().waiting);
    const r = await hear({ maxWaitMs: 20000 });
    if (r.status === 'speech' && matchIntent(r.transcript, S.data.commands, ['start']).intent) return startTrip();
  }
}

// ---------------------------------------------------------------- trip
const route = () => S.stops?.routes.find((r) => r.id === S.profile?.routeId) || null;
const persist = () => { if (S.trip) store.set('jr.trip', { trip: S.trip, profile: S.profile }); };

function event(type, data = {}) {
  S.trip?.events.push({ at: new Date().toISOString(), type, ...data });
  persist();
  renderLog();
}

function dueAt() {
  const tr = S.trip;
  if (tr.forceAt) return tr.forceAt;
  return nextCheckinAt({ startedAt: tr.startedAt, calibDone: tr.calibDone, lastEnd: tr.lastEnd, level: tr.level }, T());
}
const breakDueAt = () => S.trip.lastBreakAt + T().breakEvery;

async function startTrip() {
  const now = Date.now();
  S.trip = {
    id: 't' + now.toString(36), startedAt: now, lastEnd: now, lastBreakAt: now, forceAt: 0,
    ...initialState(), calibDone: 0, samples: [], baseline: null, usedQ: [], log: [], events: [],
    pausedUntil: 0, alarm: null, alertSeq: 0,
  };
  event('trip-start', { demo: S.demo, route: S.profile.routeEn || null });
  setLevel('steady');
  $('tripClock').hidden = false;
  await say(fill(L().tripStart, { name: name() }));
  S.trip.lastEnd = Date.now();
  persist();
  return driveLoop();
}

async function resumeTrip(saved) {
  S.profile = saved.profile;
  S.trip = saved.trip;
  S.lang = S.profile.lang || 'hi';
  document.documentElement.lang = S.lang;
  setLevel(S.trip.level);
  $('tripClock').hidden = false;
  renderProfileMeta();
  event('trip-resumed');
  if (S.trip.alarm) { showAlarm(true); V.startAlarm({ rampSec: 4 }); }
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
      if (now < tr.pausedUntil) { await idle(Math.min(tr.pausedUntil - now, 8000)); continue; }
      tr.pausedUntil = 0; tr.lastBreakAt = now; tr.forceAt = now + 1500;
      event('break-end');
      await say(L().breakOver);
      continue;
    }
    if (tr.calibDone >= 2 && now >= breakDueAt()) {
      tr.lastBreakAt = now;
      const stop = nextStop(route(), kmTravelled(now - tr.startedAt, T()));
      event('break-reminder', { stop: stop ? `${stop.name.en} in ${stop.distanceKm} km (sample)` : null });
      await say(stop ? fill(L().breakReminderStop, { km: stop.distanceKm, stop: stop.name[S.lang] || stop.name.en }) : L().breakReminder);
      continue;
    }
    const due = dueAt();
    if (now >= due) { await runCheckin(); continue; }
    await idle(Math.min(due - now, tr.calibDone >= 2 ? breakDueAt() - now : Infinity, 8000));
  }
}

// Between questions the mic listens only for commands; other speech (radio, passenger) is ignored.
async function idle(ms) {
  if (ms < 700) return sleep(Math.max(ms, 50));
  setCaption(S.trip.pausedUntil ? U().paused : '');
  const r = await hear({ maxWaitMs: ms, quiet: true });
  if (r.status === 'speech') await handleCommand(r.transcript, ['break', 'help', 'ok']);
}

async function handleCommand(text, allowed, opts = {}) {
  const m = matchIntent(text, S.data.commands, allowed, opts);
  if (!m.intent) return false;
  const tr = S.trip;
  event('command', { intent: m.intent, heard: text });
  if (m.intent === 'break') {
    tr.pausedUntil = Date.now() + T().chaiBreak;
    tr.lastBreakAt = Date.now();
    await say(fill(L().chaiBreak, { min: 20 }));
  } else if (m.intent === 'help') {
    await say(fill(L().help, { name: name() }));
    const out = await escalate('help', `${tr.id}-h${++tr.alertSeq}`);
    await say(out.state === 'sent' ? L().alertSent : L().alertNotSent);
  } else if (m.intent === 'ok') {
    tr.forceAt = Date.now(); // "main theek hoon" outside an alarm = an extra check-in now
  }
  persist();
  return true;
}

const STORY = /किस्सा|ਕਿੱਸਾ|கதை|அனுபவம்/;

function pickQuestion(calibrating = false) {
  const qs = S.data.questions[S.lang];
  const tr = S.trip;
  if (tr.usedQ.length >= qs.length - 5) tr.usedQ = [];
  // story prompts invite long answers that would skew the baseline: not for calibration
  const free = qs.map((_, i) => i).filter((i) => !tr.usedQ.includes(i) && !(calibrating && STORY.test(qs[i])));
  const i = pick(free);
  tr.usedQ.push(i);
  return qs[i];
}

async function runCheckin() {
  const tr = S.trip;
  const t = T();
  const calibrating = tr.calibDone < 2;
  tr.forceAt = 0;
  const levelBefore = tr.level;
  const km = kmTravelled(Date.now() - tr.startedAt, t);
  const stop = nextStop(route(), km);
  const stopName = stop && (stop.name[S.lang] || stop.name.en);
  let question = pickQuestion(calibrating);
  const pre = [];
  if (!calibrating && tr.level === 'red') {
    pre.push(fill(L().redWarning, { name: name() }));
    if (stop) pre.push(fill(L().redDhaba, { km: stop.distanceKm, stop: stopName }));
  } else if (!calibrating && tr.level === 'amber') {
    pre.push(L().amberIntro);
    if (stop) question = fill(L().amberDhaba, { km: stop.distanceKm, stop: stopName });
    else pre.push(L().amberNoStop);
  }
  const loud = tr.level === 'red';
  const qStart = performance.now();
  for (const line of pre) await say(line, { loud });
  const { endAt: t0 } = await say(question, { loud });
  const askedAt = Date.now();

  // No-answer ladder: 8 s repeat louder in simpler words -> 16 s alarm -> 46 s SMS.
  const r1 = await hear({ maxWaitMs: t.repeatAt });
  if (r1.status === 'speech' && matchIntent(r1.transcript, S.data.commands, ['help', 'break'], { inAnswer: true }).intent) {
    await handleCommand(r1.transcript, ['help', 'break'], { inAnswer: true });
    tr.lastEnd = Date.now(); persist();
    return;
  }
  if (r1.status === 'error' && r1.error === 'network') {
    event('speech-service-offline');
    tr.forceAt = Date.now() + (t.demo ? 5000 : 60000);
    return;
  }
  let reply = isUnclear(r1) ? null : r1;
  let r2 = null;
  const reasked = !reply;
  if (!reply) {
    const simple = (r1.status === 'speech' ? L().sayAgain + ' ' : `${name()} ${hon()}! `) + pick(L().reask);
    await say(simple, { loud: true });
    const left = t.alarmAt - (performance.now() - t0);
    r2 = await hear({ maxWaitMs: Math.max(left, 2500) });
    if (r2.status === 'speech' && !isUnclear(r2)) reply = r2;
    else if (r1.status === 'speech' && wordCount(r1.transcript)) reply = r1;
    else if (r2.status === 'speech' && wordCount(r2.transcript)) reply = r2;
  }
  if (!reply) return onMiss({ question, askedAt, calibrating, levelBefore });

  // Timing signals from the mic RMS frames.
  const firstHeard = r1.status === 'speech' && wordCount(r1.transcript) ? r1 : reply;
  const frames = V.framesBetween(qStart - 3500, reply.lastAt + 300);
  const ambient = frames.filter((f) => f.t < qStart);
  const floor = noiseFloor(ambient.length >= 10 ? ambient : frames.filter((f) => f.t >= t0));
  const thr = voiceThreshold(floor);
  const onsetFrom = firstHeard === r1 ? t0 : r2.startedAt;
  const energyOnset = V.meterRunning() ? voiceOnset(frames, thr, { from: onsetFrom }) : null;
  const latencyMs = answerLatency({ questionEnd: t0, energyOnset, sttFirstWord: firstHeard.speechAt });
  const speechStart = t0 + latencyMs;
  const durationMs = Math.max(0, reply.lastAt - (reply.speechAt ?? speechStart));
  const words = wordCount(reply.transcript);
  const ps = pauseStats(frames, thr, speechStart, reply.lastAt);
  const shape = answerShape(reply.transcript, question);
  const m = {
    latencyMs, words, durationMs, wps: wordsPerSecond(words, durationMs),
    peaksPerSec: V.meterRunning() ? peaksPerSecond(frames, thr, speechStart, reply.lastAt) : null,
    pauseRatio: V.meterRunning() ? ps.ratio : null, longestPauseMs: ps.longestMs,
    loudness: V.meterRunning() ? meanVoicedRms(frames, thr, speechStart, reply.lastAt) : null,
    confidence: reply.confidence, short: shape.short, onTopic: shape.onTopic, reasked,
    noiseFloor: Math.round(floor * 10000) / 10000,
  };
  const res = scoreReply(m, calibrating ? null : tr.baseline);
  if (calibrating) {
    tr.samples.push(m);
    tr.calibDone++;
    if (tr.calibDone === 2) tr.baseline = computeBaseline(tr.samples);
  }
  const lv = applyBand({ level: tr.level, midStreak: tr.midStreak }, res.band, { calibrating });
  tr.level = lv.level; tr.midStreak = lv.midStreak;
  const reasonText = reasonLine(res, m, calibrating);
  const entry = {
    n: tr.log.length + 1, kind: calibrating ? 'calibration' : 'check-in', at: new Date(askedAt).toISOString(),
    question, reasked, transcript: reply.transcript, ...m, baseline: tr.baseline,
    score: res.score, parts: res.parts, band: res.band, latencyRatio: res.latencyRatio, paceRatio: res.paceRatio,
    loudnessRatio: res.loudnessRatio, reason: reasonText, breakdown: breakdownText(res, m),
    levelBefore, levelAfter: tr.level, missed: false,
  };
  tr.log.push(entry);
  setLevel(tr.level);
  showScore(entry);
  persist(); renderLog();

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
  const entry = {
    n: tr.log.length + 1, kind: calibrating ? 'calibration' : 'check-in', at: new Date(askedAt).toISOString(),
    question, reasked: true, transcript: '', latencyMs: null, words: 0, wps: 0, score: 0,
    parts: { latency: 0, pace: 0, pauses: 0, loudness: 0, answered: 0 }, band: 'bad',
    reason: `${L().reasons.missed} — ${L().breakSuffix}`, breakdown: 'no answer within 16 s · answered: no',
    levelBefore, levelAfter: 'red', missed: true,
  };
  tr.log.push(entry);
  setLevel('red');
  showScore(entry);
  tr.lastEnd = Date.now();
  await raiseAlarm('no-answer');
}

// ---------------------------------------------------------------- alarm + escalation
async function raiseAlarm(reason) {
  const tr = S.trip;
  const t = T();
  tr.alarm = {
    since: Date.now(), reason, alertId: `${tr.id}-a${++tr.alertSeq}`,
    escalateAt: Date.now() + (t.escalateAt - t.alarmAt), escalated: false, nagAt: Date.now() + 12000,
  };
  event('alarm', { reason });
  showAlarm(true);
  // Spoken for every alarm: "अब रुकना है। अगले ढाबे या पेट्रोल पंप पे गाड़ी लगाओ, बीस मिनट सो लो।"
  const stop = nextStop(route(), kmTravelled(Date.now() - tr.startedAt, t));
  await say(fill(L().redWarning, { name: name() }) + (stop ? ' ' + fill(L().redDhaba, { km: stop.distanceKm, stop: stop.name[S.lang] || stop.name.en }) : ''), { loud: true });
  V.startAlarm({ rampSec: 10 });
  persist();
}

async function alarmTick() {
  const tr = S.trip;
  const a = tr.alarm;
  if (!a.escalated && Date.now() >= a.escalateAt) {
    a.escalated = true;
    persist();
    escalate(a.reason, a.alertId); // UI only; the alarm keeps going
  }
  if (Date.now() >= a.nagAt) {
    V.stopAlarm();
    await say(`${name()} ${hon()}! ${U().sayOk}`, { loud: true });
    V.startAlarm({ rampSec: 2 });
    a.nagAt = Date.now() + 12000;
  }
  const r = await hear({ maxWaitMs: 2500, silenceMs: 1200 });
  if (!tr.alarm || r.status !== 'speech') return;
  // Cancel on "मैं ठीक हूँ" / "ठीक है" / "जाग रहा हूँ", or on any real reply of 3+ words,
  // but never on a negated one ("ठीक नहीं हूँ").
  const m = matchIntent(r.transcript, S.data.commands, ['ok', 'okAlarm', 'help']);
  if (m.intent === 'help' && !a.escalated) { a.escalated = true; escalate('help', a.alertId); return; }
  if (m.intent === 'ok' || m.intent === 'okAlarm' || (wordCount(r.transcript) >= 3 && !hasNegation(r.transcript))) await cancelAlarm(r.transcript);
}

async function cancelAlarm(heard) {
  const tr = S.trip;
  const a = tr.alarm;
  V.stopAlarm();
  tr.alarm = null;
  showAlarm(false);
  event('alarm-cancelled', { afterMs: Date.now() - a.since, heard });
  await say(L().alarmCancelled);
  tr.forceAt = Date.now() + 1000; // a fresh measured check-in right away
  persist();
}

async function escalate(reason, alertId) {
  const tr = S.trip;
  S.esc = { state: 'sending' };
  renderEsc();
  const body = {
    alertId, tripId: tr.id, name: name(), contact: S.profile.contact, reason,
    route: S.profile.routeEn || '', km: Math.round(kmTravelled(Date.now() - tr.startedAt, T())), time: Date.now(),
  };
  let out;
  try {
    const res = await fetch('/api/alert', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    out = await res.json();
  } catch {
    out = { state: 'failed', reason: 'Could not reach the app server' };
  }
  S.esc = { ...out, at: Date.now() };
  event('sms', { reason, state: out.state, detail: out.reason || null, sidLast4: out.sidLast4 || null, duplicate: Boolean(out.duplicate) });
  renderEsc();
  return out;
}

function renderEsc() {
  const v = smsView(S.esc, S.profile?.contact);
  const box = $('alarmContact');
  if (!v) { box.hidden = true; banner('sms'); return; }
  box.hidden = false;
  $('alarmSmsStatus').textContent = `${v.title}${/[.…:]$/.test(v.title) ? '' : '.'} ${v.detail}`;
  const links = contactLinks(S.profile?.contact, S.esc?.text);
  for (const [id, href, label] of [['telLink', links?.tel, 'Call'], ['smsLink', links?.sms, 'SMS']]) {
    const a = $(id);
    a.hidden = !(v.links && href);
    if (href) { a.href = href; a.textContent = `${label} ${maskPhone(S.profile.contact)}`; }
  }
  banner('sms', v.tone === 'ok' ? 'info' : v.tone, 'SMS', v.tone === 'bad' ? `${v.title}: ${v.detail}` : v.title);
}

function showAlarm(on) {
  $('alarm').hidden = !on;
  if (on) {
    $('alarmTitle').textContent = U().stop;
    $('alarmSay').textContent = U().sayOk;
  }
}

// ---------------------------------------------------------------- score reveal + log
function showScore(e) {
  const card = $('scoreCard');
  card.hidden = false;
  card.classList.remove('reveal'); void card.offsetWidth; card.classList.add('reveal');
  $('scoreReason').textContent = e.reason;
  $('scoreText').textContent = `${e.kind === 'calibration' ? 'calibration · ' : ''}${e.breakdown}`;
  const bars = {
    barLatency: e.parts.latency / MAX.latency, barPace: e.parts.pace / MAX.pace, barPauses: e.parts.pauses / MAX.pauses,
    barLoudness: e.parts.loudness / MAX.loudness, barAnswered: e.parts.answered / MAX.answered,
  };
  for (const id of Object.keys(bars)) $(id).style.transform = 'scaleX(0)';
  requestAnimationFrame(() => requestAnimationFrame(() => {
    for (const [id, v] of Object.entries(bars)) $(id).style.transform = `scaleX(${v})`;
  }));
  const target = e.score;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) { $('scoreNum').textContent = target; return; }
  const t0 = performance.now();
  const tick = (now) => {
    const k = Math.min(1, (now - t0) / 700);
    $('scoreNum').textContent = Math.round(target * (1 - Math.pow(1 - k, 3)));
    if (k < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

function renderProfileMeta() {
  const p = S.profile;
  const b = S.trip?.baseline;
  $('logMeta').textContent = [
    p ? `${p.name} · ${p.routeEn || p.routeLabel || 'route not set'} · contact ${maskPhone(p.contact)}` : 'Not set up yet',
    b ? `baseline: latency ${(b.latencyMs / 1000).toFixed(1)} s, ${b.wps} words/s` : 'baseline: after 2 calibration answers',
    `SMS: ${S.sms}`,
    S.demo ? 'demo timers (1 min = 1 s)' : 'real timers',
  ].join('  ·  ');
}

function renderLog() {
  renderProfileMeta();
  const tr = S.trip || store.get('jr.lastTrip')?.trip;
  const body = $('logBody');
  if (!tr || !tr.log.length) {
    body.innerHTML = '<tr class="empty"><td colspan="8">No check-ins yet. They appear here as he answers.</td></tr>';
  } else {
    body.replaceChildren(...[...tr.log].reverse().map((e) => {
      const row = document.createElement('tr');
      const cells = [
        `${e.n}${e.kind === 'calibration' ? ' (cal)' : ''}`, fmtTime(e.at), e.question,
        e.missed ? '(no answer)' : e.transcript,
        e.latencyMs == null ? '-' : `${e.latencyMs} ms`, e.wps ? String(e.wps) : '-', `${e.score}`, '',
      ];
      cells.forEach((c, i) => {
        const td = document.createElement('td');
        td.textContent = c;
        if ([0, 1, 4, 5, 6].includes(i)) td.className = 'num';
        if (i === 7) { const s = document.createElement('span'); s.className = `lv ${e.levelAfter}`; s.textContent = e.levelAfter === 'steady' ? 'no change' : e.levelAfter; td.append(s); }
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
    const { at, type, ...rest } = ev;
    li.append(time, `${type}${Object.keys(rest).length ? ' · ' + Object.entries(rest).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}: ${v}`).join(', ') : ''}`);
    return li;
  }));
}

function exportJson() {
  const tr = S.trip || store.get('jr.lastTrip')?.trip;
  const p = S.profile || store.get('jr.lastTrip')?.profile;
  const out = {
    app: 'Jaagte Raho', exportedAt: new Date().toISOString(),
    measures: 'how quickly and fluently he answers vs his own start-of-trip baseline',
    demo: S.demo, timings: T(),
    driver: p ? { name: p.name, lang: p.lang, route: p.routeEn || p.routeLabel, contact: maskPhone(p.contact), consentAt: p.consentAt } : null,
    trip: tr ? { id: tr.id, startedAt: new Date(tr.startedAt).toISOString(), level: tr.level, baseline: tr.baseline } : null,
    checkins: tr?.log || [], events: tr?.events || [],
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = `jaagte-raho-trip-${tr?.id || 'empty'}.json`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function endTrip() {
  if (!S.trip) return;
  event('trip-end');
  S.stopped = true;
  V.stopAlarm(); V.cancelSpeech(); V.stopListening();
  store.set('jr.lastTrip', { trip: S.trip, profile: S.profile });
  store.del('jr.trip');
  S.trip = null; S.esc = null;
  $('alarm').hidden = true; $('tripClock').hidden = true; $('nextRow').hidden = true; $('endTripBtn').hidden = true;
  banner('sms');
  toggleLog(false);
  bootStartScreen();
}

// ---------------------------------------------------------------- render loop
const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function renderTick() {
  const tr = S.trip;
  if (!tr) return;
  const now = Date.now();
  const el = now - tr.startedAt;
  const h = Math.floor(el / 3600000);
  $('tripClock').textContent = `${h}:${String(Math.floor(el / 60000) % 60).padStart(2, '0')}:${String(Math.floor(el / 1000) % 60).padStart(2, '0')}`;
  let label = U().next, remaining = 0, span = 1;
  if (tr.pausedUntil) { label = U().paused; remaining = tr.pausedUntil - now; span = T().chaiBreak; }
  else if (S.phase === 'trip') {
    remaining = dueAt() - now;
    span = tr.calibDone < 2 ? T().calibAt[0] : intervalFor(tr.level, new Date(), T());
    if (tr.calibDone < 2) label = U().calib;
  }
  $('nextLabel').textContent = label;
  $('nextCountdown').textContent = remaining > 0 ? mmss(remaining) : '—';
  const k = Math.max(0, Math.min(1, 1 - remaining / span));
  $('laneFill').style.transform = `scaleX(${k})`;
  $('tickProgress').style.strokeDashoffset = String(578 * (1 - k));
  if (tr.alarm) {
    const a = tr.alarm;
    const age = (now - a.since) / 1000;
    $('alarm').style.setProperty('--alarm-speed', `${Math.max(0.45, 1.3 - age / 30)}s`);
    $('alarm').style.setProperty('--alarm-peak', String(Math.min(0.95, 0.5 + age / 40)));
    $('alarmEscalate').textContent = a.escalated ? '' : `SMS to emergency contact in ${Math.ceil(Math.max(0, a.escalateAt - now) / 1000)} s unless he answers`;
  }
}

function micLoop() {
  const g = $('gauge');
  if (g.dataset.state === 'listening') $('micRing').style.transform = `scale(${0.88 + V.micLevel() * 0.3})`;
  requestAnimationFrame(micLoop);
}

// ---------------------------------------------------------------- environment states
async function requestWakeLock() {
  try { if ('wakeLock' in navigator && document.visibilityState === 'visible') S.wakeLock = await navigator.wakeLock.request('screen'); }
  catch { /* not granted: the banner below still asks to keep the tab open */ }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    document.title = '(!) Keep Jaagte Raho open';
    if (S.trip) event('tab-hidden');
  } else {
    document.title = 'Jaagte Raho';
    if (S.trip) {
      banner('hidden', 'warn', 'Tab hidden', 'Keep this tab open and in front. Timers slow down in the background (production = Android app).');
      requestWakeLock();
    }
  }
});
window.addEventListener('offline', () => banner('net', 'bad', 'Offline', 'No internet. Web Speech recognition needs the network; check-ins will wait.'));
window.addEventListener('online', () => banner('net'));

function toggleLog(force) {
  const open = force ?? $('log').hidden;
  $('log').hidden = !open;
  $('logBtn').setAttribute('aria-expanded', String(open));
  if (open) renderLog();
}

function setDemo(on) {
  S.demo = on;
  store.set('jr.demo', on);
  $('demoBadge').hidden = !on;
  $('demoToggle').checked = on;
  renderProfileMeta();
}

function bootStartScreen() {
  const saved = store.get('jr.trip');
  const resumable = saved?.trip && saved?.profile && Date.now() - saved.trip.startedAt < 24 * 3600 * 1000;
  S.lang = (resumable ? saved.profile.lang : store.get('jr.profile')?.lang) || 'hi';
  $('startBtn').textContent = resumable ? U().resume : U().start;
  $('newTripBtn').hidden = !resumable;
  $('startBtn').disabled = false;
  S.phase = 'start';
  showScreen('screenStart');
  return resumable ? saved : null;
}

async function begin(resume) {
  if (S.running) return; // rapid taps
  S.running = true;
  S.stopped = false;
  $('startBtn').disabled = true;
  try {
    V.audioContext();
    const hint = setTimeout(() => banner('mic', 'warn', 'Microphone', 'Allow the microphone in the browser prompt to continue.'), 1500);
    try { await V.openMic(); } finally { clearTimeout(hint); banner('mic'); }
    await V.voicesReady();
    if (!V.hasVoice(code())) banner('voice', 'warn', 'No voice', `No ${S.data.langs[S.lang].name} voice on this device. Lines are shown on screen.`);
    requestWakeLock();
    showScreen('screenLive');
    setLevel(resume?.trip.level || 'steady');
    if (resume) await resumeTrip(resume); else await runSetup();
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
  const theme = store.get('jr.theme');
  if (theme) document.documentElement.dataset.theme = theme;
  try {
    [S.data, S.stops] = await Promise.all([fetch('lines.json').then((r) => r.json()), fetch('stops.json').then((r) => r.json())]);
  } catch {
    $('errTitle').textContent = 'लोड नहीं हुआ';
    $('errBody').textContent = 'Could not load the app files. Check that the server is running, then retry.';
    showScreen('screenError');
    return;
  }
  fetch('/api/config').then((r) => r.json()).then((c) => { S.sms = c.sms === 'twilio' ? 'Twilio configured' : 'key not set'; renderProfileMeta(); }).catch(() => {});
  setDemo(S.demo);
  const sup = V.support();
  if (!sup.recognition) return showFatal('unsupported');
  if (!sup.secure) return showFatal('insecure');
  if (!navigator.onLine) banner('net', 'bad', 'Offline', 'No internet. Web Speech recognition needs the network.');
  let resume = bootStartScreen();
  $('startBtn').onclick = () => begin(resume);
  $('newTripBtn').onclick = () => { store.del('jr.trip'); resume = bootStartScreen(); };
  $('retryBtn').onclick = () => location.reload();
  $('logBtn').onclick = () => toggleLog();
  $('closeLogBtn').onclick = () => toggleLog(false);
  $('exportBtn').onclick = exportJson;
  $('endTripBtn').onclick = endTrip;
  $('demoToggle').onchange = (e) => setDemo(e.target.checked);
  $('themeBtn').onclick = () => {
    const next = document.documentElement.dataset.theme === 'day' ? 'night' : 'day';
    document.documentElement.dataset.theme = next;
    store.set('jr.theme', next);
  };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('log').hidden) toggleLog(false); });
  setInterval(renderTick, 250);
  requestAnimationFrame(micLoop);
  renderLog();
}

boot();
