// Sarvam voice (optional): Bulbul speaks the app's lines and Saaras transcribes Indic replies,
// through the app's own /api/tts and /api/stt (the key stays on the server).
// It is on only when /api/voice-config says {sarvam: true}, and never with ?voice=device.
// Any error, a slow answer (2.5 s) or no key: the line or reply silently uses the browser path.
// Timing (answer latency, pace, loudness) always comes from the on-device mic path in voice.js;
// this file only swaps the spoken audio and the transcript text.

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

  const config = forcedOff ? Promise.resolve(false).then(() => { setPath('device'); return false; }) : (autoConfig ? loadConfig() : Promise.resolve(false));
  function loadConfig() {
    return fetchImpl('/api/voice-config', { cache: 'no-store' })
      .then((r) => (r && r.ok ? r.json() : null))
      .then((j) => { enabled = Boolean(j && j.sarvam === true); return enabled; })
      .catch(() => false)
      .then((on) => { if (!on) setPath('device'); return on; });
  }
  fetchImpl('/lines.json').then((r) => (r && r.ok ? r.json() : null)).then((d) => { if (d) { lines = d; paint(); } }).catch(() => {});

  // ---------- badge ----------
  const keyFor = (code) => {
    const k = String(code || '').slice(0, 2).toLowerCase();
    return ['en', 'hi', 'pa', 'ta', 'kn'].includes(k) ? k : 'en';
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
    const key = `${code}|${pace}|${text}`;
    if (cache.has(key)) return cache.get(key);
    const p = fetchImpl('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, lang: code, pace }) })
      .then(async (r) => {
        if (!r || !r.ok || !/^audio\//.test(r.headers?.get?.('content-type') || '')) return null;
        const blob = await r.blob();
        if (!blob || blob.size < 44) return null;
        return URL.createObjectURL(blob);
      })
      .catch(() => null)
      .then((url) => { if (!url) cache.delete(key); return url; });
    cache.set(key, p);
    return p;
  }

  function prefetch(code, rate) {
    if (prefetched.has(code) || !lines) return;
    prefetched.add(code);
    const L = lines.lines?.[keyFor(code)] || {};
    const list = PREFETCH.flatMap((k) => (Array.isArray(L[k]) ? L[k] : L[k] ? [L[k]] : []));
    let i = 0;
    const step = () => { if (i < list.length && enabled) fetchLine(list[i++], code, paceOf(rate)).then(() => setTimeout(step, 150)); };
    setTimeout(step, 400);
  }

  // Speaks the line with Sarvam. Resolves { spoken: true, endAt, mode: 'sarvam' } after the audio
  // has ended (so the mic opens only after it), or null if the browser voice should say it instead.
  async function speak(text, langCode, { volume = 1, rate = 1 } = {}) {
    const code = normCode(langCode);
    const on = forcedOff ? false : enabled || (await Promise.race([config, timeout(300)]));
    if (!on || !TTS_LANGS.has(code) || !text) { setPath('device', code); return null; }
    stop();
    const my = gen;
    const t0 = now();
    const pace = paceOf(rate);
    if (!audio) unlock();
    const el = audio;
    if (!el) { setPath('device', code); return null; }
    let cancelled = false;
    const started = (async () => {
      const url = await fetchLine(text, code, pace);
      if (!url || cancelled) return false;
      el.src = url;
      el.volume = Math.max(0, Math.min(1, volume));
      await el.play();
      return true;
    })().catch(() => false);
    const ok = await Promise.race([started, timeout(Math.max(0, startBudgetMs - (now() - t0)))]);
    if (my !== gen) { // cancelled (cancelSpeech) while loading: say nothing, not even with the browser voice
      cancelled = true;
      try { el.pause(); } catch { /* not playing */ }
      return { spoken: true, endAt: now(), mode: 'sarvam' };
    }
    if (!ok) {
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
      const finish = () => {
        if (done) return;
        done = true; clearTimeout(guard);
        el.onended = null; el.onerror = null;
        if (playing?.finish === finish) playing = null;
        resolve({ spoken: true, endAt: now(), mode: 'sarvam' });
      };
      playing = { finish, el };
      el.onended = finish;
      el.onerror = finish;
      // never hang on a lost 'ended': wait while it is still playing, up to the clip length + 3 s
      const cap = (Number.isFinite(el.duration) && el.duration > 0 ? el.duration * 1000 : 20000) + 3000;
      const check = () => { if (!el.paused && !el.ended && now() - t0 < cap + startBudgetMs) { guard = setTimeout(check, 500); return; } finish(); };
      guard = setTimeout(check, 1000);
    });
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
      return j && typeof j.transcript === 'string' && j.transcript.trim() ? j.transcript.trim() : null;
    } catch { return null; }
  }

  // Wraps voice.js listen(): the browser recogniser still runs (timing, interim text, every
  // existing signal); the same window is recorded and, for hi/pa/ta/kn, Saaras's transcript replaces
  // the text if it is back within 2.5 s. speechAt / lastAt / startedAt are never touched.
  async function listen(listenDevice, opts = {}, { stream } = {}) {
    const code = normCode(opts.lang);
    const want = enabled && !forcedOff && STT_LANGS.has(code);
    const rec = want ? record(typeof stream === 'function' ? stream() : stream) : null;
    const r = await listenDevice(opts);
    const blob = rec ? await rec.stop() : null;
    if (r.status !== 'speech') return r;
    if (!want) { setPath('device', code); return r; }
    const long = r.lastAt != null && r.startedAt != null && r.lastAt - r.startedAt > MAX_CLIP_MS;
    if (!blob || long || blob.size > MAX_CLIP_BYTES) { setPath('device', code); return { ...r, sttSource: 'device' }; }
    const t0 = now();
    const text = await Promise.race([transcribe(blob, code), timeout(sttWaitMs)]);
    if (!text) { setPath('device', code); return { ...r, sttSource: 'device' }; }
    setPath('cloud', code);
    // network time is reported apart from the answer latency, which still comes from speechAt
    return { ...r, transcript: text, deviceTranscript: r.transcript, sttSource: 'sarvam', sttNetMs: Math.round(now() - t0) };
  }

  return {
    speak, stop, listen, config,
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
