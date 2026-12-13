// Pre-renders the app's spoken lines with Sarvam Bulbul into public/voice/<lang>/<hash>.mp3 and
// writes public/voice/manifest.json ({ clips: { <lang>: { <hash>: "<lang>/<hash>.mp3" } } }).
// cloud-voice.js plays a listed clip straight from the static file (no /api/tts wait).
//
//   node --env-file=.env.local scripts/prerender.mjs          render new or changed lines only
//   node --env-file=.env.local scripts/prerender.mjs --ab     speaker / pace bake-off samples
//   node scripts/prerender.mjs --dry                          list counts, no network
//
// Re-run it after any lines.json / stops.json change: lines already on disk are skipped, lines no
// longer in the app are removed from the manifest and deleted. Changing VOICE below re-renders.
// The key is read from env only and never printed; output is counts and sizes.
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { normText, clipKey, sentences } from '../public/lib/voiceclip.js';
import { fill } from '../public/lib/intent.js';
import { SARVAM_BASE, TTS_MODEL, TTS_FALLBACK_MODEL, TTS_FALLBACK_SPEAKER, TARA_SPEAKER, TARA_PACE, TARA_VOICES } from '../lib/sarvam.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUB = join(ROOT, 'public');
const OUT = join(PUB, 'voice');
const MANIFEST = join(OUT, 'manifest.json');

// Tara, the companion: ONE female speaker for every language, so she sounds like one person.
// Chosen by the bake-off (--ab, samples "tara-*" in video/voice-bakeoff/ab/, scores.json there):
// roopa_hi_conversational at pace 1.1 had the clearest Saaras round trip in all 4 languages and the
// steadiest pace (simran drifted, kavya slipped on ta at 1.0 and pa at 1.1); 1.0 sounds slow, 1.15 rushed. The same default is
// lib/sarvam.js TARA_SPEAKER, so lines said live by /api/tts match the pre-rendered ones.
export const MODEL = TTS_MODEL;
export const TARA = { speaker: TARA_SPEAKER, pace: TARA_PACE };
export const LANGS = Object.keys(JSON.parse(readFileSync(join(PUB, 'lines.json'), 'utf8')).langs); // data-driven: a new language in lines.json is picked up
export const VOICE = Object.fromEntries(LANGS.map((l) => [l, TARA]));
// "Main Tara hoon": the play-sample line for each of Tara's voices (settings sheet), all 4 languages
export const SAMPLE_TEXT = {
  en: "Hi, I'm Tara. I'll be with you all the way tonight.",
  hi: 'मैं तारा हूँ। आज पूरे रास्ते आपके साथ हूँ।',
  pa: 'ਮੈਂ ਤਾਰਾ ਹਾਂ। ਅੱਜ ਸਾਰੇ ਰਾਹ ਤੁਹਾਡੇ ਨਾਲ ਹਾਂ।',
  ta: 'நான் தாரா. இன்னைக்கு வழி முழுக்க உங்க கூடவே இருக்கேன்.',
  kn: 'ನಾನು ತಾರಾ. ಇವತ್ತು ದಾರಿ ಪೂರ್ತಿ ನಿಮ್ ಜೊತೆ ಇರ್ತೀನಿ.',
};
const SAMPLE_RATE = 22050;
const MP3_KBPS = 24;

// ---------------------------------------------------------------- which lines
const strings = (o, out = []) => {
  if (typeof o === 'string') out.push(o);
  else if (Array.isArray(o)) o.forEach((v) => strings(v, out));
  else if (o && typeof o === 'object') Object.values(o).forEach((v) => strings(v, out));
  return out;
};
const NOT_SPOKEN = new Set(['reasons', 'breakSuffix']); // shown on screen only

// The demo driver's fills (app.js demoDriver: S.data.demoName, S.stops.routes[0]).
// The demo runs 15 km/h with 1 "minute" = 1 s (lib/schedule.js), so its first ~2 minutes (the whole demo story) reach
// km 0..DEMO_KM: every "{stop} is {km} km ahead" the sign can show in that stretch is rendered.
export const DEMO_KM = 30;
export function demoFills(lines, stops, lang) {
  const route = stops.routes[0];
  const stopKm = [];
  for (let km = 0; km <= DEMO_KM; km += 0.25) {
    const s = route.stops.find((x) => x.km > km + 0.5);
    if (!s) break;
    stopKm.push({ stop: s.name[lang] || s.name.en, km: Math.max(1, Math.round(s.km - km)) });
  }
  const seen = new Set();
  return {
    name: lines.demoName[lang],
    min: 20,
    stops: stopKm.filter((x) => { const k = `${x.stop}|${x.km}`; if (seen.has(k)) return false; seen.add(k); return true; }),
  };
}

// Every fixed line the app speaks in that language, demo fills applied. Returns unique normalised texts.
export function collect(lines, stops, lang) {
  const L = lines.lines[lang] || {};
  const ui = lines.ui?.[lang] || {};
  const hon = lines.langs[lang].honorific;
  const f = demoFills(lines, stops, lang);
  const out = [];
  const add = (t) => { const n = normText(t); if (n && !/\{\w+\}/.test(n)) out.push(n); };
  const tpls = [];
  for (const [k, v] of Object.entries(L)) if (!NOT_SPOKEN.has(k)) tpls.push(...strings(v));
  tpls.push(...strings(lines.questions?.[lang]));
  if (ui.sayOk) tpls.push(ui.sayOk);
  if (ui.typed?.say) tpls.push(ui.typed.say);
  for (const t of tpls) {
    const vars = new Set([...t.matchAll(/\{(\w+)\}/g)].map((m) => m[1]));
    if (!vars.size) { add(t); continue; }
    if ([...vars].some((v) => !['name', 'min', 'stop', 'km'].includes(v))) continue; // {route} {value} {time}: live /api/tts
    if (vars.has('stop') || vars.has('km')) {
      // per sentence: only the sentence with {stop}/{km} is rendered per fill, the rest once;
      // cloud-voice.js planClips plays the sentence clips back to back (keeps the total small)
      for (const part of sentences(t)) {
        if (/\{(stop|km)\}/.test(part)) for (const s of f.stops) add(fill(part, { name: f.name, min: f.min, stop: s.stop, km: s.km }));
        else add(fill(part, { name: f.name, min: f.min }));
      }
      continue;
    }
    add(fill(t, { name: f.name, min: f.min }));
  }
  // the alarm "{name} {honorific}! {sayOk}" and the re-ask prefix "{name} {honorific}!"
  add(`${f.name} ${hon}!`);
  if (ui.sayOk) add(`${f.name} ${hon}! ${ui.sayOk}`);
  return [...new Set(out)];
}

export const loadData = () => ({
  lines: JSON.parse(readFileSync(join(PUB, 'lines.json'), 'utf8')),
  stops: JSON.parse(readFileSync(join(PUB, 'stops.json'), 'utf8')),
});

// ---------------------------------------------------------------- Sarvam (same request as lib/sarvam.js callTts)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function tts(text, langCode, { model = MODEL, speaker, pace }) {
  const key = String(process.env.SARVAM_API_KEY || '').trim();
  if (!key) throw new Error('SARVAM_API_KEY is not set (run with --env-file=.env.local)');
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(`${SARVAM_BASE}/text-to-speech`, {
        method: 'POST',
        headers: { 'api-subscription-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, language_code: langCode, model, ...(speaker ? { speaker } : {}), pace, speech_sample_rate: SAMPLE_RATE, output_audio_codec: 'wav' }),
        signal: AbortSignal.timeout(30000),
      });
    } catch { res = null; }
    if (res?.ok) {
      const data = await res.json();
      const parts = Array.isArray(data?.audios) ? data.audios : [];
      const b64 = parts.map((p) => (typeof p === 'string' ? p : p?.audio || '')).filter(Boolean);
      if (!b64.length) throw new Error('voice service bad answer');
      return b64.map((p) => Buffer.from(p, 'base64'));
    }
    const status = res?.status || 0;
    if ((status === 429 || status >= 500 || status === 0) && attempt < 5) { await sleep(800 * 2 ** attempt + Math.random() * 300); continue; }
    if (status === 400 && model !== TTS_FALLBACK_MODEL) return tts(text, langCode, { model: TTS_FALLBACK_MODEL, speaker: TTS_FALLBACK_SPEAKER, pace });
    throw new Error(`voice service ${status}`);
  }
}

// ---------------------------------------------------------------- audio: trim silence, encode
let FFMPEG = null;
try { FFMPEG = execFileSync('which', ['ffmpeg'], { encoding: 'utf8' }).trim() || null; } catch { FFMPEG = null; }
export const EXT = FFMPEG ? 'mp3' : 'wav';
const TRIM = 'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.02,areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.06,areverse';

// PCM16 WAV(s) -> one trimmed clip (mp3 via ffmpeg, else a trimmed WAV)
function encode(wavs, outFile) {
  const pcm = Buffer.concat(wavs.map(pcmOf));
  if (FFMPEG) {
    const tmp = join(tmpdir(), `jr-pre-${process.pid}-${Math.random().toString(36).slice(2)}.wav`);
    writeFileSync(tmp, wavOf(pcm));
    try {
      execFileSync(FFMPEG, ['-v', 'error', '-y', '-i', tmp, '-af', TRIM, '-ac', '1', '-ar', String(SAMPLE_RATE), '-b:a', `${MP3_KBPS}k`, outFile]);
    } finally { rmSync(tmp, { force: true }); }
  } else writeFileSync(outFile, wavOf(trimPcm(pcm)));
}
// Tail pad, lossless (no re-encode): the clip's MPEG frames without the gapless header (its own
// encoder delay, ~50 ms, becomes a lead-in so a Bluetooth / car speaker waking up does not eat the
// first syllable), then ~80 ms of encoded silence frames, then a fresh Xing header (-c copy).
// So 'ended' fires well after the last syllable. Tracked per file in manifest.sizes[rel][2].
export const PAD_ID = 1;
let tailRaw = null;
function rawFrames(file) {
  const out = join(tmpdir(), `jr-raw-${process.pid}-${Math.random().toString(36).slice(2)}.mp3`);
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-i', file, '-c', 'copy', '-write_xing', '0', '-id3v2_version', '0', '-f', 'mp3', out]);
  try { return readFileSync(out); } finally { rmSync(out, { force: true }); }
}
export function padClip(file) {
  if (!FFMPEG || !file.endsWith('.mp3')) return false;
  if (!tailRaw) {
    const t = join(tmpdir(), `jr-tail-${process.pid}.mp3`);
    execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `anullsrc=r=${SAMPLE_RATE}:cl=mono`, '-t', '0.08', '-ac', '1', '-ar', String(SAMPLE_RATE), '-b:a', `${MP3_KBPS}k`, t]);
    tailRaw = rawFrames(t); rmSync(t, { force: true });
  }
  const cat = join(tmpdir(), `jr-cat-${process.pid}-${Math.random().toString(36).slice(2)}.mp3`);
  writeFileSync(cat, Buffer.concat([rawFrames(file), tailRaw]));
  try { execFileSync(FFMPEG, ['-v', 'error', '-y', '-i', cat, '-c', 'copy', '-id3v2_version', '0', file]); } finally { rmSync(cat, { force: true }); }
  return true;
}
const durationMs = (file) => { try { return Math.round(1000 * Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }))); } catch { return 0; } };

function pcmOf(wav) {
  let o = 12;
  while (o + 8 <= wav.length) {
    const id = wav.toString('latin1', o, o + 4);
    const size = wav.readUInt32LE(o + 4);
    if (id === 'data') return wav.subarray(o + 8, Math.min(wav.length, o + 8 + size));
    o += 8 + size + (size & 1);
  }
  return wav.subarray(44);
}
function wavOf(pcm) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'latin1'); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8, 'latin1'); h.write('fmt ', 12, 'latin1');
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(SAMPLE_RATE, 24);
  h.writeUInt32LE(SAMPLE_RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36, 'latin1'); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
// no ffmpeg: drop leading / trailing samples under ~-45 dBFS, keep 20 ms / 60 ms of pad
export function trimPcm(pcm) {
  const n = pcm.length >> 1;
  const th = 180;
  let a = 0, b = n - 1;
  while (a < n && Math.abs(pcm.readInt16LE(a * 2)) < th) a++;
  while (b > a && Math.abs(pcm.readInt16LE(b * 2)) < th) b--;
  a = Math.max(0, a - Math.round(SAMPLE_RATE * 0.02));
  b = Math.min(n - 1, b + Math.round(SAMPLE_RATE * 0.06));
  return pcm.subarray(a * 2, (b + 1) * 2);
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } }));
}
const kb = (b) => `${(b / 1024).toFixed(0)} KB`;
const mb = (b) => `${(b / 1048576).toFixed(2)} MB`;
const voiceId = (lang) => `${MODEL}|${VOICE[lang].speaker}|${VOICE[lang].pace}|${EXT}|${MP3_KBPS}`;

// ---------------------------------------------------------------- main render
export async function render({ dry = false } = {}) {
  const { lines, stops } = loadData();
  const old = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : { clips: {}, voices: {} };
  const manifest = { version: 1, model: MODEL, speaker: TARA.speaker, pace: TARA.pace, voices: {}, clips: {} };
  const todo = [];
  let skipped = 0;
  for (const lang of LANGS) {
    const code = lines.langs[lang].code;
    const same = old.voices?.[lang] === voiceId(lang);
    manifest.voices[lang] = voiceId(lang);
    manifest.clips[lang] = {};
    const texts = collect(lines, stops, lang);
    for (const text of texts) {
      const key = clipKey(text);
      if (manifest.clips[lang][key]) throw new Error(`hash collision in ${lang}: ${key}`);
      const rel = `${lang}/${key}.${EXT}`;
      manifest.clips[lang][key] = rel;
      if (same && existsSync(join(OUT, rel))) { skipped++; continue; }
      todo.push({ lang, code, text, rel });
    }
  }
  manifest.samples = {};
  for (const v of TARA_VOICES) {
    manifest.samples[v.id] = {};
    for (const lang of LANGS.filter((l) => SAMPLE_TEXT[l])) { // a new language needs its sample line in SAMPLE_TEXT
      const rel = `samples/${v.id}/${lang}.${EXT}`;
      manifest.samples[v.id][lang] = rel;
      const sameVoice = old.voices?.[lang] === voiceId(lang) && old.samples?.[v.id]?.[lang] === rel;
      if (sameVoice && existsSync(join(OUT, rel))) { skipped++; continue; }
      todo.push({ lang, code: lines.langs[lang].code, text: SAMPLE_TEXT[lang], rel, voice: { speaker: v.id, pace: TARA.pace }, sample: v.id });
    }
  }
  console.log(`lines: ${LANGS.map((l) => `${l} ${Object.keys(manifest.clips[l]).length}`).join(', ')}; on disk ${skipped}, to render ${todo.length}`);
  if (dry) return manifest;
  for (const lang of LANGS) mkdirSync(join(OUT, lang), { recursive: true });
  for (const v of TARA_VOICES) mkdirSync(join(OUT, 'samples', v.id), { recursive: true });
  let done = 0, failed = 0;
  const fresh = new Set();
  await pool(todo, 3, async (t) => {
    try {
      const wavs = await tts(t.text, t.code, t.voice || VOICE[t.lang]);
      encode(wavs, join(OUT, t.rel));
      padClip(join(OUT, t.rel));
      fresh.add(t.rel);
      done++;
    } catch (e) {
      failed++;
      if (t.sample) delete manifest.samples[t.sample][t.lang];
      else delete manifest.clips[t.lang][clipKey(t.text)]; // no clip: the app says it live (/api/tts or the browser voice)
      console.log(`  failed (${t.lang}): ${String(e.message).slice(0, 60)}`);
    }
    if ((done + failed) % 25 === 0) console.log(`  ${done + failed}/${todo.length}`);
  });
  // drop files no longer in the app
  let removed = 0;
  for (const lang of LANGS) {
    const keep = new Set(Object.values(manifest.clips[lang]));
    for (const f of readdirSync(join(OUT, lang))) if (!keep.has(`${lang}/${f}`)) { rmSync(join(OUT, lang, f)); removed++; }
  }
  const keepSamples = new Set(Object.values(manifest.samples).flatMap((o) => Object.values(o)));
  for (const d of readdirSync(join(OUT, 'samples'))) {
    for (const f of readdirSync(join(OUT, 'samples', d))) if (!keepSamples.has(`samples/${d}/${f}`)) { rmSync(join(OUT, 'samples', d, f)); removed++; }
  }
  // pad every clip once (older clips were rendered before the pad), then record [bytes, ms, padded]:
  // cloud-voice.js checks the byte length, voice-sim checks the played duration
  manifest.sizes = {};
  let padded = 0;
  const allRel = [...Object.values(manifest.clips).flatMap((o) => Object.values(o)), ...Object.values(manifest.samples || {}).flatMap((o) => Object.values(o))];
  for (const rel of allRel) {
    const f = join(OUT, rel);
    if (!existsSync(f)) continue;
    let prev = old.sizes?.[rel];
    if (!fresh.has(rel) && prev?.[2] !== PAD_ID && padClip(f)) { padded++; prev = null; }
    const bytes = statSync(f).size;
    const ms = prev && prev[0] === bytes && !fresh.has(rel) ? prev[1] : durationMs(f);
    manifest.sizes[rel] = [bytes, ms, EXT === 'mp3' ? PAD_ID : 0];
  }
  if (padded) console.log(`padded ${padded} older clips (lead-in + ~80 ms tail, no re-encode)`);
  writeFileSync(MANIFEST, JSON.stringify(manifest) + '\n');
  let total = 0;
  const per = LANGS.map((lang) => {
    const b = Object.values(manifest.clips[lang]).reduce((s, rel) => s + statSync(join(OUT, rel)).size, 0);
    total += b;
    return `${lang} ${Object.keys(manifest.clips[lang]).length} clips ${kb(b)}`;
  });
  console.log(`rendered ${done}, failed ${failed}, removed ${removed}`);
  console.log(per.join(' | '));
  const sampleBytes = [...keepSamples].reduce((a, rel) => a + (existsSync(join(OUT, rel)) ? statSync(join(OUT, rel)).size : 0), 0);
  total += sampleBytes;
  console.log(`samples ${keepSamples.size} (${TARA_VOICES.length} voices x ${LANGS.length} languages) ${kb(sampleBytes)}`);
  console.log(`total ${Object.values(manifest.clips).reduce((s, c) => s + Object.keys(c).length, 0)} clips + samples, ${mb(total)} (+ manifest ${kb(statSync(MANIFEST).size)})`);
  return manifest;
}

// ---------------------------------------------------------------- bake-off (--ab)
// female candidates for Tara (v4-flash speakers are cross-lingual: one name speaks hi/pa/ta/en)
export const AB = ['kavya_hi_conversational', 'roopa_hi_conversational', 'simran_hi_conversation'];
const PACES = [1.0, 1.1, 1.15];
const lev = (a, b) => {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length];
};
const bare = (s) => String(s).toLowerCase().normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
async function stt(file, code) {
  const key = String(process.env.SARVAM_API_KEY || '').trim();
  const form = new FormData();
  form.append('file', new Blob([readFileSync(file)], { type: 'audio/mpeg' }), 'clip.mp3');
  form.append('model', 'saaras:v4'); form.append('mode', 'transcribe'); form.append('language_code', code);
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(`${SARVAM_BASE}/speech-to-text`, { method: 'POST', headers: { 'api-subscription-key': key }, body: form }).catch(() => null);
    if (r?.ok) return (await r.json()).transcript || '';
    await sleep(1000 * 2 ** attempt);
  }
  return null;
}
const durationOf = (file) => { try { return Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' })); } catch { return NaN; } };

export async function bakeoff(dir) {
  const { lines } = loadData();
  const pickLines = (lang) => [strings(lines.questions[lang])[0], lines.lines[lang].amberIntro, lines.lines[lang].alarmCancelled].map(normText);
  const jobs = [];
  for (const lang of LANGS) for (const speaker of AB) for (const pace of PACES) pickLines(lang).forEach((text, i) => jobs.push({ lang, code: lines.langs[lang].code, speaker, pace, text, i }));
  const rows = [];
  await pool(jobs, 3, async (j) => {
    const d = join(dir, j.lang); mkdirSync(d, { recursive: true });
    const file = join(d, `tara-${j.speaker}__pace${j.pace.toFixed(2)}__line${j.i + 1}.mp3`);
    if (!existsSync(file)) encode(await tts(j.text, j.code, { speaker: j.speaker, pace: j.pace }), file);
    const heard = await stt(file, j.code);
    const err = heard == null ? NaN : lev(bare(heard), bare(j.text)) / Math.max(1, bare(j.text).length);
    rows.push({ ...j, err, secs: durationOf(file), cps: bare(j.text).length / durationOf(file) });
  });
  const table = [];
  for (const lang of LANGS) for (const speaker of AB) for (const pace of PACES) {
    const r = rows.filter((x) => x.lang === lang && x.speaker === speaker && x.pace === pace);
    const avg = (k) => r.reduce((s, x) => s + x[k], 0) / r.length;
    table.push({ lang, speaker, pace, sttCharErr: +avg('err').toFixed(3), secs3: +r.reduce((s, x) => s + x.secs, 0).toFixed(2), charsPerSec: +avg('cps').toFixed(1) });
  }
  console.table(table);
  writeFileSync(join(dir, 'scores.json'), JSON.stringify({ note: 'sttCharErr: Sarvam saaras:v4 transcript vs the line, character edit distance / length (lower = clearer). Lines: question 1, amberIntro, alarmCancelled.', table }, null, 1));
  return table;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const run = args.includes('--ab')
    ? bakeoff(join(ROOT, '..', 'video', 'voice-bakeoff', 'ab'))
    : render({ dry: args.includes('--dry') });
  run.catch((e) => { console.error(String(e.message || e).replace(/[A-Za-z0-9_-]{24,}/g, '[redacted]')); process.exitCode = 1; });
}
