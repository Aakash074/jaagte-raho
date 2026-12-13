// Sarvam voice: Tara (Bulbul) speaks the app's lines and Saaras transcribes Indic replies.
// 1. Pre-rendered clip: a line listed in /voice/manifest.json (scripts/prerender.mjs) plays from
//    the static file, no server round trip (the service worker keeps it after first use). A line
//    made of several listed lines plays their clips back to back, with no added pause.
// 2. Else /api/tts (the key stays on the server), only when /api/voice-config says {sarvam: true}.
// Never with ?voice=device. Any error, a missing clip, a slow answer (2.5 s) or no key: the line
// or reply silently uses the browser path.
// Timing (answer latency, pace, loudness) always comes from the on-device mic path in voice.js;
// this file only swaps the spoken audio and the transcript text.

import { planClips } from './lib/voiceclip.js';

// Tara's voices (same ids as lib/sarvam.js TARA_VOICES; the server accepts only these).
// The first is the default: every line is pre-rendered for it. The others speak through live
// /api/tts with { speaker } and have only a pre-rendered sample line (playSample).
export const VOICES = [
  { id: 'roopa_hi_conversational', label: 'Roopa' },
  { id: 'kavya_hi_conversational', label: 'Kavya' },
  { id: 'simran_hi_conversation', label: 'Simran' },
];
export const DEFAULT_VOICE = VOICES[0].id;
const VOICE_KEY = 'jr.voice';

const START_BUDGET_MS = 2500; // TTS: playback must start within this, or the browser voice says the line
const STT_WAIT_MS = 2500; // STT: transcript must arrive within this after the reply ended
const MAX_CLIP_MS = 8500;
const MAX_CLIP_BYTES = 300 * 1024;
const TTS_LANGS = new Set(['en-IN', 'hi-IN', 'pa-IN', 'ta-IN', 'kn-IN']);
const STT_LANGS = new Set(['hi-IN', 'pa-IN', 'ta-IN', 'kn-IN']); // English replies stay with the browser recogniser
const PREFETCH = ['ack', 'sayAgain', 'notUnderstood', 'yesNoAgain', 'alertSent', 'alertNotSent'];

const normCode = (c) => {
  const [a, b] = String(c || '').replace('_', '-').split('-');
  return a ? `${a.toLowerCase()}-${(b || 'IN').toUpperCase()}` : '';
};

const timeout = (ms) => new Promise((r) => setTimeout(() => r(null), ms));

// a tiny silent WAV: played once on the first tap so later plays are allowed (iOS / Chrome autoplay)
function silentWav() {
  const n = 800;
  const b = new Uint8Array(44 + n * 2);
  const v = new DataView(b.buffer);
  const w = (o, s) => [...s].forEach((ch, i) => b[o + i] = ch.charCodeAt(0));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  let s = ''; b.forEach((x) => s += String.fromCharCode(x));
  return 'data:audio/wav;base64,' + btoa(s);
}

export function createCloudVoice({
  fetchImpl = (...a) => fetch(...a),
  search = '',
  doc = null,
  makeAudio = () => new Audio(),
  Recorder = typeof MediaRecorder !== 'undefined' ? MediaRecorder : null,
  now = () => performance.now(),
  startBudgetMs = START_BUDGET_MS,
  sttWaitMs = STT_WAIT_MS,
  autoConfig = true,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
} = {}) {
  const forcedOff = /(?:^|[?&])voice=device(?:&|$)/.test(String(search).replace(/^\?/, '&'));
  let enabled = false;
  let lines = null;
  let lastPath = null;
  let lastLang = 'en';
  const cache = new Map(); // `${code}|${pace}|${text}` -> Promise<objectURL|null>, kept for the session
  const prefetched = new Set();
  let audio = null;
  let playing = null; // { finish, el }
  let gen = 0; // bumped by stop(): a line still loading is dropped
  const listeners = [];
  // circuit breaker, TTS and STT apart: 2 failures / timeouts in a row -> Sarvam is skipped for
  // 60 s (the line uses its clip if it has one, else the browser voice; replies use the browser
  // transcript), then tried again. Clips are static files and never go through it.
  const breaker = { tts: { fails: 0, openUntil: 0 }, stt: { fails: 0, openUntil: 0 } };
  const BREAK_AFTER = 2, BREAK_MS = 60_000;
  const isOpen = (k) => now() < breaker[k].openUntil;
  const failed = (k) => { const b = breaker[k]; b.fails += 1; if (b.fails >= BREAK_AFTER) { b.openUntil = now() + BREAK_MS; b.fails = 0; } };
  const worked = (k) => { breaker[k].fails = 0; breaker[k].openUntil = 0; };
  let voice = DEFAULT_VOICE;
  try { const v = storage?.getItem?.(VOICE_KEY); if (VOICES.some((x) => x.id === v)) voice = v; } catch { /* no storage */ }
  const isDefault = () => voice === DEFAULT_VOICE;
  // switch Tara's voice: true if the id is one of VOICES. Remembered on this device.
  function setVoice(id) {
    if (!VOICES.some((x) => x.id === id)) return false;
    voice = id;
    try { storage?.setItem?.(VOICE_KEY, id); } catch { /* private mode */ }
    return true;
  }

  const config = forcedOff ? Promise.resolve(false).then(() => { setPath('device'); return false; }) : (autoConfig ? loadConfig() : Promise.resolve(false));
  function loadConfig() {
    return fetchImpl('/api/voice-config', { cache: 'no-store' })
      .then((r) => (r && r.ok ? r.json() : null))
      .then((j) => { enabled = Boolean(j && j.sarvam === true); return enabled; })
      .catch(() => false)
      .then((on) => { if (!on) setPath('device'); return on; });
  }
  fetchImpl('/lines.json').then((r) => (r && r.ok ? r.json() : null)).then((d) => { if (d) { lines = d; paint(); } }).catch(() => {});
  // pre-rendered clips: { pace, clips: { en: { <hash>: "en/<hash>.mp3" } } }
  let manifest = null;
  const manifestP = forcedOff ? Promise.resolve(null) : Promise.resolve()
    .then(() => fetchImpl('/voice/manifest.json'))
    .then((r) => (r && r.ok ? r.json() : null))
    .then((m) => { manifest = m && typeof m.clips === 'object' && m.clips ? m : null; return manifest; })
    .catch(() => null);

  // ---------- badge ----------
  const keyFor = (code) => {
    const k = String(code || '').slice(0, 2).toLowerCase();
    return /^[a-z]{2}$/.test(k) ? k : 'en'; // any language in lines.json / the manifest (data-driven)
  };
  function paint() {
    const el = doc?.getElementById?.('voicePath');
    if (!el || !lastPath) return;
    const ui = lines?.ui?.[lastLang] || lines?.ui?.en || {};
    el.textContent = lastPath === 'cloud' ? (ui.voiceCloud || 'Sarvam · Indic') : (ui.voiceDevice || 'Browser voice');
    el.title = lastPath === 'cloud' ? (ui.voiceCloudTip || '') : (ui.voiceDeviceTip || '');
    el.dataset.path = lastPath;
    el.hidden = false;
  }
  function setPath(path, code) {
    lastPath = path;
    const pageLang = doc?.documentElement?.lang;
    if (code || pageLang) lastLang = keyFor(code || pageLang);
    paint();
    listeners.forEach((fn) => fn(path));
  }

  // ---------- TTS ----------
  function unlock() {
    if (audio) return;
    try {
      audio = makeAudio();
      audio.preload = 'auto';
      audio.src = silentWav();
      const p = audio.play?.();
      p?.then?.(() => audio.pause?.()).catch?.(() => {});
    } catch { audio = null; }
  }
  if (doc?.addEventListener) {
    const once = () => { unlock(); doc.removeEventListener('pointerdown', once, true); doc.removeEventListener('keydown', once, true); };
    doc.addEventListener('pointerdown', once, true);
    doc.addEventListener('keydown', once, true);
  }

  const paceOf = (rate) => Math.round(Math.min(1.2, Math.max(0.9, Number(rate) || 1)) * 20) / 20;

  function fetchLine(text, code, pace) {
    const speaker = isDefault() ? null : voice;
    const key = `${code}|${pace}|${speaker || ''}|${text}`;
    if (cache.has(key)) return cache.get(key);
    const p = fetchImpl('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, lang: code, pace, ...(speaker ? { speaker } : {}) }) })
      .then(toUrl)
      .then((url) => { if (!url) cache.delete(key); return url; });
    cache.set(key, p);
    return p;
  }
  async function toUrl(r) {
    try {
      if (!r || !r.ok || !/^audio\//.test(r.headers?.get?.('content-type') || '')) return null;
      const blob = await r.blob();
      if (!blob || blob.size < 44) return null;
      return URL.createObjectURL(blob);
    } catch { return null; }
  }

  // ---------- pre-rendered clips ----------
  // clips are the default voice's: another voice speaks every line live
  const clipFiles = (text, code) => (manifest && isDefault() ? planClips(text, (k) => manifest.clips?.[keyFor(code)]?.[k]) : null);
  // a clip is used only if its byte length matches the manifest (a partial / 206 / truncated copy
  // would cut Tara off mid-word): on a mismatch it is fetched once more past the cache, else skipped
  async function getClip(rel) {
    const want = Number(manifest?.sizes?.[rel]?.[0]) || 0;
    for (const opts of [undefined, { cache: 'reload' }]) {
      const r = await fetchImpl(`/voice/${rel}`, opts);
      if (!r || !r.ok || r.status === 206 || !/^audio\//.test(r.headers?.get?.('content-type') || '')) continue;
      const blob = await r.blob();
      if (!blob || blob.size < 44 || (want && blob.size !== want)) continue;
      return URL.createObjectURL(blob);
    }
    return null;
  }
  function fetchClip(rel) {
    const key = `clip|${rel}`;
    if (cache.has(key)) return cache.get(key);
    const p = Promise.resolve().then(() => getClip(rel)).catch(() => null)
      .then((url) => { if (!url) cache.delete(key); return url; });
    cache.set(key, p);
    return p;
  }
  // object URLs for every clip of the line, or null (not listed, or a file missing)
  async function staticUrls(text, code) {
    if (!manifest) await Promise.race([manifestP, timeout(300)]);
    const files = clipFiles(text, code);
    if (!files) return null;
    const urls = await Promise.all(files.map(fetchClip));
    return urls.every(Boolean) ? urls : null;
  }
  // first demo start: fetch every clip of this language once, so the SW holds them (offline, no wait)
  const warmed = new Set();
  function warmClips(langCode) {
    const lang = keyFor(normCode(langCode));
    if (forcedOff || warmed.has(lang)) return;
    warmed.add(lang);
    const go = () => {
      const all = Object.values(manifest?.clips?.[lang] || {});
      let i = 0;
      const step = () => { if (i < all.length) fetchClip(all[i++]).then(() => setTimeout(step, 30)); };
      for (let k = 0; k < 3; k++) step();
    };
    if (manifest) go(); else manifestP.then((m) => { if (m) go(); });
  }

  // the settings sheet's play button: that voice's pre-rendered sample line in this language.
  // Resolves true after it has played, false if there is no sample (or it could not play).
  async function playSample(id, langCode) {
    const code = normCode(langCode);
    if (forcedOff || !VOICES.some((x) => x.id === id)) return false;
    const m = manifest || (await Promise.race([manifestP, timeout(1000)]));
    const rel = m?.samples?.[id]?.[keyFor(code)];
    if (!rel) return false;
    stop();
    if (!audio) unlock();
    const el = audio;
    const url = el && (await fetchClip(rel));
    if (!url) return false;
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok) => { if (done) return; done = true; el.onended = null; el.onerror = null; if (playing?.finish === end) playing = null; resolve(ok); };
      const end = () => finish(true);
      playing = { finish: end, el };
      el.onended = end;
      el.onerror = () => finish(false);
      el.src = url;
      Promise.resolve(el.play()).catch(() => finish(false));
      setTimeout(() => finish(true), 8000);
    });
  }

  function prefetch(code, rate) {
    if (prefetched.has(code) || !lines) return;
    prefetched.add(code);
    const L = lines.lines?.[keyFor(code)] || {};
    const list = PREFETCH.flatMap((k) => (Array.isArray(L[k]) ? L[k] : L[k] ? [L[k]] : []));
    let i = 0;
    const one = (t) => { const f = clipFiles(t, code); return f ? Promise.all(f.map(fetchClip)) : enabled ? fetchLine(t, code, paceFor(rate)) : Promise.resolve(); };
    const step = () => { if (i < list.length) one(list[i++]).then(() => setTimeout(step, 150)); };
    setTimeout(step, 400);
  }

  // live lines at Tara's pace (the manifest's), scaled by the app's rate (loud lines are slower)
  const paceFor = (rate) => paceOf((Number(rate) || 1) * (Number(manifest?.pace) || 1));

  // Speaks the line with Tara. Resolves { spoken: true, endAt, mode: 'sarvam', source } after the
  // audio has ended (the LAST clip, so the mic opens only after it), or null if the browser voice
  // should say it instead. source: 'clip' (pre-rendered file) or 'live' (/api/tts).
  async function speak(text, langCode, { volume = 1, rate = 1 } = {}) {
    const code = normCode(langCode);
    if (forcedOff || !/^[a-z]{2}-[A-Z]{2}$/.test(code) || !text) { setPath('device', code); return null; }
    stop();
    const my = gen;
    const t0 = now();
    if (!audio) unlock();
    const el = audio;
    if (!el) { setPath('device', code); return null; }
    let cancelled = false;
    let source = 'clip';
    let liveTried = false;
    let queue = [];
    const started = (async () => {
      let urls = await staticUrls(text, code);
      if (!urls) {
        source = 'live';
        if (!TTS_LANGS.has(code) || isOpen('tts')) return false; // live Bulbul only for the server's languages, breaker closed
        const on = enabled || (await Promise.race([config, timeout(300)]));
        if (!on || cancelled) return false;
        liveTried = true;
        const url = await fetchLine(text, code, paceFor(rate));
        if (!url) { if (!cancelled) failed('tts'); return false; }
        if (cancelled) return false; // answered after the 2.5 s budget: already counted as a timeout
        worked('tts');
        urls = url ? [url] : null;
      }
      if (!urls || cancelled) return false;
      queue = urls.slice(1);
      el.src = urls[0];
      el.volume = Math.max(0, Math.min(1, volume));
      await el.play();
      return true;
    })().catch(() => false);
    const ok = await Promise.race([started, timeout(Math.max(0, startBudgetMs - (now() - t0)))]);
    if (my !== gen) { // cancelled (cancelSpeech) while loading: say nothing, not even with the browser voice
      cancelled = true;
      try { el.pause(); } catch { /* not playing */ }
      return { spoken: true, endAt: now(), mode: 'sarvam', source };
    }
    if (!ok) {
      if (liveTried && !cancelled && ok !== false) failed('tts'); // the 2.5 s budget ran out on /api/tts
      cancelled = true;
      try { el.pause(); } catch { /* not playing */ }
      setPath('device', code);
      return null;
    }
    setPath('cloud', code);
    prefetch(code, rate);
    return new Promise((resolve) => {
      let done = false;
      let guard;
      let clipAt = now();
      const finish = () => {
        if (done) return;
        done = true; clearTimeout(guard);
        el.onended = null; el.onerror = null; el.onpause = null; el.onplaying = null;
        if (playing?.finish === finish) playing = null;
        resolve({ spoken: true, endAt: now(), mode: 'sarvam', source });
      };
      playing = { finish, el };
      // paused by the system (Android audio focus, a call, a notification sound): not the end of
      // the line. Resume it (every 500 ms, while the page is visible) for up to 15 s, then give up.
      let sysPausedAt = null;
      el.onpause = () => {
        if (done || el.ended || playing?.finish !== finish) return;
        sysPausedAt = now();
        const retry = () => {
          if (done || !el.paused || el.ended) return;
          if (now() - sysPausedAt > 15000) return finish();
          if (!doc || doc.visibilityState !== 'hidden') Promise.resolve(el.play()).catch(() => {});
          setTimeout(retry, 500);
        };
        setTimeout(retry, 300);
      };
      el.onplaying = () => { sysPausedAt = null; };
      // the next clip starts the moment one ends: no inter-sentence pause (that is only for the browser voice)
      const next = () => {
        if (done) return;
        if (!queue.length) return finish();
        el.src = queue.shift();
        clipAt = now();
        Promise.resolve(el.play()).catch(finish);
      };
      el.onended = next;
      el.onerror = finish;
      // never hang on a lost 'ended': wait while it is still playing, up to the clip length + 3 s
      const check = () => {
        const cap = (Number.isFinite(el.duration) && el.duration > 0 ? el.duration * 1000 : 20000) + 3000;
        if (!el.paused && !el.ended && now() - clipAt < cap + startBudgetMs) { guard = setTimeout(check, 500); return; }
        if (sysPausedAt != null && !el.ended && now() - sysPausedAt <= 15000) { clipAt = now(); guard = setTimeout(check, 500); return; }
        if (queue.length && !done) { next(); guard = setTimeout(check, 1000); return; }
        finish();
      };
      guard = setTimeout(check, 1000);
    });
  }

  // the alarm pre-empts a line: fade it out (~150 ms) instead of chopping it
  async function fadeOut(ms = 150) {
    const p = playing;
    if (!p) return;
    const el = p.el;
    const v0 = Number.isFinite(el.volume) ? el.volume : 1;
    const steps = Math.max(1, Math.round(ms / 25));
    for (let i = 1; i <= steps && playing === p; i++) {
      try { el.volume = Math.max(0, v0 * (1 - i / steps)); } catch { /* read-only volume (iOS) */ }
      await new Promise((r) => setTimeout(r, ms / steps));
    }
    if (playing === p) stop();
    try { el.volume = v0; } catch { /* iOS */ }
  }

  function stop() {
    gen += 1;
    const p = playing;
    if (!p) return;
    try { p.el.pause(); } catch { /* already stopped */ }
    p.finish();
  }

  // ---------- STT ----------
  function record(stream) {
    if (!Recorder || !stream) return null;
    const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm']
      .find((t) => !Recorder.isTypeSupported || Recorder.isTypeSupported(t));
    let rec;
    try { rec = new Recorder(stream, { mimeType: type, audioBitsPerSecond: 32000 }); } catch { return null; }
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    try { rec.start(); } catch { return null; }
    return {
      stop: () => new Promise((resolve) => {
        const done = () => resolve(chunks.length ? new Blob(chunks, { type: (rec.mimeType || type || 'audio/webm') }) : null);
        if (rec.state === 'inactive') return done();
        rec.onstop = done;
        try { rec.stop(); } catch { done(); }
        setTimeout(done, 400);
      }),
    };
  }

  async function transcribe(blob, code) {
    try {
      const r = await fetchImpl(`/api/stt?lang=${encodeURIComponent(code)}`, { method: 'POST', headers: { 'Content-Type': blob.type || 'audio/webm' }, body: blob });
      if (!r || !r.ok) return null;
      const j = await r.json();
      if (!j || typeof j.transcript !== 'string') return null;
      return j.transcript.trim(); // '' = Sarvam answered but heard no words (not a failure)
    } catch { return null; }
  }

  // Wraps voice.js listen(): the browser recogniser still runs (timing, interim text, every
  // existing signal); the same window is recorded and, for hi/pa/ta/kn, Saaras's transcript replaces
  // the text if it is back within 2.5 s. speechAt / lastAt / startedAt are never touched.
  async function listen(listenDevice, opts = {}, { stream } = {}) {
    const code = normCode(opts.lang);
    const want = enabled && !forcedOff && STT_LANGS.has(code) && !isOpen('stt');
    const rec = want ? record(typeof stream === 'function' ? stream() : stream) : null;
    const r = await listenDevice(opts);
    const blob = rec ? await rec.stop() : null;
    if (r.status !== 'speech') return r;
    if (!want) { setPath('device', code); return r; }
    const long = r.lastAt != null && r.startedAt != null && r.lastAt - r.startedAt > MAX_CLIP_MS;
    if (!blob || long || blob.size > MAX_CLIP_BYTES) { setPath('device', code); return { ...r, sttSource: 'device' }; }
    const t0 = now();
    const text = await Promise.race([transcribe(blob, code), timeout(sttWaitMs)]);
    if (text == null) failed('stt'); else worked('stt');
    if (!text) { setPath('device', code); return { ...r, sttSource: 'device' }; }
    setPath('cloud', code);
    // network time is reported apart from the answer latency, which still comes from speechAt
    return { ...r, transcript: text, deviceTranscript: r.transcript, sttSource: 'sarvam', sttNetMs: Math.round(now() - t0) };
  }

  return {
    speak, stop, fadeOut, listen, config, warmClips,
    breakerOpen: (k = 'tts') => isOpen(k),
    VOICES, setVoice, playSample, voice: () => voice,
    manifest: () => manifestP,
    isPlaying: () => Boolean(playing),
    enabledNow: () => enabled && !forcedOff,
    canSpeak: (langCode) => enabled && !forcedOff && TTS_LANGS.has(normCode(langCode)),
    lastPath: () => lastPath,
    onPath: (fn) => listeners.push(fn),
  };
}

// the app's instance (none under node --test, where there is no window)
export const cloud = typeof window !== 'undefined' && window.location
  ? createCloudVoice({ search: window.location.search, doc: document })
  : null;
