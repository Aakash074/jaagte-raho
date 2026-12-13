// Voice simulation: does Tara finish her sentence? Headless Chrome over the DevTools protocol,
// against a running server (the real voice.js / cloud-voice.js / sw.js / clips).
//
//   PORT=<free port> node server.js &
//   node scripts/voice-sim.mjs --url http://localhost:<port> [--seqs 30] [--label after] [--out public/voice-sim.json] [--no-demo]
//
// Runs (1) the 2-minute ?demo=1 trip with a scripted recogniser that answers every question, and
// (2) 30 random check-in sequences per language, each with injected events: a timer firing a new
// line mid-line, a fast answer while Tara speaks, a network drop mid-clip, a slow-3G clip fetch,
// tab hide/show, a language switch mid-line, a phone call (system pauses the audio + mic busy),
// Sarvam 402 / timeout (browser fallback), and the alarm pre-empting a line.
// Every clip play is recorded from the media element itself. A clip is CUT if playback stopped
// more than 50 ms before its end for any reason other than an alarm pre-empt. Also checked: no
// two lines audible at once, and the recogniser never starts while Tara speaks or within 200 ms
// after (target tail 250 ms; 50 ms timer slack).
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const BASE = arg('url', 'http://localhost:4318');
const SEQS = Number(arg('seqs', 30));
const LABEL = arg('label', 'run');
const OUT = arg('out', null);
const DEMO = !process.argv.includes('--no-demo');
const ONLY = arg('lang', null); // one language (runs can go in parallel); default all
const SEQ_ONLY = process.argv.includes('--demo-only');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- injected before any page script
const INSTRUMENT = `(() => {
  const V = window.__vsim = { segs: [], srStarts: [], overlaps: 0, opts: { srDelay: 1200, srMode: 'answer', answer: 'theek hoon bhai sab badhiya' }, preemptAt: [], log: [] };
  const now = () => performance.now();
  // ---- every audio element play, measured from the element
  const live = new Set();
  const close = (el, reason) => {
    const s = el.__seg; if (!s || s.end != null) return;
    s.end = now(); s.reason = reason; s.at = el.currentTime; s.dur = Number.isFinite(el.duration) ? el.duration : null;
    live.delete(s);
  };
  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    const el = this;
    if (!el.__vsimHooked) {
      el.__vsimHooked = true;
      el.addEventListener('playing', () => {
        const src = String(el.currentSrc || el.src);
        if (src.startsWith('data:')) return; // the autoplay unlock's silent WAV
        if (el.__seg && el.__seg.end == null && el.__seg.src === src) { el.__seg.resumed = (el.__seg.resumed || 0) + 1; return; }
        if (el.__seg) close(el, 'replaced');
        if (live.size) V.overlaps++;
        el.__seg = { src, start: now(), end: null };
        V.segs.push(el.__seg); live.add(el.__seg);
      });
      el.addEventListener('ended', () => close(el, 'ended'));
      el.addEventListener('pause', () => { if (el.__seg && !el.ended) { el.__seg.paused = (el.__seg.paused || 0) + 1; el.__seg.pausedAtT = el.currentTime; el.__seg.pausedAt = now(); } });
      el.addEventListener('emptied', () => close(el, 'emptied'));
      el.addEventListener('abort', () => close(el, 'abort'));
    }
    return origPlay.call(this);
  };
  // a src change on a paused, unfinished element = the line was dropped
  const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
  Object.defineProperty(HTMLMediaElement.prototype, 'src', { configurable: true, get() { return desc.get.call(this); }, set(v) { if (this.__seg && this.__seg.end == null) close(this, 'replaced'); desc.set.call(this, v); } });
  V.liveNow = () => live.size;
  V.closeOpen = (reason) => { for (const s of [...live]) { s.end = now(); s.reason = reason; live.delete(s); } };
  // ---- scripted recogniser
  class FakeSR {
    constructor() { this.lang = 'en-IN'; }
    start() {
      V.srStarts.push({ t: now(), speaking: live.size > 0 });
      const mode = V.opts.srMode;
      if (mode === 'busy') { setTimeout(() => { this.onerror?.({ error: 'audio-capture' }); this.onend?.(); }, 50); return; }
      const d = mode === 'fast' ? 30 : V.opts.srDelay;
      this.t1 = setTimeout(() => this.onspeechstart?.(), d);
      this.t2 = setTimeout(() => {
        const r = [{ transcript: V.opts.answer, confidence: 0.9 }]; r.isFinal = true;
        const results = [r]; this.onresult?.({ results, resultIndex: 0 });
      }, d + 400);
    }
    stop() { this.abort(); }
    abort() { clearTimeout(this.t1); clearTimeout(this.t2); }
  }
  window.SpeechRecognition = FakeSR; window.webkitSpeechRecognition = FakeSR;
  // ---- a silent mic (no fake beep tone feeding the VAD)
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => { const c = new AudioContext(); const d = c.createMediaStreamDestination(); const o = c.createOscillator(); const g = c.createGain(); g.gain.value = 0; o.connect(g).connect(d); o.start(); return d.stream; };
  // ---- network events, by wrapping fetch
  const realFetch = window.fetch.bind(window);
  V.net = { offlineUntil: 0, slowVoiceMs: 0, tts: 'pass' };
  window.fetch = async (input, init) => {
    const url = String(input && input.url || input);
    if (now() < V.net.offlineUntil) throw new TypeError('Failed to fetch (sim offline)');
    if (V.net.slowVoiceMs && url.includes('/voice/') && !url.endsWith('manifest.json')) await new Promise((r) => setTimeout(r, V.net.slowVoiceMs));
    if (url.includes('/api/tts') && V.net.tts === '402') return new Response('{"error":"payment required"}', { status: 402, headers: { 'Content-Type': 'application/json' } });
    if (url.includes('/api/tts') && V.net.tts === 'hang') return new Promise(() => {});
    return realFetch(input, init);
  };
  V.setHidden = (h) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') }); Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); };
  // the system pausing Tara (Android audio focus / a call)
  V.systemPause = () => { for (const el of document.querySelectorAll('audio')) el.pause(); for (const s of live) { s.sysPaused = true; } V._els?.forEach((el) => { try { el.pause(); } catch {} }); };
  const origAudio = window.Audio;
  V._els = [];
  window.Audio = function (...a) { const el = new origAudio(...a); V._els.push(el); return el; };
  window.Audio.prototype = origAudio.prototype;
})();`;

// ---------------------------------------------------------------- the random sequences (in page)
const SEQUENCES = (seqs) => `(async () => {
  const V = window.__vsim;
  const Vx = await import('/voice.js');
  const { cloud } = await import('/cloud-voice.js');
  const { planClips } = await import('/lib/voiceclip.js');
  const M = await cloud.manifest();
  const D = await (await fetch('/lines.json')).json();
  const flat = (o) => (typeof o === 'string' ? [o] : Array.isArray(o) ? o.flatMap(flat) : o && typeof o === 'object' ? Object.values(o).flatMap(flat) : []);
  const langs = Object.keys(D.langs).filter((l) => M.clips[l] && (!${JSON.stringify(ONLY)} || l === ${JSON.stringify(ONLY)}));
  const rnd = (n) => Math.floor(Math.random() * n);
  const pick = (a) => a[rnd(a.length)];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const EVENTS = ['timer', 'fastAnswer', 'netDrop', 'slow3g', 'hide', 'langSwitch', 'call', 'sarvam402', 'sarvamTimeout', 'alarm', 'none'];
  const out = { lines: 0, speakCalls: [], events: {} };
  const speak = (text, code, opts = {}) => {
    const rec = { t: performance.now(), text, code, urgent: Boolean(opts.urgent), first: null, segIdx: V.segs.length };
    out.speakCalls.push(rec);
    if (opts.urgent) V.preemptAt.push(rec.t);
    return Vx.speak(text, code, opts).then((r) => { rec.done = performance.now(); rec.r = r && { mode: r.mode, source: r.source, skipped: r.skipped }; return r; });
  };
  for (const lang of langs) {
    const code = D.langs[lang].code;
    const L = D.lines[lang];
    const qs = flat(D.questions[lang]).filter((q) => !/\\{/.test(q) && planClips(q, (k) => M.clips[lang][k]));
    const acks = flat(L.ack).filter((q) => planClips(q, (k) => M.clips[lang][k]));
    const other = Object.keys(D.langs).filter((x) => x !== lang && M.clips[x]);
    for (let s = 0; s < ${seqs}; s++) {
      const ev = EVENTS[(s + langs.indexOf(lang)) % EVENTS.length];
      out.events[ev] = (out.events[ev] || 0) + 1;
      V.opts.srMode = ev === 'fastAnswer' ? 'fast' : 'answer';
      V.opts.srDelay = 300 + rnd(1500);
      const q = pick(qs);
      const at = 250 + rnd(900); // the event lands this far into the line
      let side = null;
      const inject = sleep(at).then(async () => {
        if (ev === 'timer') side = speak(pick(qs), code); // a check-in timer fires mid-line
        else if (ev === 'langSwitch') { const l2 = pick(other); side = speak(pick(flat(D.questions[l2]).filter((x) => !/\\{/.test(x))), D.langs[l2].code); }
        else if (ev === 'netDrop') V.net.offlineUntil = performance.now() + 2000;
        else if (ev === 'hide') { V.setHidden(true); await sleep(1200); V.setHidden(false); }
        else if (ev === 'call') { V.systemPause(); V.opts.srMode = 'busy'; await sleep(1500); V.opts.srMode = 'answer'; }
        else if (ev === 'alarm') side = speak(D.demoName[lang] + ' ' + D.langs[lang].honorific + '! ' + D.ui[lang].sayOk, code, { urgent: true });
      });
      if (ev === 'slow3g') V.net.slowVoiceMs = 1500 + rnd(700);
      if (ev === 'sarvam402' || ev === 'sarvamTimeout') {
        V.net.tts = ev === 'sarvam402' ? '402' : 'hang';
        await speak(L.tripStart.replace('{name}', 'Zorawar' + s), code); // no clip: live -> browser voice
        V.net.tts = 'pass';
      }
      await speak(q, code);
      await inject;
      if (side) await side;
      V.net.slowVoiceMs = 0;
      try { await Vx.listen({ lang: code, maxWaitMs: 2500, silenceMs: 600 }); } catch {}
      await speak(pick(acks), code);
      out.lines++;
    }
  }
  return out;
})()`;

async function chrome(port) {
  if (await fetch(`http://127.0.0.1:${port}/json/version`).then(() => true, () => false)) throw new Error(`port ${port} busy`);
  const proc = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'jr-vsim-'))}`, '--no-first-run', '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 60 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch { /* starting */ } }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  let id = 0; const pend = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, timeout: 900000 });
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 500));
    return r.result?.result?.value;
  };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENT });
  return { send, ev, close: () => { try { ws.close(); } catch { /* closed */ } proc.kill(); } };
}

// segments -> verdicts
const SEG_JS = `(() => { const V = window.__vsim; V.closeOpen('end-of-run'); return { segs: V.segs, srStarts: V.srStarts, overlaps: V.overlaps, preemptAt: V.preemptAt }; })()`;
function judge({ segs, srStarts, overlaps, preemptAt }, speakCalls = []) {
  const res = { clips: 0, full: 0, cut: 0, preempted: 0, overlaps, listenEarly: 0, listens: srStarts.length, cuts: [] };
  const done = segs.filter((s) => s.end != null && s.reason !== 'end-of-run');
  for (const s of done) {
    res.clips++;
    const left = s.dur != null && s.at != null ? s.dur - s.at : 0;
    if (s.reason === 'ended' || left <= 0.05) { res.full++; continue; }
    if (preemptAt.some((t) => t <= s.end + 5 && t >= s.start - 5)) { res.preempted++; continue; }
    res.cut++;
    if (res.cuts.length < 12) res.cuts.push({ reason: s.reason, playedS: +(s.at || 0).toFixed(2), durS: +(s.dur || 0).toFixed(2), paused: s.paused || 0, resumed: s.resumed || 0 });
  }
  // the recogniser started while a clip played, or < 200 ms after one ended
  for (const r of srStarts) {
    const during = done.some((s) => r.t > s.start && r.t < s.end - 5) || r.speaking;
    const lastEnd = Math.max(-Infinity, ...done.filter((s) => s.end <= r.t + 1).map((s) => s.end));
    if (during || r.t - lastEnd < 200) res.listenEarly++;
  }
  // time to first audio: speak() call -> the first clip of that line playing
  const firsts = [];
  for (const c of speakCalls) {
    if (c.r?.source !== 'clip') continue;
    const s = segs.slice(c.segIdx).find((x) => x.start >= c.t);
    if (s && c.done && s.start <= c.done) firsts.push(s.start - c.t);
  }
  firsts.sort((a, b) => a - b);
  const q = (p) => (firsts.length ? Math.round(firsts[Math.min(firsts.length - 1, Math.floor(p * firsts.length))]) : null);
  res.firstAudioMs = { n: firsts.length, p50: q(0.5), p95: q(0.95), max: firsts.length ? Math.round(firsts[firsts.length - 1]) : null };
  return res;
}

async function runDemo(port) {
  const c = await chrome(port);
  try {
    await c.send('Page.navigate', { url: `${BASE}/?demo=1` });
    for (let i = 0; i < 40; i++) { await sleep(250); if (await c.ev(`document.readyState === 'complete' && Boolean(document.getElementById('demoDriverBtn')) && !document.getElementById('demoDriverBtn').disabled`)) break; }
    await sleep(1500);
    const clicked = await c.ev(`(() => { const b = document.getElementById('demoDriverBtn'); b && b.click(); return Boolean(b); })()`);
    if (!clicked) throw new Error('demo button not found');
    if (process.env.VSIM_DEBUG) { await sleep(8000); console.error(await c.ev(`JSON.stringify({ cap: document.getElementById('caption')?.textContent, segs: window.__vsim.segs.length, sr: window.__vsim.srStarts.length, screen: [...document.querySelectorAll('section')].filter(s => !s.hidden).map(s => s.id) })`)); }
    await sleep(Number(process.env.VSIM_DEMO_MS || 125_000));
    const raw = await c.ev(SEG_JS);
    return judge(raw);
  } finally { c.close(); }
}

async function runSequences(port) {
  const c = await chrome(port);
  try {
    await c.send('Page.navigate', { url: `${BASE}/eval.html` });
    await sleep(2000);
    const out = await c.ev(SEQUENCES(SEQS));
    const raw = await c.ev(SEG_JS);
    return { ...judge(raw, out.speakCalls), sequences: out.lines, events: out.events, skippedLines: out.speakCalls.filter((x) => x.r?.skipped).length, fallbackLines: out.speakCalls.filter((x) => x.r == null || x.r.mode !== 'sarvam').length };
  } finally { c.close(); }
}

// --merge <dir>: sum the per-language / demo runs written with --out <dir>/sim-*.json
if (process.argv.includes('--merge')) {
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = arg('merge');
  const runs = readdirSync(dir).filter((f) => /^sim-.*\.json$/.test(f)).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
  const parts = runs.flatMap((r) => [r.demo && { ...r.demo, kind: 'demo' }, r.random && { ...r.random, kind: r.label }].filter(Boolean));
  const sum = (k) => parts.reduce((a, p) => a + (p[k] || 0), 0);
  const total = { clips: sum('clips'), full: sum('full'), cut: sum('cut'), preempted: sum('preempted'), overlaps: sum('overlaps'), listenEarly: sum('listenEarly'), listens: sum('listens') };
  total.cutRate = total.clips ? +(total.cut / total.clips).toFixed(4) : 0;
  const fa = parts.filter((p) => p.firstAudioMs?.n);
  const merged = { label: LABEL, date: new Date().toISOString(), seqsPerLang: runs.find((r) => r.random)?.seqsPerLang || SEQS, total,
    firstAudioMs: { p50max: Math.max(...fa.map((p) => p.firstAudioMs.p50)), p95max: Math.max(...fa.map((p) => p.firstAudioMs.p95)), max: Math.max(...fa.map((p) => p.firstAudioMs.max)) },
    parts: parts.map((p) => ({ kind: p.kind, clips: p.clips, full: p.full, cut: p.cut, preempted: p.preempted, overlaps: p.overlaps, listenEarly: p.listenEarly, listens: p.listens, firstAudioMs: p.firstAudioMs, events: p.events, cuts: p.cuts })) };
  console.log(JSON.stringify(merged.total));
  if (OUT) writeFileSync(OUT, JSON.stringify(merged, null, 1) + '\n');
  process.exit(0);
}

const port0 = 9600 + Math.floor(Math.random() * 300) * 2;
const result = { label: LABEL, url: BASE, date: new Date().toISOString(), seqsPerLang: SEQS };
if (DEMO) result.demo = await runDemo(port0);
if (!SEQ_ONLY) result.random = await runSequences(port0 + 1);
const all = [result.demo, result.random].filter(Boolean);
result.total = { clips: all.reduce((a, r) => a + r.clips, 0), full: all.reduce((a, r) => a + r.full, 0), cut: all.reduce((a, r) => a + r.cut, 0), preempted: all.reduce((a, r) => a + r.preempted, 0), overlaps: all.reduce((a, r) => a + r.overlaps, 0), listenEarly: all.reduce((a, r) => a + r.listenEarly, 0) };
result.total.cutRate = result.total.clips ? +(result.total.cut / result.total.clips).toFixed(4) : 0;
console.log(JSON.stringify(result, null, 1));
if (OUT) writeFileSync(OUT, JSON.stringify(result, null, 1) + '\n');
