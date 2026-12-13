#!/usr/bin/env node
// Evidence for lib/vad.js on SYNTHETIC noise fixtures (not field recordings).
//
//   node scripts/noise-eval.mjs [speechDir]
//
// Speech: real synthetic speech rendered with macOS `say` (en-IN Rishi, hi-IN Lekha) to 16 kHz WAV
// in speechDir (default: $TMPDIR/jr-noise). Without `say`, voiced bursts (glottal pulse train
// through vowel formants, varying pitch) are used, and the JSON says so.
// Noise (all generated here, seeded): engine idle, highway, horn bursts, rain (pink-noise bursts),
// dhaba music (tones + percussion). Mixed at 0, 5, 10, 15 dB SNR (active speech level vs noise).
// The browser chain is simulated exactly: 120 Hz high-pass for rms, Blackman FFT -> lib/vad.js
// bandsFromPower for voiceBand/outBand, one frame every 30 ms. Then lib/vad.js assessReply runs on
// it, and so does the previous detector (lib/signals.js on full-band rms) for comparison.
// Writes public/noise-eval.json. Every number in it is computed by this script.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assessReply, bandsFromPower, VAD } from '../public/lib/vad.js';
import { noiseFloor, voiceThreshold, voiceOnset } from '../public/lib/signals.js';

const SR = 16000, N = 512, HOP = 480; // 32 ms FFT, a frame every 30 ms
const SNRS = [0, 5, 10, 15];
const SEEDS = [1, 2, 3];
const QUESTION_END_MS = 4000; // 4 s of cab before the reply window opens
const HIT_EARLY_MS = 250, HIT_LATE_MS = 500; // a detection counts if the onset lands in this band

// ---------- seeded randomness ----------
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }

// ---------- speech ----------
const PHRASES = [
  ['Rishi', 'en', 'I ate dal and roti at the dhaba'],
  ['Rishi', 'en', 'I can see a lot of trucks on the road'],
  ['Rishi', 'en', 'Yes, I am fine'],
  ['Rishi', 'en', 'My favourite song is an old Kishore Kumar song'],
  ['Lekha', 'hi', 'शर्मा ढाबे पे दाल रोटी खाई'],
  ['Lekha', 'hi', 'हाँ भाई, सब ठीक है'],
  ['Lekha', 'hi', 'सड़क पर बहुत ट्रक हैं'],
  ['Lekha', 'hi', 'मेरा फ़ेवरेट गाना पुराना है'],
];

function readWav(file) {
  const b = fs.readFileSync(file);
  let p = 12, fmt = null;
  while (p < b.length - 8) {
    const id = b.toString('ascii', p, p + 4), len = b.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = { ch: b.readUInt16LE(p + 10), sr: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    if (id === 'data') {
      if (!fmt || fmt.bits !== 16 || fmt.ch !== 1 || fmt.sr !== SR) throw new Error('want 16-bit mono 16 kHz');
      const out = new Float64Array(len / 2);
      for (let i = 0; i < out.length; i++) out[i] = b.readInt16LE(p + 8 + i * 2) / 32768;
      return out;
    }
    p += 8 + len + (len & 1);
  }
  throw new Error('no data chunk');
}

function sayPhrases(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return PHRASES.map(([voice, lang, text], i) => {
    const f = path.join(dir, `utt${i}-${lang}.wav`);
    if (!fs.existsSync(f)) execFileSync('say', ['-v', voice, '-o', f, '--file-format=WAVE', '--data-format=LEI16@16000', text]);
    return { id: `say-${voice}-${i}`, lang, text, x: trimSilence(readWav(f)) };
  });
}

// synthetic voiced bursts: syllables of a glottal pulse train through two vowel formants
function syntheticSpeech() {
  const out = [];
  for (let u = 0; u < 8; u++) {
    const r = rng(100 + u), syl = 3 + Math.floor(r() * 5);
    const parts = [];
    for (let s = 0; s < syl; s++) {
      const len = Math.floor(SR * (0.12 + r() * 0.18)), f0 = 100 + r() * 60, F1 = 300 + r() * 500, F2 = 900 + r() * 1400;
      const x = new Float64Array(len + Math.floor(SR * (0.03 + r() * 0.08)));
      const res = (F, bw) => { const R = Math.exp(-Math.PI * bw / SR), c = 2 * R * Math.cos(2 * Math.PI * F / SR); let y1 = 0, y2 = 0; return (v) => { const y = v + c * y1 - R * R * y2; y2 = y1; y1 = y; return y; }; };
      const a = res(F1, 80), b = res(F2, 120);
      let ph = 0;
      for (let i = 0; i < len; i++) { ph += (f0 * (1 + 0.1 * Math.sin(i / 900))) / SR; const pulse = ph >= 1 ? (ph -= 1, 1) : 0; const env = Math.sin((Math.PI * i) / len); x[i] = 0.02 * env * (a(pulse) + 0.5 * b(pulse)); }
      parts.push(x);
    }
    const tot = parts.reduce((a, p) => a + p.length, 0), x = new Float64Array(tot);
    let o = 0; for (const p of parts) { x.set(p, o); o += p.length; }
    out.push({ id: `synthetic-voiced-${u}`, lang: '-', text: `${syl} voiced syllables`, x });
  }
  return out;
}

function trimSilence(x) {
  const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0), thr = peak * 0.01;
  let a = 0, b = x.length - 1;
  while (a < b && Math.abs(x[a]) < thr) a++;
  while (b > a && Math.abs(x[b]) < thr) b--;
  return x.slice(Math.max(0, a - 160), b + 160);
}

// active speech level: power over 10 ms blocks within 30 dB of the loudest block
function activePower(x) {
  const B = 160, p = [];
  for (let i = 0; i + B <= x.length; i += B) { let s = 0; for (let k = 0; k < B; k++) s += x[i + k] ** 2; p.push(s / B); }
  const max = Math.max(...p), act = p.filter((v) => v > max / 1000);
  return act.reduce((a, v) => a + v, 0) / act.length;
}
// ground-truth onset: first 10 ms block within 30 dB of the loudest
function trueOnsetSamples(x) {
  const B = 160, p = [];
  for (let i = 0; i + B <= x.length; i += B) { let s = 0; for (let k = 0; k < B; k++) s += x[i + k] ** 2; p.push(s / B); }
  const max = Math.max(...p);
  return p.findIndex((v) => v > max / 1000) * B;
}

// ---------- noise ----------
function brown(n, r) { const o = new Float64Array(n); let l = 0; for (let i = 0; i < n; i++) { l = (l + 0.02 * (r() * 2 - 1)) / 1.02; o[i] = l * 3.5; } return o; }
function pink(n, r) { // Paul Kellet's filter
  const o = new Float64Array(n); let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < n; i++) { const w = r() * 2 - 1; b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898; o[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926; }
  return o;
}
function hum(n, r, base, harm = [1, 2, 3, 4, 6]) {
  const o = new Float64Array(n), ph = harm.map(() => r() * 6.28);
  for (let i = 0; i < n; i++) { const f = base * (1 + 0.04 * Math.sin((2 * Math.PI * 0.2 * i) / SR)); for (let h = 0; h < harm.length; h++) { ph[h] += (2 * Math.PI * f * harm[h]) / SR; o[i] += Math.sin(ph[h]) / (h + 1); } }
  return o;
}
const add = (a, b, g = 1) => { for (let i = 0; i < a.length; i++) a[i] += g * b[i]; return a; };
const rmsOf = (x) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);
const norm = (x, level) => { const k = level / (rmsOf(x) || 1); for (let i = 0; i < x.length; i++) x[i] *= k; return x; };

const NOISES = {
  'engine idle': (n, r) => add(norm(hum(n, r, 42), 1), norm(brown(n, r), 0.5)),
  highway: (n, r) => add(add(norm(brown(n, r), 1), norm(pink(n, r), 0.6)), norm(hum(n, r, 70, [1, 2, 3]), 0.4)),
  'horn bursts': (n, r) => {
    const bg = add(norm(brown(n, r), 1), norm(pink(n, r), 0.4));
    const horn = new Float64Array(n);
    for (let s = Math.floor(SR * (0.5 + r() * 1.5)); s < n; s += Math.floor(SR * (1.5 + r() * 2.5))) {
      const len = Math.floor(SR * (0.25 + r() * 0.7));
      for (let i = 0; i < len && s + i < n; i++) { const t = i / SR, env = Math.min(1, i / 160, (len - i) / 160); horn[s + i] = env * (Math.sign(Math.sin(2 * Math.PI * 420 * t)) + Math.sign(Math.sin(2 * Math.PI * 520 * t))) * 0.5; }
    }
    return add(bg, norm(horn, 1.6)); // horn well above the road when it sounds
  },
  'rain (pink bursts)': (n, r) => {
    const p = pink(n, r), env = new Float64Array(n);
    let g = 0.3;
    for (let i = 0; i < n; i++) { if (i % 800 === 0) g = 0.2 + r() * (r() < 0.2 ? 1.5 : 0.6); env[i] = g; }
    for (let i = 1; i < n; i++) env[i] = env[i - 1] + (env[i] - env[i - 1]) * 0.002;
    for (let i = 0; i < n; i++) p[i] *= env[i];
    return add(norm(p, 1), norm(hum(n, r, 42), 0.4));
  },
  'dhaba music': (n, r) => {
    const o = new Float64Array(n), scale = [220, 247, 277, 294, 330, 370, 392, 440];
    let note = scale[0], ph = 0, ph2 = 0;
    for (let i = 0; i < n; i++) {
      if (i % Math.floor(SR * 0.4) === 0) note = scale[Math.floor(r() * scale.length)];
      ph += (2 * Math.PI * note) / SR; ph2 += (2 * Math.PI * 110) / SR;
      o[i] = 0.5 * Math.sin(ph) + 0.25 * Math.sin(2 * ph) + 0.12 * Math.sin(3 * ph) + 0.3 * Math.sin(ph2);
    }
    const perc = new Float64Array(n), beat = Math.floor(SR * 0.25);
    for (let s = 0; s < n; s += beat) { const amp = (s / beat) % 2 ? 0.5 : 1; for (let i = 0; i < 1600 && s + i < n; i++) perc[s + i] = amp * (r() * 2 - 1) * Math.exp(-i / 300); }
    return add(add(norm(o, 1), norm(perc, 0.8)), norm(brown(n, r), 0.4));
  },
};

// ---------- the browser chain, simulated ----------
function highpass(x, fc = 120, Q = 0.707) { // RBJ biquad, same as BiquadFilterNode 'highpass'
  const w = (2 * Math.PI * fc) / SR, al = Math.sin(w) / (2 * Q), c = Math.cos(w), a0 = 1 + al;
  const b0 = (1 + c) / 2 / a0, b1 = -(1 + c) / a0, b2 = b0, a1 = (-2 * c) / a0, a2 = (1 - al) / a0;
  const y = new Float64Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}
const WIN = Float64Array.from({ length: N }, (_, n) => 0.42 - 0.5 * Math.cos((2 * Math.PI * n) / N) + 0.08 * Math.cos((4 * Math.PI * n) / N));
const WSS = WIN.reduce((a, w) => a + w * w, 0);
function fftPower(seg) { // radix-2, returns |X_k|^2 for k = 0..N/2
  const re = Float64Array.from(seg, (v, i) => v * WIN[i]), im = new Float64Array(N);
  for (let i = 1, j = 0; i < N; i++) { let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < N; i += len) for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(ang * k), wi = Math.sin(ang * k), a = i + k, b = a + len / 2;
      const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    }
  }
  const p = new Float64Array(N / 2 + 1);
  for (let k = 0; k <= N / 2; k++) p[k] = re[k] ** 2 + im[k] ** 2;
  return p;
}
function toFrames(x) {
  const hp = highpass(x), out = [];
  for (let end = N; end <= x.length; end += HOP) {
    let s = 0, sr = 0;
    for (let i = end - N; i < end; i++) { s += hp[i] ** 2; sr += x[i] ** 2; }
    const { voiceBand, outBand, tonal, peakHz } = bandsFromPower(fftPower(x.subarray(end - N, end)), N, SR, WSS);
    out.push({ t: (end / SR) * 1000, rms: Math.sqrt(s / N), rawRms: Math.sqrt(sr / N), voiceBand, outBand, tonal, peakHz });
  }
  return out;
}

// previous detector: full-band rms, no high-pass, signals.js floor + threshold + 150 ms run
function oldOnset(frames) {
  const f = frames.map((x) => ({ t: x.t, rms: x.rawRms }));
  const ambient = f.filter((x) => x.t < QUESTION_END_MS);
  return voiceOnset(f, voiceThreshold(noiseFloor(ambient), ambient), { from: QUESTION_END_MS, minRunMs: 150 });
}

// ---------- run ----------
const speechDir = process.argv[2] || path.join(os.tmpdir(), 'jr-noise');
let speech, speechSource;
try { speech = sayPhrases(speechDir); speechSource = 'macOS `say` text-to-speech (en-IN Rishi, hi-IN Lekha), 16 kHz'; }
catch (e) { speech = syntheticSpeech(); speechSource = `synthetic voiced bursts (say unavailable: ${e.message.slice(0, 60)})`; }

const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const p90 = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(0.9 * s.length))]; };
const r1 = (n) => (n == null ? null : Math.round(n * 10) / 10);
const pctOf = (k, n) => (n ? Math.round((1000 * k) / n) / 10 : null);

const rows = [];
const bySnr = {};
const byNoise = {};
for (const snr of SNRS) bySnr[snr] = { trials: 0, hits: 0, errs: [], oldHits: 0, oldErrs: [], snrMeasured: [] };
for (const nn of Object.keys(NOISES)) { byNoise[nn] = {}; for (const snr of SNRS) byNoise[nn][snr] = { trials: 0, hits: 0, oldHits: 0 }; }

for (const [noiseName, gen] of Object.entries(NOISES)) {
  for (const seed of SEEDS) {
    speech.forEach((utt, ui) => {
      const r = rng(seed * 1000 + ui * 17 + noiseName.length);
      const latencyMs = 300 + Math.floor(r() * 1200);
      const start = Math.floor(((QUESTION_END_MS + latencyMs) / 1000) * SR);
      const total = start + utt.x.length + SR;
      const noise = norm(gen(total, r), 0.05);
      const truth = ((start + trueOnsetSamples(utt.x)) / SR) * 1000;
      const pn = rmsOf(noise) ** 2, ps = activePower(utt.x);
      for (const snr of SNRS) {
        const g = Math.sqrt((pn * 10 ** (snr / 10)) / ps);
        const mix = Float64Array.from(noise);
        for (let i = 0; i < utt.x.length; i++) mix[start + i] += g * utt.x[i];
        const peak = mix.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
        if (peak > 0.9) for (let i = 0; i < mix.length; i++) mix[i] *= 0.9 / peak;
        const frames = toFrames(mix);
        const a = assessReply(frames, { questionEnd: QUESTION_END_MS, start: QUESTION_END_MS, end: frames[frames.length - 1].t });
        const err = a.onset == null ? null : a.onset - truth;
        const hit = err != null && err >= -HIT_EARLY_MS && err <= HIT_LATE_MS;
        const o = oldOnset(frames);
        const oerr = o == null ? null : o - truth;
        const ohit = oerr != null && oerr >= -HIT_EARLY_MS && oerr <= HIT_LATE_MS;
        const B = bySnr[snr];
        B.trials++; if (hit) { B.hits++; B.errs.push(Math.abs(err)); } if (ohit) { B.oldHits++; B.oldErrs.push(Math.abs(oerr)); }
        if (a.snrDb != null) B.snrMeasured.push(a.snrDb);
        const C = byNoise[noiseName][snr]; C.trials++; if (hit) C.hits++; if (ohit) C.oldHits++;
        rows.push({ noise: noiseName, seed, utt: utt.id, snr, hit, err: err == null ? null : Math.round(err), snrDb: a.snrDb });
      }
    });
  }
}

// noise-only: 12 s per fixture, reply window 4..12 s, any accepted voice = a false trigger
const NOISE_ONLY_SEEDS = [11, 12, 13, 14, 15, 16, 17, 18];
const fa = {};
let faTotal = 0, faFix = 0, oldFaFix = 0, windowMin = 0, faSegs = 0;
for (const [noiseName, gen] of Object.entries(NOISES)) {
  fa[noiseName] = { fixtures: 0, triggered: 0, oldTriggered: 0, segmentsPerMin: 0, rejected: { transient: 0, shape: 0, tonal: 0 } };
  let segs = 0;
  for (const seed of NOISE_ONLY_SEEDS) {
    const x = norm(gen(12 * SR, rng(seed * 7919 + noiseName.length)), 0.05);
    const frames = toFrames(x);
    const end = frames[frames.length - 1].t;
    const a = assessReply(frames, { questionEnd: QUESTION_END_MS, start: QUESTION_END_MS, end });
    const acc = a.segments.filter((s) => !s.reject);
    for (const s of a.segments) if (s.reject) fa[noiseName].rejected[s.reject]++;
    const trig = acc.length > 0;
    const otrig = oldOnset(frames) != null;
    fa[noiseName].fixtures++; if (trig) fa[noiseName].triggered++; if (otrig) fa[noiseName].oldTriggered++;
    segs += acc.length;
    faFix++; if (trig) faTotal++; if (otrig) oldFaFix++;
    windowMin += (end - QUESTION_END_MS) / 60000;
    faSegs += acc.length;
  }
  fa[noiseName].segmentsPerMin = r1(segs / (NOISE_ONLY_SEEDS.length * 8 / 60));
  fa[noiseName].falseTriggerRate = pctOf(fa[noiseName].triggered, fa[noiseName].fixtures);
  fa[noiseName].oldFalseTriggerRate = pctOf(fa[noiseName].oldTriggered, fa[noiseName].fixtures);
}

const out = {
  label: 'synthetic noise fixtures',
  honesty: 'Speech is synthetic text-to-speech and every noise is generated in code; these are not field recordings from a truck cab. Levels are dBFS relative values, not calibrated SPL.',
  generatedAt: new Date().toISOString(),
  script: 'scripts/noise-eval.mjs',
  speechSource,
  utterances: speech.length,
  noises: Object.keys(NOISES),
  seeds: SEEDS.length,
  chain: { sampleRate: SR, fftSize: N, hopMs: (HOP / SR) * 1000, highPassHz: 120, voiceBandHz: [300, 3400] },
  vad: { onDb: VAD.onDb, transientMs: VAD.transientMs, shapeMarginDb: VAD.shapeMarginDb, steadyMax: VAD.steadyMax, floorWindowMs: VAD.windowMs, floorPercentile: VAD.floorPct, noisySnrDb: VAD.noisySnrDb },
  previousDetector: 'the app before this change: full-band RMS, no high-pass, threshold max(2.2x floor, 95th-percentile ambient x 1.2), 150 ms run (lib/signals.js)',
  hitRule: `onset within ${HIT_EARLY_MS} ms before to ${HIT_LATE_MS} ms after the true speech start`,
  snrDefinition: 'active speech level (10 ms blocks within 30 dB of the loudest) vs mean noise power, full band, before the high-pass',
  bySnr: SNRS.map((snr) => {
    const B = bySnr[snr];
    return {
      snrDb: snr, trials: B.trials,
      detectionRate: pctOf(B.hits, B.trials),
      onsetErrorMs: { median: median(B.errs) == null ? null : Math.round(median(B.errs)), p90: p90(B.errs) == null ? null : Math.round(p90(B.errs)) },
      measuredReplySnrDbMedian: r1(median(B.snrMeasured)),
      previousDetector: { detectionRate: pctOf(B.oldHits, B.trials), onsetErrorMsMedian: median(B.oldErrs) == null ? null : Math.round(median(B.oldErrs)) },
    };
  }),
  byNoise: Object.fromEntries(Object.entries(byNoise).map(([k, v]) => [k, Object.fromEntries(SNRS.map((s) => [s, { detectionRate: pctOf(v[s].hits, v[s].trials), previousDetector: pctOf(v[s].oldHits, v[s].trials), trials: v[s].trials }]))])),
  falseTriggers: {
    fixtures: faFix, windowSecEach: 8,
    rate: pctOf(faTotal, faFix),
    acceptedSegmentsPerMin: r1(faSegs / windowMin),
    previousDetectorRate: pctOf(oldFaFix, faFix),
    byNoise: fa,
  },
};
const dest = new URL('../public/noise-eval.json', import.meta.url);
fs.writeFileSync(dest, JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify({ bySnr: out.bySnr.map((b) => [b.snrDb, b.detectionRate, b.onsetErrorMs.median, b.onsetErrorMs.p90, b.measuredReplySnrDbMedian, b.previousDetector.detectionRate]), falseTriggers: [out.falseTriggers.rate, out.falseTriggers.previousDetectorRate, out.falseTriggers.acceptedSegmentsPerMin], fa: Object.fromEntries(Object.entries(fa).map(([k, v]) => [k, [v.falseTriggerRate, v.oldFalseTriggerRate, v.rejected]])) }, null, 0));
console.log('rows', rows.length, '->', dest.pathname);
