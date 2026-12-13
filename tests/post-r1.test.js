// Post-R1 fixes: one regression block per item (reviews: post-r1 list).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const app = read('../public/app.js');
const body = (src, name) => { const i = src.indexOf(name); assert.ok(i >= 0, name); return src.slice(i, src.indexOf('\n}\n', i)); };

test('#3: endTrip after a demo turns demo timers off and clears the Try-it state', () => {
  const end = body(app, 'function endTrip()');
  assert.match(end, /setDemo\(false, \{ persist: false \}\)/);
  assert.match(end, /S\.sim = initialSim\(\)/);
  // and it happens before the start screen is shown again (where "New trip" starts a real trip)
  assert.ok(end.indexOf('setDemo(false') < end.indexOf('bootStartScreen()'));
});

test('#5: the browser chain passes peakHz into the VAD frames, so a held horn is rejected', async () => {
  const { createChain } = await import('../public/audio-chain.js');
  const { segments, trackFloor } = await import('../public/lib/vad.js');
  // a fake AudioContext whose analyser B shows one strong bin (a horn at ~437 Hz)
  const node = () => ({ connect: (n) => n || node(), disconnect() {}, frequency: {}, Q: {} });
  let hornBin = 10;
  const ctx = {
    sampleRate: 44800,
    createMediaStreamSource: node, createGain: node, createBiquadFilter: node,
    createAnalyser: () => ({ ...node(), fftSize: 1024, frequencyBinCount: 512,
      getFloatTimeDomainData: (a) => a.fill(0.01),
      getFloatFrequencyData: (a) => { a.fill(-140); a[hornBin] = -30; } }),
  };
  const chain = createChain(ctx, {});
  const f = chain.read();
  assert.equal(f.peakHz, hornBin * (44800 / 1024), 'read() returns the peak bin');
  // voice.js copies it into every rolling frame
  const voice = read('../public/voice.js');
  assert.match(voice, /frames\.push\(\{[^}]*peakHz: last\.peakHz/);
  // and a horn built from such frames is rejected by the held-pitch test
  const frames = [];
  for (let t = 0; t < 3000; t += 30) frames.push({ t, rms: 0.01, voiceBand: 0.001, outBand: 0.001, tonal: 0.2, peakHz: null });
  for (let t = 3000; t < 3600; t += 30) { hornBin = 10; frames.push({ t, ...chain.read(), voiceBand: 0.1, outBand: 0.001 }); }
  const seg = segments(frames, trackFloor(frames, 2990), { from: 3000 });
  assert.equal(seg[0].reject, 'tonal');
});
