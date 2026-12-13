// Sarvam AI proxy (server only): Bulbul TTS and Saaras STT for /api/tts and /api/stt.
// The key is read from env.SARVAM_API_KEY only. It is never logged, never returned and never
// put in an error message. Every error answer is a fixed string chosen here.
// The endpoints are public, so credits are protected three ways: TTS only speaks text built from
// the app's own lines (public/lines.json templates + short variable fills), STT only takes a short
// clip, and both have a per-IP rate limit. TTS answers are cached in memory (a cache hit is not
// counted). Limits are per IP and a venue Wi-Fi shares one IP: TTS 120/min (whitelisted lines only),
// STT 30/min. Pre-rendered clips (public/voice/) never reach this proxy.
import { readFileSync } from 'node:fs';

export const SARVAM_BASE = 'https://api.sarvam.ai';
// TTS model: env SARVAM_TTS_MODEL, default bulbul:v4-flash (the lowest-latency Bulbul in the docs).
// Speaker: env SARVAM_TTS_SPEAKER, else Tara, the app's companion voice: one female speaker for
// every language (v4-flash speakers are cross-lingual), the same one scripts/prerender.mjs uses for
// the pre-rendered clips in public/voice/, so a line said live sounds like the same person.
// If v4-flash refuses a line (400), it is retried once on bulbul:v3 with Tara's v3 voice and that
// language stays on v3 for this instance.
export const TTS_MODELS = ['bulbul:v4-flash', 'bulbul:v3'];
export const TTS_MODEL = 'bulbul:v4-flash';
export const TTS_FALLBACK_MODEL = 'bulbul:v3';
export const TARA_SPEAKER = 'roopa_hi_conversational';
export const TARA_PACE = 1.1;
export const TTS_FALLBACK_SPEAKER = 'roopa'; // Tara on bulbul:v3
// Tara's voices: the default (all lines pre-rendered) and the alternatives the driver can pick
// (live /api/tts only, plus a pre-rendered sample). /api/tts accepts a speaker from this list only.
// Same list as public/cloud-voice.js VOICES (tests/prerender.test.js checks they match).
export const TARA_VOICES = [
  { id: 'roopa_hi_conversational', label: 'Roopa', v3: 'roopa' },
  { id: 'kavya_hi_conversational', label: 'Kavya', v3: 'kavya' },
  { id: 'simran_hi_conversation', label: 'Simran', v3: 'simran' },
];
export const ttsModel = (env = process.env) => (TTS_MODELS.includes(String(env.SARVAM_TTS_MODEL || '').trim()) ? String(env.SARVAM_TTS_MODEL).trim() : TTS_MODEL);
export function ttsSpeaker(env = process.env, model = ttsModel(env)) {
  const s = String(env.SARVAM_TTS_SPEAKER || '').trim().toLowerCase();
  if (/^[a-z0-9_]{2,48}$/.test(s)) return s;
  return model === 'bulbul:v3' ? TTS_FALLBACK_SPEAKER : TARA_SPEAKER;
}
export const STT_MODEL = 'saaras:v4';
export const TTS_LANGS = new Set(['en-IN', 'hi-IN', 'pa-IN', 'ta-IN', 'kn-IN']); // all in Bulbul's language_code list (docs.sarvam.ai)
export const STT_LANGS = new Set(['hi-IN', 'pa-IN', 'ta-IN', 'kn-IN', 'en-IN']);
export const MAX_TEXT = 300;
export const MAX_AUDIO_BYTES = 300 * 1024;
export const MIN_AUDIO_BYTES = 800;
const UPSTREAM_TIMEOUT_MS = 8000;

export const keyOf = (env = process.env) => String(env.SARVAM_API_KEY || '').trim();
export const sarvamConfigured = (env = process.env) => keyOf(env).length > 0;
export const voiceConfigBody = (env = process.env) => ({ sarvam: sarvamConfigured(env) });

// ---------------------------------------------------------------- TTS whitelist
// Variable fills: letters, marks, digits and a few route characters, with a length cap per name.
const FILL = "[\\p{L}\\p{M}\\p{N}][\\p{L}\\p{M}\\p{N} .,'’()\\-→/:]";
const VAR_MAX = { name: 30, route: 90, stop: 50, km: 5, min: 4, x: 6, time: 30, value: 110 };
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function compile(template) {
  let src = '';
  let last = 0;
  for (const m of template.matchAll(/\{(\w+)\}/g)) {
    src += esc(template.slice(last, m.index));
    src += `${FILL}{0,${(VAR_MAX[m[1]] || 30) - 1}}?`;
    last = m.index + m[0].length;
  }
  src += esc(template.slice(last));
  return new RegExp(src.replace(/\s+/g, '\\s+'), 'uy');
}

const strings = (o, out = []) => {
  if (typeof o === 'string') out.push(o);
  else if (o && typeof o === 'object') Object.values(o).forEach((v) => strings(v, out));
  return out;
};

// One template list per language: every spoken line and question, the alarm call, and
// "{name} <honorific>!" (app.js puts it in front of a re-ask).
export function buildWhitelist(lines) {
  const out = new Map();
  for (const [key, meta] of Object.entries(lines.langs || {})) {
    const list = [
      ...strings(lines.lines?.[key]),
      ...strings(lines.questions?.[key]),
      ...(lines.ui?.[key]?.sayOk ? [lines.ui[key].sayOk] : []),
      `{name} ${meta.honorific}!`,
    ].map((t) => t.trim()).filter((t) => t && t.length <= 600);
    const uniq = [...new Set(list)];
    const tpls = uniq.map(compile);
    tpls.exact = new Set(uniq.filter((t) => !/\{\w+\}/.test(t)).map((t) => t.replace(/\s+/g, ' ')));
    out.set(meta.code, tpls);
  }
  return out;
}

let defaultList = null;
const whitelist = () => (defaultList ||= buildWhitelist(JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url), 'utf8'))));

// True when the text is one to a few app lines in a row (separated by spaces) for that language,
// at most MAX_TEXT characters. A longer text passes only if it is exactly one fixed line (no
// variables, e.g. the consent line), so nothing caller-chosen can ride along.
export function allowedText(text, langCode, list = whitelist()) {
  if (typeof text !== 'string') return false;
  const t = text.replace(/\s+/g, ' ').trim();
  const tpls = list.get(langCode);
  if (!t || !tpls) return false;
  if (tpls.exact.has(t)) return true;
  if (t.length > MAX_TEXT) return false;
  const reach = new Uint8Array(t.length + 1);
  reach[0] = 1;
  for (let pos = 0; pos < t.length; pos++) {
    if (!reach[pos]) continue;
    for (const re of tpls) {
      re.lastIndex = pos;
      const m = re.exec(t);
      if (!m || !m[0].length) continue;
      let next = pos + m[0].length;
      if (next === t.length) return true;
      if (t[next] === ' ') reach[next + 1] = 1;
    }
  }
  return false;
}

// ---------------------------------------------------------------- rate limit + cache
export function createLimiter({ max, windowMs, now = Date.now }) {
  const hits = new Map();
  return (ip) => {
    const t = now();
    let h = hits.get(ip);
    if (!h || t - h.start >= windowMs) {
      if (hits.size > 5000) for (const [k, v] of hits) if (t - v.start >= windowMs) hits.delete(k);
      h = { start: t, n: 0 };
      hits.set(ip, h);
    }
    h.n += 1;
    return h.n <= max;
  };
}

function createCache(maxBytes = 40 * 1024 * 1024) {
  const map = new Map();
  let bytes = 0;
  return {
    get(k) { const v = map.get(k); if (v) { map.delete(k); map.set(k, v); } return v; },
    set(k, v) {
      if (map.has(k)) return;
      map.set(k, v); bytes += v.length;
      for (const [old, buf] of map) { if (bytes <= maxBytes) break; map.delete(old); bytes -= buf.length; }
    },
    get size() { return map.size; },
  };
}

const pace = (p) => {
  const n = Number(p);
  if (!Number.isFinite(n)) return 1;
  return Math.round(Math.min(1.2, Math.max(0.9, n)) * 20) / 20;
};

const AUDIO_TYPES = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/aac': 'aac' };

// Answers are { status, type, body } with body a Buffer (audio) or a plain object (JSON).
export function createSarvam({ env = process.env, fetchImpl, now = Date.now, ttsPerMin = 120, sttPerMin = 30 } = {}) {
  const doFetch = (...a) => (fetchImpl || globalThis.fetch)(...a);
  const ttsLimit = createLimiter({ max: ttsPerMin, windowMs: 60_000, now });
  const sttLimit = createLimiter({ max: sttPerMin, windowMs: 60_000, now });
  const cache = createCache();
  const json = (status, body) => ({ status, type: 'json', body });
  const off = () => json(503, { configured: false });

  const inflight = new Map(); // the same line asked twice at once: one upstream call
  const v3Langs = new Set(); // languages where v4-flash said 400 once

  // One upstream call. Returns { audio } or { status, error } with a fixed error string.
  async function callTts(text, lang, p, model, voice = null) {
    const speaker = voice
      ? (model === TTS_FALLBACK_MODEL ? voice.v3 : voice.id)
      : model === ttsModel(env) ? ttsSpeaker(env, model) : TTS_FALLBACK_SPEAKER;
    let res;
    try {
      res = await doFetch(`${SARVAM_BASE}/text-to-speech`, {
        method: 'POST',
        headers: { 'api-subscription-key': keyOf(env), 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, language_code: lang, model, ...(speaker ? { speaker } : {}), pace: p, speech_sample_rate: 22050, output_audio_codec: 'wav' }),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch { return { status: 0, error: 'voice service unreachable' }; }
    if (!res?.ok) return { status: res?.status || 0, error: `voice service ${res?.status === 429 ? 'busy' : 'error'}` };
    let data;
    try { data = await res.json(); } catch { return { status: 200, error: 'voice service bad answer' }; }
    const parts = Array.isArray(data?.audios) ? data.audios : [];
    const b64 = typeof parts[0] === 'string' ? parts[0] : typeof parts[0]?.audio === 'string' ? parts[0].audio : '';
    const audio = b64 ? Buffer.from(b64, 'base64') : null;
    if (!audio || audio.length < 44 || audio.subarray(0, 4).toString('latin1') !== 'RIFF') return { status: 200, error: 'voice service bad answer' };
    return { audio };
  }

  async function tts(input, ip = 'unknown') {
    if (!sarvamConfigured(env)) return off();
    const lang = String(input?.lang || '');
    const text = typeof input?.text === 'string' ? input.text.replace(/\s+/g, ' ').trim() : '';
    // a language in lines.json (langs.*.code) is allowed too, so a new language needs no code change here
    if ((!TTS_LANGS.has(lang) && !whitelist().has(lang)) || !allowedText(text, lang)) return json(400, { error: 'line not allowed' });
    const p = pace(input?.pace);
    // optional speaker: one of Tara's voices only; none (or the default) -> the server default
    let voice = null;
    if (input?.speaker != null && input.speaker !== '') {
      voice = TARA_VOICES.find((v) => v.id === input.speaker) || null;
      if (!voice) return json(400, { error: 'voice not allowed' });
      if (voice.id === TARA_SPEAKER) voice = null;
    }
    const ck = `${lang}|${p}|${voice ? voice.id : ''}|${text}`;
    const hit = cache.get(ck);
    if (hit) return { status: 200, type: 'audio/wav', body: hit, cached: true };
    if (inflight.has(ck)) { const a = await inflight.get(ck); return a ? { status: 200, type: 'audio/wav', body: a, cached: true } : json(502, { error: 'voice service error' }); }
    if (!ttsLimit(ip)) return json(429, { error: 'slow down' });
    let done;
    inflight.set(ck, new Promise((r) => { done = r; }));
    try { return await render(text, lang, p, ck, voice); } finally { const a = cache.get(ck); done(a || null); inflight.delete(ck); }
  }

  async function render(text, lang, p, ck, voice) {
    let out = await callTts(text, lang, p, v3Langs.has(lang) ? TTS_FALLBACK_MODEL : ttsModel(env), voice);
    if (out.status === 400 && !v3Langs.has(lang) && ttsModel(env) !== TTS_FALLBACK_MODEL) {
      out = await callTts(text, lang, p, TTS_FALLBACK_MODEL, voice);
      if (out.audio) v3Langs.add(lang);
    }
    if (!out.audio) return json(502, { error: out.error });
    const audio = out.audio;
    cache.set(ck, audio);
    return { status: 200, type: 'audio/wav', body: audio };
  }

  async function stt(audio, { lang, type } = {}, ip = 'unknown') {
    if (!sarvamConfigured(env)) return off();
    if (!STT_LANGS.has(lang)) return json(400, { error: 'language not allowed' });
    const base = String(type || '').split(';')[0].trim().toLowerCase();
    if (!AUDIO_TYPES[base]) return json(415, { error: 'audio type not allowed' });
    if (!Buffer.isBuffer(audio) || audio.length > MAX_AUDIO_BYTES) return json(413, { error: 'clip too long' });
    if (audio.length < MIN_AUDIO_BYTES) return json(400, { error: 'clip too short' });
    if (!sttLimit(ip)) return json(429, { error: 'slow down' });
    const form = new FormData();
    form.append('file', new Blob([audio], { type: base }), `reply.${AUDIO_TYPES[base]}`);
    form.append('model', STT_MODEL);
    form.append('mode', 'transcribe');
    form.append('language_code', lang);
    let res;
    try {
      res = await doFetch(`${SARVAM_BASE}/speech-to-text`, {
        method: 'POST', headers: { 'api-subscription-key': keyOf(env) }, body: form, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch { return json(502, { error: 'speech service unreachable' }); }
    if (!res?.ok) return json(502, { error: `speech service ${res?.status === 429 ? 'busy' : 'error'}` });
    let data;
    try { data = await res.json(); } catch { return json(502, { error: 'speech service bad answer' }); }
    if (typeof data?.transcript !== 'string') return json(502, { error: 'speech service bad answer' });
    return json(200, { transcript: data.transcript.slice(0, 1000), languageCode: typeof data.language_code === 'string' ? data.language_code : null });
  }

  return { tts, stt, cacheSize: () => cache.size };
}

// Reads a raw (binary) body up to `limit` bytes; over it -> { status: 413 }.
export function readRaw(req, limit = MAX_AUDIO_BYTES) {
  if (Buffer.isBuffer(req.body)) return Promise.resolve(req.body.length > limit ? { status: 413 } : { body: req.body });
  return new Promise((resolve) => {
    let size = 0, tooBig = false;
    const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { tooBig = true; if (size > 10 * 1024 * 1024) req.destroy(); return; } chunks.push(c); });
    req.on('end', () => resolve(tooBig ? { status: 413 } : { body: Buffer.concat(chunks) }));
    req.on('error', () => resolve({ status: 400 }));
  });
}

// Writes an answer from tts()/stt() to a Node response (server.js and the Vercel functions).
export function writeAnswer(res, out) {
  const audio = out.type !== 'json';
  res.statusCode = out.status;
  res.setHeader('Content-Type', audio ? out.type : 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', audio ? 'private, max-age=86400' : 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(audio ? out.body : JSON.stringify(out.body));
}
