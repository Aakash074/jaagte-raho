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

test('#6: a typed answer is timed from the question to the first keystroke, so a slow one cannot score 90+', async () => {
  const { scoreReply } = await import('../public/lib/scoring.js');
  const { createTypedInput } = await import('../public/typed.js');
  const base = { latencyMs: 1500, wps: 2, pauseRatio: 0.15, loudness: null, samples: 2 };
  const typed = { typed: true, words: 3, wps: 0, pauseRatio: null, longestPauseMs: 0, loudness: null, confidence: null, short: false, onTopic: true, reasked: false };
  // quick first keystroke: full marks, as before
  assert.equal(scoreReply({ ...typed, latencyMs: 1200 }, base).band, 'steady');
  // 7 s before the first key: no latency points, and never "no change"
  const slow = scoreReply({ ...typed, latencyMs: 7000 }, base);
  assert.equal(slow.parts.latency, 0);
  assert.ok(slow.score < 90, `slow typed answer scored ${slow.score}`);
  assert.notEqual(slow.band, 'steady');
  // typed.js: speechAt is the first keystroke, not the submit
  let t = 0; const ti = createTypedInput({ now: () => t, setTimer: () => 0, clearTimer: () => {} });
  const p = ti.listen(); t = 6500; ti.keystroke(); t = 9000; ti.submit('road clear');
  const r = await p;
  assert.equal(r.speechAt - r.startedAt, 6500);
  // app.js uses it as the latency instead of throwing it away
  assert.match(app, /if \(m\.typed\) \{ m\.latencyMs = Number\.isFinite\(firstHeard\.speechAt\) \? Math\.max\(0, Math\.round\(firstHeard\.speechAt - t0\)\) : null;/);
});

test('#16: intent fixes (did-not-sleep, prefix collisions, long help sentences)', async () => {
  const { saysNotOk, isNotOk, matchIntent, alarmDecision } = await import('../public/lib/intent.js');
  const C = JSON.parse(read('../public/lines.json')).commands;
  const answer = (t) => matchIntent(t, C, null, { inAnswer: true }).intent;
  // did not / could not sleep = not OK (also with "kal raat")
  for (const t of ['soya nahi', 'raat bhar soya nahi', 'so nahi paya', 'kal raat so nahi paya', 'main so nahi paya hoon', 'सो नहीं पाया', 'रात भर सोया नहीं']) {
    assert.equal(saysNotOk(t), true, t);
    assert.notEqual(alarmDecision(t, C), 'cancel', t);
  }
  // ...but "I'm not asleep / not sleeping" still cancels the alarm
  for (const t of ['सोया नहीं हूँ भाई', 'main soya nahi hoon', 'so nahi raha hoon', 'मैं सो नहीं रहा']) assert.equal(alarmDecision(t, C), 'cancel', t);
  // prefix collisions: dozen is not doz(ing), thakur is not thak(a)
  for (const t of ['ek dozen kele', 'dozen trucks on the road', 'thakur dhaba pe chai', 'thakur ji ka dhaba']) assert.equal(isNotOk(t), false, t);
  for (const t of ['dozing off', 'thak gaya', 'thaka hua hoon']) assert.equal(isNotOk(t), true, t);
  // long help sentences: an explicit ask + his own distress is the help path (the app confirms before any SMS)
  for (const t of ['please send help I am feeling very dizzy and I think I might pass out soon', 'can you please help me I am not feeling well at all tonight',
    'mujhe madad chahiye mera sir ghoom raha hai aur aankhen band ho rahi hain', 'help me with the route I am tired']) assert.equal(answer(t), 'help', t);
  for (const t of ["I don't need help, just a bit tired", 'mujhe madad nahi chahiye thoda thak gaya hoon', 'my friend needs help he is sick', 'kal raat madad chahiye thi bahut thak gaya tha', 'gaane mein bachao bachao bolte hain neend aati hai'])
    assert.notEqual(answer(t), 'help', t);
});
