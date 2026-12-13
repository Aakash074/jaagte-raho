// Mic capture chain for a loud cab. ONE mic stream feeds both the listening-ring meter and the VAD.
//
//   mic ─┬─ high-pass 120 Hz (engine + road rumble) ─ analyser A ─> rms (time domain)
//        └─────────────────────────────────────────── analyser B ─> spectrum -> voiceBand / outBand
//
// Band levels come from analyser B's FFT (lib/vad.js bandsFromPower), as RMS-equivalent
// amplitudes, so every level is dBFS relative to the mic, not calibrated sound pressure.
// Also: the demo-only "add truck noise" generator (brown noise + 30-60 Hz engine hum + tyre hiss).

import { bandsFromPower, powerFromAnalyserDb, BLACKMAN_SUMSQ_PER_N } from './lib/vad.js';

// Constraints asked for where the browser supports them (unsupported keys are ignored).
export function micConstraints() {
  const sup = navigator.mediaDevices?.getSupportedConstraints?.() || {};
  const a = {};
  for (const k of ['echoCancellation', 'noiseSuppression']) if (sup[k] !== false) a[k] = true;
  // AGC off: in a loud room Chrome's AGC turns the shared OS mic gain DOWN, and the speech recogniser
  // (its own capture of the same mic) then needs him to shout. Our floor/onset maths are relative, so
  // they do not need AGC.
  if (sup.autoGainControl !== false) a.autoGainControl = false;
  return { audio: Object.keys(a).length ? a : true };
}

export function createChain(ctx, stream) {
  const src = ctx.createMediaStreamSource(stream);
  const input = ctx.createGain(); // the demo truck noise is also mixed in here (see truckNoise)
  src.connect(input);
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass'; hp.frequency.value = 120; hp.Q.value = 0.707;
  const a = ctx.createAnalyser();
  a.fftSize = 1024; a.smoothingTimeConstant = 0;
  const b = ctx.createAnalyser();
  b.fftSize = 1024; b.smoothingTimeConstant = 0;
  input.connect(hp).connect(a);
  input.connect(b);
  const td = new Float32Array(a.fftSize);
  const fd = new Float32Array(b.frequencyBinCount);
  const N = b.fftSize;
  const winSumSq = N * BLACKMAN_SUMSQ_PER_N;
  return {
    input,
    read() {
      a.getFloatTimeDomainData(td);
      let s = 0;
      for (let i = 0; i < td.length; i++) s += td[i] * td[i];
      b.getFloatFrequencyData(fd);
      // peakHz (strongest voice-band bin) feeds lib/vad.js's held-pitch test: a horn is rejected, not taken as his reply
      const { voiceBand, outBand, tonal, peakHz } = bandsFromPower(powerFromAnalyserDb(fd, N), N, ctx.sampleRate, winSumSq);
      return { rms: Math.sqrt(s / td.length), voiceBand, outBand, tonal, peakHz };
    },
    disconnect() { try { src.disconnect(); input.disconnect(); hp.disconnect(); } catch { /* gone */ } },
  };
}

// ---------- demo: synthetic truck-cab noise, generated here, no audio files ----------
// Brown noise (road), a 30-60 Hz diesel hum with harmonics that wanders with "rpm", and
// band-passed tyre hiss. Played through the speakers; while a chain is open it is also mixed
// into the analysis input, so the meter reacts even where echo cancellation removes the
// speaker sound from the mic (the speech recogniser still only hears the real mic).
let truck = null;
export function truckNoiseOn() { return Boolean(truck); }

export function startTruckNoise(ctx, { chain = null, level = 0.35 } = {}) {
  stopTruckNoise();
  const len = ctx.sampleRate * 4;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
  const brown = ctx.createBufferSource(); brown.buffer = buf; brown.loop = true;
  const hissBuf = ctx.createBuffer(1, len, ctx.sampleRate);
  const h = hissBuf.getChannelData(0);
  for (let i = 0; i < len; i++) h[i] = Math.random() * 2 - 1;
  const hiss = ctx.createBufferSource(); hiss.buffer = hissBuf; hiss.loop = true;
  const hissBp = ctx.createBiquadFilter(); hissBp.type = 'bandpass'; hissBp.frequency.value = 900; hissBp.Q.value = 0.6;
  const hissG = ctx.createGain(); hissG.gain.value = 0.08;
  const out = ctx.createGain(); out.gain.value = 0;
  const hum = ctx.createGain(); hum.gain.value = 0.5;
  const base = 42; // Hz, diesel idle-ish
  const oscs = [1, 2, 3, 4, 6].map((n, k) => {
    const o = ctx.createOscillator(); o.type = k ? 'sine' : 'sawtooth'; o.frequency.value = base * n;
    const g = ctx.createGain(); g.gain.value = 0.35 / (k + 1);
    o.connect(g).connect(hum); return o;
  });
  // rpm wander: 0.2 Hz LFO on every harmonic
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.2;
  oscs.forEach((o, k) => { const lg = ctx.createGain(); lg.gain.value = 6 * [1, 2, 3, 4, 6][k]; lfo.connect(lg).connect(o.frequency); });
  brown.connect(out); hum.connect(out); hiss.connect(hissBp).connect(hissG).connect(out);
  out.connect(ctx.destination);
  if (chain?.input) out.connect(chain.input);
  const now = ctx.currentTime;
  out.gain.setValueAtTime(0, now);
  out.gain.linearRampToValueAtTime(level, now + 1.2); // fade in, never a sudden blast
  [brown, hiss, lfo, ...oscs].forEach((n) => n.start());
  truck = { ctx, out, nodes: [brown, hiss, lfo, ...oscs] };
  return truck;
}

export function stopTruckNoise() {
  if (!truck) return;
  const { ctx, out, nodes } = truck;
  truck = null;
  const now = ctx.currentTime;
  out.gain.cancelScheduledValues(now);
  out.gain.setValueAtTime(out.gain.value, now);
  out.gain.linearRampToValueAtTime(0, now + 0.4);
  setTimeout(() => { nodes.forEach((n) => { try { n.stop(); } catch { /* stopped */ } }); try { out.disconnect(); } catch { /* gone */ } }, 500);
}
