// Synthetic cab-noise fixtures and the browser capture chain, simulated in node. Shared by
// scripts/noise-eval.mjs (the evidence) and tests/vad.test.js (silence-must-escalate regressions).
// Everything here is generated in code: no recordings, no downloads.
import { bandsFromPower } from '../public/lib/vad.js';

export const SR = 16000, N = 512, HOP = 480; // 32 ms FFT, a frame every 30 ms
// ---------- seeded randomness ----------
export function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }

// ---------- noise ----------
export function brown(n, r) { const o = new Float64Array(n); let l = 0; for (let i = 0; i < n; i++) { l = (l + 0.02 * (r() * 2 - 1)) / 1.02; o[i] = l * 3.5; } return o; }
export function pink(n, r) { // Paul Kellet's filter
  const o = new Float64Array(n); let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < n; i++) { const w = r() * 2 - 1; b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898; o[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926; }
  return o;
}
export function hum(n, r, base, harm = [1, 2, 3, 4, 6]) {
  const o = new Float64Array(n), ph = harm.map(() => r() * 6.28);
  for (let i = 0; i < n; i++) { const f = base * (1 + 0.04 * Math.sin((2 * Math.PI * 0.2 * i) / SR)); for (let h = 0; h < harm.length; h++) { ph[h] += (2 * Math.PI * f * harm[h]) / SR; o[i] += Math.sin(ph[h]) / (h + 1); } }
  return o;
}
export const add = (a, b, g = 1) => { for (let i = 0; i < a.length; i++) a[i] += g * b[i]; return a; };
export const rmsOf = (x) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);
export const norm = (x, level) => { const k = level / (rmsOf(x) || 1); for (let i = 0; i < x.length; i++) x[i] *= k; return x; };

export const NOISES = {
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
export function highpass(x, fc = 120, Q = 0.707) { // RBJ biquad, same as BiquadFilterNode 'highpass'
  const w = (2 * Math.PI * fc) / SR, al = Math.sin(w) / (2 * Q), c = Math.cos(w), a0 = 1 + al;
  const b0 = (1 + c) / 2 / a0, b1 = -(1 + c) / a0, b2 = b0, a1 = (-2 * c) / a0, a2 = (1 - al) / a0;
  const y = new Float64Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}
const WIN = Float64Array.from({ length: N }, (_, n) => 0.42 - 0.5 * Math.cos((2 * Math.PI * n) / N) + 0.08 * Math.cos((4 * Math.PI * n) / N));
const WSS = WIN.reduce((a, w) => a + w * w, 0);
export function fftPower(seg) { // radix-2, returns |X_k|^2 for k = 0..N/2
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
export function toFrames(x) {
  const hp = highpass(x), out = [];
  for (let end = N; end <= x.length; end += HOP) {
    let s = 0, sr = 0;
    for (let i = end - N; i < end; i++) { s += hp[i] ** 2; sr += x[i] ** 2; }
    const { voiceBand, outBand, tonal, peakHz } = bandsFromPower(fftPower(x.subarray(end - N, end)), N, SR, WSS);
    out.push({ t: (end / SR) * 1000, rms: Math.sqrt(s / N), rawRms: Math.sqrt(sr / N), voiceBand, outBand, tonal, peakHz });
  }
  return out;
}
