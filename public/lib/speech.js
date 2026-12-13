// How the app's voice sounds: which installed voice to use, how fast and how high it talks,
// how a long line is split into breaths, and what to do when the phone has no voice for the
// driver's language. Pure, so tests can check it without a browser.

// Normal check-ins at a normal human pace. Hindi and English voices sound natural a touch
// faster than 1.0. Punjabi, Tamil and Kannada stay at 1.0: those voices are usually the older,
// non-neural ones, and long Tamil words blur when sped up. Loud lines (re-ask, alarm, red
// warning, help) stay at 1.0 so every word is clear.
export const RATES = { en: 1.05, hi: 1.08, pa: 1.0, ta: 1.0, kn: 1.0 };
export const LOUD_RATE = 1.0;
export const DEFAULT_RATE = 1.05;
// Pitch: 1.0 everywhere for the neural voices (a pitch shift makes them sound processed).
// Loud lines go slightly higher so they cut through engine noise.
export const PITCHES = { en: 1.0, hi: 1.0, pa: 1.0, ta: 1.0, kn: 1.0 };
export const LOUD_PITCH = 1.05;

const base = (langCode) => String(langCode || '').replace('_', '-').toLowerCase().split('-')[0];
const norm = (l) => String(l || '').replace('_', '-').toLowerCase();

export function speechRate(langCode, { loud = false } = {}) {
  if (loud) return LOUD_RATE;
  return RATES[base(langCode)] ?? DEFAULT_RATE;
}

export function speechPitch(langCode, { loud = false } = {}) {
  if (loud) return LOUD_PITCH;
  return PITCHES[base(langCode)] ?? 1.0;
}

// ---------- Voice ranking ----------
// Language match always comes first (an exact region beats any voice of another region).
// Inside a language, quality marks rank the voice:
//   Google (Android / desktop Chrome)  >  Natural / Neural (Edge "Microsoft ... Online (Natural)")
//   >  Premium / Enhanced (iOS / macOS downloaded voices)  >  Siri  >  plain  >  compact / eSpeak.
// Offline, a network voice (localService false, e.g. desktop Chrome's Google voices) cannot speak,
// so a local voice wins.
const NATURAL = /natural|neural/i;
const PREMIUM = /premium|enhanced/i;
const ROBOTIC = /compact|espeak|\bmbrola\b/i;

export function voiceQuality(v, { online = true } = {}) {
  const id = `${v.name || ''} ${v.voiceURI || ''}`;
  let q = 0;
  if (/google/i.test(id)) q = 50;
  else if (NATURAL.test(id)) q = 40;
  else if (PREMIUM.test(id)) q = 30;
  else if (/siri/i.test(id)) q = 25;
  if (ROBOTIC.test(id)) q -= 30;
  if (v.default) q += 1;
  if (!online && v.localService === false) q -= 100;
  return q;
}

export function pickVoiceFrom(voices, langCode, { online = true } = {}) {
  const want = norm(langCode);
  const b = want.split('-')[0];
  const list = voices || [];
  let best = null, bestScore = -Infinity;
  list.forEach((v, i) => {
    const l = norm(v.lang);
    const match = l === want ? 1000 : l.startsWith(b + '-') || l === b ? 500 : 0;
    if (!match) return;
    // inside the base-language bucket keep the old "first listed" order: quality only breaks
    // ties among exact matches
    const score = match + (match === 1000 ? voiceQuality(v, { online }) : 0) - i / 1e4;
    if (score > bestScore) { best = v; bestScore = score; }
  });
  return best;
}

// ---------- Chunking ----------
// A long line read as one utterance comes out flat, and desktop Chrome's Google voices stop
// after about 15 s. Split at sentence ends (। . ? !) and, for long sentences, at commas and
// dashes. Each chunk is its own utterance with a short pause after it.
export const SENTENCE_PAUSE = 220;
export const CLAUSE_PAUSE = 110;
const CHUNK_MIN_LINE = 80; // shorter lines are spoken in one go
const CLAUSE_MAX = 90;     // sentences longer than this are split at commas

export function chunkText(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return [];
  if (t.length <= CHUNK_MIN_LINE) return [{ text: t, pause: 0 }];
  // sentence end: । ? ! always; '.' only before a space (not 4.5, not a URL)
  const sentences = t.match(/[^।?!.]+(?:[।?!]+|\.(?=\s|$)|$)|[^\s]+/g) || [t];
  const out = [];
  const push = (s, pause) => {
    const x = s.trim();
    if (!x) return;
    // a fragment of a word or two ("ਠੀਕ ਆ?" stays, a lone "—" joins the previous chunk)
    if (out.length && x.replace(/[\s\p{P}]/gu, '').length < 3) { out[out.length - 1].text += ' ' + x; return; }
    out.push({ text: x, pause });
  };
  // re-join pieces that the "." rule split badly (e.g. "Dr. ") by merging tiny sentences
  for (const raw of sentences) {
    const s = raw.trim();
    if (!s) continue;
    if (s.length <= CLAUSE_MAX) { push(s, SENTENCE_PAUSE); continue; }
    const clauses = s.split(/(?<=[,،;:])\s+|\s+(?=[—–]\s)|(?<=\s[—–])\s+/);
    let cur = '';
    for (const c of clauses) {
      if (cur && (cur + ' ' + c).length > CLAUSE_MAX) { push(cur, CLAUSE_PAUSE); cur = c; }
      else cur = cur ? cur + ' ' + c : c;
    }
    push(cur, SENTENCE_PAUSE);
  }
  if (out.length) out[out.length - 1].pause = 0;
  return out.length ? out : [{ text: t, pause: 0 }];
}

// ---------- The mic guard ----------
// Backup timer for one utterance. Chrome sometimes never fires onend; never hang on it, but
// while the voice is still audibly speaking keep waiting (the mic must never open over it).
// firstCheck: when the backup first looks; cap: the latest it waits while synth.speaking.
export function guardTimes(text, rate = 1) {
  const len = String(text || '').length;
  const readMs = Math.min(1500 + len * 55, 8000);
  const firstCheck = readMs * 2 + 4000;
  const cap = Math.min(60000, Math.max(firstCheck, 8000 + (len * 100) / rate));
  return { readMs, firstCheck, cap };
}

// ---------- Language fallback ----------
// A Hindi voice reading Gurmukhi (or an English voice reading Tamil) sounds wrong or says
// nothing. So the Punjabi text is spoken only by a Punjabi voice. Without one, the screen keeps
// the Punjabi line and the same line is spoken in the next language the driver likely follows.
// Kannada: most phones have no kn-IN voice; the line stays on screen in Kannada and is spoken in
// English (Bengaluru drivers follow English road talk), else Hindi.
export const FALLBACK = { pa: ['hi', 'en'], ta: ['en', 'hi'], kn: ['en', 'hi'], hi: ['en'], en: ['hi'] };

// Gurmukhi, Tamil, Kannada and Devanagari sit at parallel Unicode offsets, so a name typed in one reads
// close enough in another. Used only for the variables ({name}, {stop}) of a fallback line.
const BLOCK = { pa: 0x0a00, ta: 0x0b80, kn: 0x0c80, hi: 0x0900 };
export function transliterate(s, from, to) {
  const a = BLOCK[from], b = BLOCK[to];
  if (a == null || b == null || a === b) return s;
  return String(s).replace(/[ऀ-෿]/g, (ch) => {
    const c = ch.codePointAt(0);
    return c >= a && c < a + 0x80 ? String.fromCodePoint(c - a + b) : ch;
  });
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function templatesFor(data, lang) {
  const out = [];
  const add = (path, v) => {
    if (typeof v === 'string') out.push({ path, tpl: v });
    else if (Array.isArray(v)) v.forEach((x, i) => add([...path, i], x));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) add([...path, k], x);
  };
  add(['lines'], data?.lines?.[lang]);
  add(['questions'], data?.questions?.[lang]);
  if (typeof data?.ui?.[lang]?.sayOk === 'string') out.push({ path: ['ui', 'sayOk'], tpl: data.ui[lang].sayOk });
  return out;
}
const get = (obj, path) => path.reduce((o, k) => (o == null ? o : o[k]), obj);

// Finds which line this text is: { path, vars, prefix } or null.
export function identifyLine(text, lang, data) {
  const t = String(text || '').trim();
  // several templates can match ("ਠੀਕ ਹੈ, {route}।" also matches a longer line): the one with the
  // most fixed text wins
  let best = null;
  for (const { path, tpl } of templatesFor(data, lang)) {
    const names = [];
    const src = esc(tpl.trim()).replace(/\\\{(\w+)\\\}/g, (_, n) => { names.push(n); return '(.+?)'; });
    // the alarm line is "{name} {honorific}! {sayOk}": allow a short spoken prefix before a ui line
    const re = new RegExp(path[0] === 'ui' ? `^(.{1,60}?)\\s*${src}$` : `^${src}$`, 'u');
    const m = t.match(re);
    if (!m) continue;
    const vars = {};
    let k = 1;
    let prefix = '';
    if (path[0] === 'ui') prefix = m[k++];
    names.forEach((n) => { vars[n] = m[k++]; });
    const fixed = tpl.replace(/\{\w+\}/g, '').length;
    if (!best || fixed > best.fixed) best = { path, vars, prefix, fixed };
  }
  if (!best) return null;
  const { fixed, ...found } = best;
  return found;
}

function rebuild(found, from, to, data) {
  const [section, ...rest] = found.path;
  const tpl = get(data?.[section]?.[to], rest);
  if (typeof tpl !== 'string') return null;
  const filled = tpl.replace(/\{(\w+)\}/g, (m, n) => (n in found.vars ? transliterate(found.vars[n], from, to) : m));
  if (/\{\w+\}/.test(filled)) return null;
  if (found.path[0] === 'ui') {
    const honFrom = data?.langs?.[from]?.honorific, honTo = data?.langs?.[to]?.honorific;
    let p = found.prefix.replace(/!\s*$/, '');
    if (honFrom && honTo) p = p.replace(honFrom, honTo);
    return `${transliterate(p, from, to)}! ${filled}`;
  }
  return filled;
}

// What to actually speak for a line shown in `lang`.
//  voiceFor(langKey) -> voice or null (installed voices)
//  -> { mode: 'native', lang, text } | { mode: 'fallback', lang, text } | { mode: 'caption' }
export function planSpeech(text, lang, voiceFor, data) {
  if (voiceFor(lang)) return { mode: 'native', lang, text };
  const found = data ? identifyLine(text, lang, data) : null;
  if (found) {
    for (const to of FALLBACK[lang] || []) {
      if (!voiceFor(to)) continue;
      const t = rebuild(found, lang, to, data);
      if (t) return { mode: 'fallback', lang: to, text: t };
    }
  }
  return { mode: 'caption' };
}

// app code (e.g. 'pa-IN') -> lines.json key ('pa')
export const langKey = (code) => base(code);
