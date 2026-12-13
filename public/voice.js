// Voice engine: Web Speech API (recognition + synthesis), mic level meter, alarm tone.
// Only one recognition session is alive at a time, and it is always stopped
// before the app speaks, so the app never hears itself.

import { cloud } from './cloud-voice.js'; // Sarvam voice, only when the server has a key
import { pickVoiceFrom, speechRate, speechPitch, LOUD_RATE, chunkText, guardTimes, planSpeech, langKey, FALLBACK } from './lib/speech.js';
import { energyStep } from './lib/offline.js';

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;

export function support() {
  return { recognition: Boolean(SR), synthesis: Boolean(synth), secure: window.isSecureContext };
}

// ---------- TTS ----------
let voices = [];
function loadVoices() { voices = synth ? synth.getVoices() : []; }
if (synth) { loadVoices(); synth.addEventListener?.('voiceschanged', loadVoices); }

export function voicesReady(timeoutMs = 1500) {
  return new Promise((resolve) => {
    if (!synth || voices.length) return resolve(voices);
    const t = setTimeout(() => resolve(voices), timeoutMs);
    synth.addEventListener?.('voiceschanged', () => { clearTimeout(t); loadVoices(); resolve(voices); }, { once: true });
  });
}

const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;
export const pickVoice = (langCode) => pickVoiceFrom(voices, langCode, { online: online() });
const voiceForKey = (k) => (synth ? pickVoice(lineData?.langs?.[k]?.code || `${k}-IN`) : null);

// lines.json, so a Punjabi or Tamil line can be found and spoken in Hindi / English when the
// phone has no voice for it (lib/speech.js planSpeech). Loaded once; the browser caches it.
let lineData = null;
export const setLineData = (d) => { if (d) lineData = d; };
if (typeof fetch === 'function' && typeof window !== 'undefined' && window.location) {
  fetch(new URL('./lines.json', import.meta.url)).then((r) => r.json()).then(setLineData).catch(() => {});
}

// true when the app can say something aloud in this language: its own voice, or the same line
// in the fallback language (FALLBACK in lib/speech.js)
export const hasVoice = (langCode) => Boolean(cloud?.canSpeak(langCode)) || Boolean(synth && (pickVoice(langCode)
  || (FALLBACK[langKey(langCode)] || []).some((k) => voiceForKey(k))));
export const voicesReadyNow = () => voices.length > 0;

let speaking = false;
let pendingRead = null;
const boundaryHandlers = [];
export const onBoundary = (fn) => boundaryHandlers.push(fn);
// true once /api/voice-config said Sarvam is on (false with ?voice=device or no key)
export const sarvamOn = async () => Boolean(cloud && (await cloud.config) && cloud.enabledNow());
export const isSpeaking = () => speaking || Boolean(cloud?.isPlaying());

// No voice at all for a line: a beep and the caption shown big while it is read.
function bigCaption(on) {
  if (typeof document === 'undefined') return;
  if (on && !document.getElementById('voiceCaptionStyle')) {
    const st = document.createElement('style');
    st.id = 'voiceCaptionStyle';
    st.textContent = 'html.voice-caption #caption{font-size:max(1.3em,22px)!important;font-weight:600;-webkit-line-clamp:unset!important;max-width:30ch}';
    document.head.append(st);
  }
  document.documentElement.classList.toggle('voice-caption', on);
}

// Resolves when the line has been spoken (or, with no voice for that language,
// after the time it takes to read it on screen). Returns { spoken, endAt, mode }.
// A long line is spoken as several utterances (lib/speech.js chunkText) with short pauses; the
// promise resolves only after the LAST one has ended, so the mic never opens while it speaks.
export async function speak(text, langCode, { volume = 1, rate = speechRate(langCode) } = {}) {
  await stopListening();
  pendingRead?.(); // end any line still in progress (incl. one paused between chunks)
  if (cloud) { // Sarvam voice; null -> the browser voice below. cancelSpeech() stops it via pendingRead.
    const stopCloud = (pendingRead = () => cloud.stop());
    const viaCloud = await cloud.speak(text, langCode, { volume, rate });
    if (pendingRead === stopCloud) pendingRead = null;
    if (viaCloud) return viaCloud;
  }
  const loud = volume >= 1 && rate === LOUD_RATE;
  const key = langKey(langCode);
  const plan = synth ? planSpeech(text, key, voiceForKey, lineData) : { mode: 'caption' };
  const voice = plan.mode === 'native' ? pickVoice(langCode) : plan.mode === 'fallback' ? voiceForKey(plan.lang) : null;
  if (!voice) {
    // no voice for this line: beep (only if the app did not already), big caption for its reading time (cancellable)
    const readMs = Math.min(1500 + text.length * 55, 8000);
    const covered = hasVoice(langCode); // a fallback voice exists, so app.js did not chime
    if (covered) { try { chime(); } catch { /* no audio context yet */ } }
    speaking = true;
    bigCaption(true);
    await new Promise((r) => { const t = setTimeout(r, readMs); pendingRead = () => { clearTimeout(t); r(); }; });
    pendingRead = null;
    bigCaption(false);
    speaking = false;
    return { spoken: covered, endAt: performance.now(), mode: 'caption' };
  }
  const say = plan.mode === 'fallback' ? plan.text : text;
  const sayLang = plan.mode === 'fallback' ? plan.lang : key;
  const r = loud ? LOUD_RATE : plan.mode === 'fallback' ? speechRate(sayLang) : rate;
  const pitch = speechPitch(sayLang, { loud });
  const chunks = chunkText(say);
  return new Promise((resolve) => {
    synth.cancel();
    const keep = []; // hold every utterance: Chrome drops onend for one it garbage-collects
    let done = false;
    let guard, gap;
    const finish = (spoken) => {
      if (done) return;
      done = true; speaking = false; clearTimeout(guard); clearTimeout(gap);
      if (pendingRead === stop) pendingRead = null;
      resolve({ spoken, endAt: performance.now(), mode: plan.mode });
    };
    const stop = () => finish(true); // cancelSpeech / barge-in
    pendingRead = stop;
    const next = (i) => {
      if (done) return;
      if (i >= chunks.length) return finish(true);
      const c = chunks[i];
      const u = new SpeechSynthesisUtterance(c.text);
      keep.push(u);
      u.voice = voice; u.lang = voice.lang; u.volume = volume; u.rate = r; u.pitch = pitch;
      let ended = false;
      const end = () => {
        if (ended || done) return;
        ended = true; clearTimeout(guard);
        if (c.pause && i < chunks.length - 1) gap = setTimeout(() => next(i + 1), c.pause);
        else next(i + 1);
      };
      u.onend = end;
      u.onboundary = () => boundaryHandlers.forEach((fn) => fn());
      u.onerror = (e) => { ended = true; finish(e.error === 'interrupted' || e.error === 'canceled'); };
      // Chrome sometimes never fires onend; never let the app hang on it. But while the
      // voice is still audibly speaking, keep waiting, so the mic never opens over the app's
      // own voice. Per chunk: first look at guardTimes().firstCheck, then every 500 ms while
      // synth.speaking, up to a cap that scales with the chunk length (max 60 s).
      const { firstCheck, cap } = guardTimes(c.text, r);
      const started = performance.now();
      const check = () => {
        if (ended || done) return;
        if (synth.speaking && performance.now() - started < cap) { guard = setTimeout(check, 500); return; }
        end();
      };
      guard = setTimeout(check, firstCheck);
      synth.speak(u);
    };
    speaking = true;
    next(0);
  });
}

export function cancelSpeech() { if (synth) synth.cancel(); pendingRead?.(); speaking = false; }

// ---------- Recognition ----------
let active = null; // { rec, finish }

export function stopListening() {
  if (!active) return Promise.resolve();
  const a = active;
  return new Promise((resolve) => { a.finish('cancelled'); setTimeout(resolve, 120); });
}

const ERRORS = {
  'not-allowed': 'mic-denied',
  'service-not-allowed': 'dictation-off', // iOS: Siri & Dictation turned off, not a mic permission
  'audio-capture': 'no-mic',
  network: 'network',
  'language-not-supported': 'language',
};

// Listen for one reply.
//  maxWaitMs : give up if no speech starts by then -> status 'silence'
//  silenceMs : reply is over after this much quiet once speech started (spec: 1.5 s)
// Returns { status: 'speech'|'silence'|'error'|'cancelled', transcript, confidence,
//           startedAt, speechAt, lastAt, error }
export const listen = (opts = {}) => (cloud ? cloud.listen(listenDevice, opts, { stream: () => micStream }) : listenDevice(opts));
function listenDevice({ lang, maxWaitMs = 8000, silenceMs = 1500, maxSpeechMs = 15000, onInterim } = {}) {
  return new Promise(async (resolve) => {
    await stopListening();
    if (!SR) return resolve({ status: 'error', error: 'unsupported', transcript: '' });
    const startedAt = performance.now();
    let carried = []; // finals from earlier (auto-restarted) sessions
    let finals = [];
    let interim = '';
    const confs = [];
    let speechStartAt = null, firstAt = null, lastAt = null, settled = false, rec = null, restarts = 0, loudAt = 0;

    const text = () => [...carried, ...finals, interim].join(' ').replace(/\s+/g, ' ').trim();

    function finish(status, error = null) {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      if (active && active.rec === rec) active = null;
      try { rec.onend = null; rec.onresult = null; rec.onerror = null; rec.abort(); } catch { /* already stopped */ }
      const transcript = text();
      // speechstart can fire on noise; trust it only if words followed soon after.
      const speechAt = firstAt == null ? null
        : (speechStartAt != null && firstAt - speechStartAt < 1500 ? speechStartAt : firstAt);
      const real = confs.filter((c) => c > 0);
      resolve({
        status: transcript && status !== 'error' ? 'speech' : status,
        transcript, error, startedAt, speechAt, lastAt,
        confidence: real.length ? real.reduce((a, b) => a + b, 0) / real.length : null,
      });
    }

    function start() {
      rec = new SR();
      rec.lang = lang; rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 1;
      rec.onspeechstart = () => { if (speechStartAt == null) speechStartAt = performance.now(); };
      rec.onresult = (ev) => {
        const now = performance.now();
        if (firstAt == null) firstAt = now;
        lastAt = now;
        finals = []; interim = '';
        for (let i = 0; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (r.isFinal) { finals.push(r[0].transcript); if (i >= ev.resultIndex) confs.push(r[0].confidence); }
          else interim += ' ' + r[0].transcript;
        }
        onInterim?.(text());
      };
      rec.onerror = (ev) => {
        const mapped = ERRORS[ev.error];
        if (mapped) finish('error', mapped); // no-speech / aborted: let onend restart
      };
      rec.onend = () => {
        if (settled) return;
        // Chrome ends sessions on its own (no-speech after ~8 s, network hiccups). Restart.
        carried = [...carried, ...finals]; finals = []; interim = '';
        // a silent end (no error) restarts with backoff 250 ms -> 1 s; only the wall-clock timer may say 'silence'
        const delay = Math.min(1000, 250 * 2 ** Math.min(2, restarts++));
        setTimeout(() => { if (!settled) { try { start(); } catch { finish('error', 'restart'); } } }, delay);
      };
      active = { rec, finish };
      try { rec.start(); } catch { setTimeout(() => !settled && finish('error', 'busy'), 0); }
    }

    const timer = setInterval(() => {
      const now = performance.now();
      if (firstAt == null) {
        // he started speaking right at the deadline: give the words a moment to arrive
        if (analyser && micLevel() > 0.12) loudAt = now;
        const speaking = (speechStartAt != null && now - speechStartAt < 2500) || (loudAt && now - loudAt < 500 && now - startedAt < maxWaitMs + 1500);
        if (now - startedAt > maxWaitMs && !speaking) finish('silence');
        return;
      }
      if (now - lastAt > silenceMs || now - firstAt > maxSpeechMs) finish('speech');
    }, 100);

    start();
  });
}

// ---------- Mic level (drives the listening ring) ----------
let audioCtx = null, analyser = null, micStream = null;

export function audioContext() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}

// Ask for the mic once, from the start tap. Throws an Error with .code on failure.
const lostHandlers = [];
export const onMicLost = (fn) => lostHandlers.push(fn);

export async function openMic() {
  if (micStream && micStream.getAudioTracks().some((t) => t.readyState === 'live')) return micStream;
  micStream = null;
  if (!navigator.mediaDevices?.getUserMedia) { const e = new Error('no getUserMedia'); e.code = 'unsupported'; throw e; }
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (err) {
    const e = new Error(err.message);
    e.code = err.name === 'NotAllowedError' || err.name === 'SecurityError' ? 'mic-denied' : 'no-mic';
    throw e;
  }
  for (const track of micStream.getAudioTracks()) {
    track.addEventListener('ended', () => {
      if (micStream && !micStream.getAudioTracks().some((t) => t.readyState === 'live')) {
        micStream = null; analyser = null;
        lostHandlers.forEach((fn) => fn());
      }
    }, { once: true });
  }
  const ctx = audioContext();
  analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  ctx.createMediaStreamSource(micStream).connect(analyser);
  startMeter();
  return micStream;
}

const buf = new Uint8Array(512);
function rawRms() {
  if (!analyser) return 0;
  analyser.getByteTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
  return Math.sqrt(sum / buf.length);
}
// For the listening ring (0..1, boosted for visibility).
export const micLevel = () => Math.min(1, rawRms() * 4);
export const micRms = () => rawRms();

// Rolling 30 s of RMS frames for the timing signals (lib/signals.js).
const frames = [];
let meterTimer = null;
function startMeter() {
  if (meterTimer) return;
  meterTimer = setInterval(() => {
    const t = performance.now();
    frames.push({ t, rms: rawRms() });
    while (frames.length && frames[0].t < t - 30_000) frames.shift();
  }, 30);
}
export const framesBetween = (a, b) => frames.filter((f) => f.t >= a && f.t <= b);
export const meterRunning = () => Boolean(meterTimer && analyser);

// ---------- Dead-zone listen: no recogniser, mic loudness only (works offline) ----------
// Same result shape as listen(); transcript is always '' and `offline: true` marks a voice-only reply.
// The voice decision is lib/offline.js heardVoice (via energyStep).
export function listenVoiceOnly({ maxWaitMs = 8000, silenceMs = 1500, minRunMs } = {}) {
  return new Promise(async (resolve) => {
    await stopListening();
    const startedAt = performance.now();
    let settled = false, timer = null;
    const finish = (status, x = {}) => {
      if (settled) return;
      settled = true; clearInterval(timer);
      if (active && active.finish === finish) active = null;
      resolve({ status, transcript: '', offline: status === 'speech', startedAt, speechAt: x.speechAt ?? null, lastAt: x.lastAt ?? null, confidence: null, threshold: x.threshold ?? null });
    };
    active = { rec: null, finish };
    timer = setInterval(() => {
      const now = performance.now();
      if (!meterRunning()) { if (now - startedAt > maxWaitMs) finish('silence'); return; } // dead mic: silence, the ladder goes on
      const r = energyStep(framesBetween(startedAt - 3000, now), { from: startedAt, now, maxWaitMs, silenceMs, ...(minRunMs ? { minRunMs } : {}) });
      if (r.done) finish(r.status, r);
    }, 100);
  });
}

// ---------- Alarm: rising, pulsed (never a sudden full blast) ----------
let alarmTimer = null;
export function startAlarm({ rampSec = 10, hz = 1 } = {}) {
  stopAlarm();
  const ctx = audioContext();
  const t0 = ctx.currentTime;
  let i = 0;
  const beep = () => {
    const now = ctx.currentTime;
    const loud = Math.min(1, 0.15 + (now - t0) / rampSec);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = i++ % 2 ? 660 : 880;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.5 * loud, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
    osc.connect(g).connect(ctx.destination);
    osc.start(now); osc.stop(now + 0.35);
  };
  beep(); // the first beep now, not one period later
  alarmTimer = setInterval(beep, Math.round(1000 / Math.min(1.5, hz))); // 1 Hz in sync with the visual pulse; gaps let a reply be heard
}
export function stopAlarm() { if (alarmTimer) clearInterval(alarmTimer); alarmTimer = null; }
export const alarmOn = () => Boolean(alarmTimer);

export function chime() {
  const ctx = audioContext();
  const now = ctx.currentTime;
  [660, 990].forEach((f, k) => {
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = f; o.type = 'sine';
    g.gain.setValueAtTime(0.0001, now + k * 0.15);
    g.gain.exponentialRampToValueAtTime(0.25, now + k * 0.15 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + k * 0.15 + 0.4);
    o.connect(g).connect(ctx.destination); o.start(now + k * 0.15); o.stop(now + k * 0.15 + 0.45);
  });
}
