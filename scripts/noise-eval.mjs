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
import { assessReply, deadZoneEvidence, decideReply, trackFloor, VAD, DEAD_ZONE } from '../public/lib/vad.js';
import { SR, N, HOP, rng, NOISES, norm, rmsOf, toFrames } from './noise-fixtures.mjs';
import { noiseFloor, voiceThreshold, voiceOnset } from '../public/lib/signals.js';

const SNRS = [0, 5, 10, 15];
const SEEDS = [1, 2, 3];
const QUESTION_END_MS = 4000; // 4 s of cab before the reply window opens
const HIT_EARLY_MS = 250, HIT_LATE_MS = 500; // a detection counts if the onset lands in this band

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
for (const snr of SNRS) bySnr[snr] = { trials: 0, hits: 0, errs: [], oldHits: 0, oldErrs: [], snrMeasured: [], dzAnswered: 0 };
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
        const dz = deadZoneEvidence(frames, trackFloor(frames, QUESTION_END_MS), { from: QUESTION_END_MS, to: frames[frames.length - 1].t });
        if (dz.answered) bySnr[snr].dzAnswered++;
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
const NOISE_ONLY_SEEDS = Array.from({ length: 20 }, (_, i) => 11 + i);
const fa = {};
let faTotal = 0, faFix = 0, oldFaFix = 0, windowMin = 0, faSegs = 0;
for (const [noiseName, gen] of Object.entries(NOISES)) {
  fa[noiseName] = { fixtures: 0, triggered: 0, oldTriggered: 0, onlineAnswered: 0, deadZoneAnswered: 0, segmentsPerMin: 0, rejected: { transient: 0, shape: 0, tonal: 0 } };
  let segs = 0;
  for (const seed of NOISE_ONLY_SEEDS) {
    const x = norm(gen(12 * SR, rng(seed * 7919 + noiseName.length)), 0.05);
    const frames = toFrames(x);
    const end = frames[frames.length - 1].t;
    const a = assessReply(frames, { questionEnd: QUESTION_END_MS, start: QUESTION_END_MS, end });
    const acc = a.segments.filter((s) => !s.reject);
    for (const s of a.segments) if (s.reject) fa[noiseName].rejected[s.reject]++;
    const trig = acc.length > 0;
    // false ANSWER (the dangerous one: it would stop the alarm). Online: voice without words is never an answer.
    const ev = deadZoneEvidence(frames, trackFloor(frames, QUESTION_END_MS), { from: QUESTION_END_MS, to: end });
    if (decideReply({ words: 0, deadZone: false, evidence: ev }).kind !== 'silence') fa[noiseName].onlineAnswered++;
    if (decideReply({ words: 0, deadZone: true, evidence: ev }).kind !== 'silence') fa[noiseName].deadZoneAnswered++;
    const otrig = oldOnset(frames) != null;
    fa[noiseName].fixtures++; if (trig) fa[noiseName].triggered++; if (otrig) fa[noiseName].oldTriggered++;
    segs += acc.length;
    faFix++; if (trig) faTotal++; if (otrig) oldFaFix++;
    windowMin += (end - QUESTION_END_MS) / 60000;
    faSegs += acc.length;
  }
  fa[noiseName].segmentsPerMin = r1(segs / (NOISE_ONLY_SEEDS.length * 8 / 60));
  fa[noiseName].falseAnswerRateOnline = pctOf(fa[noiseName].onlineAnswered, fa[noiseName].fixtures);
  fa[noiseName].falseAnswerRateDeadZone = pctOf(fa[noiseName].deadZoneAnswered, fa[noiseName].fixtures);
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
      deadZoneAnswerRate: pctOf(B.dzAnswered, B.trials),
      previousDetector: { detectionRate: pctOf(B.oldHits, B.trials), onsetErrorMsMedian: median(B.oldErrs) == null ? null : Math.round(median(B.oldErrs)) },
    };
  }),
  byNoise: Object.fromEntries(Object.entries(byNoise).map(([k, v]) => [k, Object.fromEntries(SNRS.map((s) => [s, { detectionRate: pctOf(v[s].hits, v[s].trials), previousDetector: pctOf(v[s].oldHits, v[s].trials), trials: v[s].trials }]))])),
  falseAnswers: {
    meaning: 'a silent driver counted as answered (this would stop the alarm). Online the recogniser must hear words, so voice alone never answers. Dead zone (offline / speech service down): strict mic evidence decides.',
    deadZoneRule: { ...DEAD_ZONE },
    fixtures: Object.values(fa).reduce((a, v) => a + v.fixtures, 0),
    onlineRate: pctOf(Object.values(fa).reduce((a, v) => a + v.onlineAnswered, 0), Object.values(fa).reduce((a, v) => a + v.fixtures, 0)),
    deadZoneRate: pctOf(Object.values(fa).reduce((a, v) => a + v.deadZoneAnswered, 0), Object.values(fa).reduce((a, v) => a + v.fixtures, 0)),
    byNoise: Object.fromEntries(Object.entries(fa).map(([k, v]) => [k, { online: v.falseAnswerRateOnline, deadZone: v.falseAnswerRateDeadZone, fixtures: v.fixtures }])),
  },
  falseTriggers: {
    meaning: 'any accepted voice segment in a noise-only window (detection only; online this never answers, it only picks the yes/no re-ask)',
    fixtures: faFix, windowSecEach: 8,
    rate: pctOf(faTotal, faFix),
    acceptedSegmentsPerMin: r1(faSegs / windowMin),
    previousDetectorRate: pctOf(oldFaFix, faFix),
    byNoise: fa,
  },
};
const dest = new URL('../public/noise-eval.json', import.meta.url);
fs.writeFileSync(dest, JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify({ falseAnswers: out.falseAnswers.byNoise, dzAnswer: out.bySnr.map((b) => [b.snrDb, b.deadZoneAnswerRate]), bySnr: out.bySnr.map((b) => [b.snrDb, b.detectionRate, b.onsetErrorMs.median, b.onsetErrorMs.p90, b.measuredReplySnrDbMedian, b.previousDetector.detectionRate]), falseTriggers: [out.falseTriggers.rate, out.falseTriggers.previousDetectorRate, out.falseTriggers.acceptedSegmentsPerMin], fa: Object.fromEntries(Object.entries(fa).map(([k, v]) => [k, [v.falseTriggerRate, v.oldFalseTriggerRate, v.rejected]])) }, null, 0));
console.log('rows', rows.length, '->', dest.pathname);
