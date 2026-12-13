// Noise-robust voice activity for a loud truck cab. Pure functions, no browser APIs, unit-tested
// (tests/vad.test.js) and run over synthetic noise fixtures by scripts/noise-eval.mjs.
//
// Frames come from public/audio-chain.js every ~30 ms:
//   { t: ms, rms, voiceBand, outBand, muted }
//   rms       : time-domain RMS after a 120 Hz high-pass (engine / road rumble removed), 0..1
//   voiceBand : RMS-equivalent amplitude of 300-3400 Hz (where speech lives), 0..1
//   outBand   : RMS-equivalent amplitude outside it (below 300 Hz and above 3400 Hz), 0..1
//   muted     : true while the app's own voice / alarm / chime plays, plus a short tail;
//               those frames never feed the floor and never count as his voice
// All levels are dBFS: relative to the mic's full scale, NOT calibrated sound pressure.

export const VAD = Object.freeze({
  windowMs: 8000,     // rolling floor window (cab noise over the last 8 s while the app is quiet)
  floorPct: 20,       // floor = 20th percentile of voice-band level in that window
  onDb: 8,            // a frame is "hot" when voice-band level is this far above the floor
  hangMs: 90,         // hot frames closer than this join into one segment (gaps between syllables)
  transientMs: 120,   // shorter segments are bumps / clicks / a horn tap: rejected
  minFloorDb: -75,    // a floor never reads lower than this (digital silence would give absurd SNRs)
  noisySnrDb: 6,      // a reply under this SNR is "noisy": judge it on latency, not loudness / pace
  shapeMarginDb: 6,   // out-of-band must rise this much MORE than the voice band to be called a thump
  steadyMax: 0.6,     // a segment whose strongest bin stays put in 60%+ of frames is a horn / held note
  steadyMinFrames: 6, // ...judged only on segments of 6+ frames (short ones look steady by chance)
});

export const toDb = (a) => Math.max(-120, 20 * Math.log10(Math.max(Number(a) || 0, 1e-6)));
export const fromDb = (db) => 10 ** (db / 20);
const vDb = (f) => toDb(f.voiceBand ?? f.rms);
const oDb = (f) => (f.outBand == null ? null : toDb(f.outBand));
const round1 = (n) => Math.round(n * 10) / 10;

function pct(values, p) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))))];
}

// mean in the power domain (the right way to average levels in dB)
function powerMeanDb(dbs) {
  if (!dbs.length) return null;
  return 10 * Math.log10(dbs.reduce((a, d) => a + 10 ** (d / 10), 0) / dbs.length);
}

function stepMs(frames) {
  const d = [];
  for (let i = 1; i < Math.min(frames.length, 40); i++) d.push(frames[i].t - frames[i - 1].t);
  return pct(d, 50) || 30;
}

// The cab's noise floor right now: rolling percentile over the last windowMs of frames the app
// was silent for (muted frames are skipped). Tracks both bands, so a later segment can be judged
// by how much each band ROSE. Returns null with fewer than 5 usable frames.
export function trackFloor(frames, now, opts = {}) {
  const { windowMs, floorPct, minFloorDb } = { ...VAD, ...opts };
  const win = frames.filter((f) => !f.muted && f.t <= now && f.t > now - windowMs);
  if (win.length < 5) return null;
  const floorDb = Math.max(minFloorDb, pct(win.map(vDb), floorPct));
  const outs = win.map(oDb).filter((x) => x != null);
  const outFloorDb = outs.length ? Math.max(minFloorDb, pct(outs, floorPct)) : null;
  const rmsFloor = pct(win.map((f) => f.rms ?? 0), floorPct);
  return { floorDb: round1(floorDb), outFloorDb: outFloorDb == null ? null : round1(outFloorDb), rmsFloor, n: win.length };
}

// Voiced segments above floor + onDb. Each one says why it was rejected, if it was:
//   'transient' : shorter than transientMs (pothole bump, door, a click)
//   'shape'     : the out-of-band energy rose 6+ dB more than the voice band (rumble, bump,
//                 hiss), so the sound is not speech-shaped (speech lifts both bands about equally:
//                 its pitch sits under 300 Hz and its hiss over 3400 Hz)
//   'tonal'     : one pitch held still (a horn, a held music note); speech pitch keeps moving
export function segments(frames, floor, opts = {}) {
  const { onDb, hangMs, transientMs, shapeMarginDb, steadyMax, steadyMinFrames, from = -Infinity, to = Infinity } = { ...VAD, ...opts };
  if (!floor) return [];
  const step = stepMs(frames);
  const thr = floor.floorDb + onDb;
  const out = [];
  let cur = null;
  for (const f of frames) {
    if (f.t < from || f.t > to) continue;
    const hot = !f.muted && vDb(f) > thr;
    if (!hot) continue;
    if (cur && f.t - cur.lastT <= hangMs + step) { cur.lastT = f.t; cur.frames.push(f); }
    else { cur = { firstT: f.t, lastT: f.t, frames: [f] }; out.push(cur); }
  }
  return out.map((s) => {
    const durMs = s.lastT - s.firstT + step;
    const voiceRiseDb = powerMeanDb(s.frames.map(vDb)) - floor.floorDb;
    const outs = s.frames.map(oDb).filter((x) => x != null);
    const outRiseDb = outs.length && floor.outFloorDb != null ? powerMeanDb(outs) - floor.outFloorDb : null;
    const tones = s.frames.map((f) => f.tonal).filter((x) => x != null);
    const tonal = tones.length ? pct(tones, 50) : null;
    // steady pitch: share of frames whose strongest voice-band bin is the segment's most common one
    const peaks = s.frames.map((f) => f.peakHz).filter((x) => x != null);
    const cnt = new Map(); for (const h of peaks) cnt.set(h, (cnt.get(h) || 0) + 1);
    const steady = peaks.length ? Math.max(...cnt.values()) / peaks.length : null;
    // ...and the share held by its two most common bins (a two-tone horn alternates between them)
    const top2 = [...cnt.values()].sort((x, y) => y - x).slice(0, 2).reduce((x, y) => x + y, 0);
    const steady2 = peaks.length ? top2 / peaks.length : null;
    let reject = null;
    if (durMs < transientMs) reject = 'transient';
    else if (outRiseDb != null && outRiseDb > voiceRiseDb + shapeMarginDb) reject = 'shape';
    else if (steady != null && peaks.length >= steadyMinFrames && steady >= steadyMax) reject = 'tonal';
    return { start: s.firstT, end: s.lastT, durMs, voiceRiseDb: round1(voiceRiseDb), outRiseDb: outRiseDb == null ? null : round1(outRiseDb), tonal: tonal == null ? null : Math.round(tonal * 100) / 100, steady: steady == null ? null : Math.round(steady * 100) / 100, steady2: steady2 == null ? null : Math.round(steady2 * 100) / 100, frames: peaks.length, reject };
  });
}

// First accepted voice after `from` (end of our question). null when there is none.
export function speechOnset(frames, floor, opts = {}) {
  const seg = segments(frames, floor, opts).find((s) => !s.reject);
  return seg ? seg.start : null;
}

// Per-reply SNR in dB: voice-band level of the reply's louder frames (above floor + 3 dB) vs the
// floor. With no frame that loud, the 90th percentile is used, so a buried reply still gets a
// (low) number instead of none. null when there are no frames.
export function replySnr(frames, floor, start, end) {
  if (!floor) return null;
  const inside = frames.filter((f) => !f.muted && f.t >= start && f.t <= end).map(vDb);
  if (!inside.length) return null;
  const loud = inside.filter((d) => d > floor.floorDb + 3);
  const level = loud.length >= 3 ? powerMeanDb(loud) : pct(inside, 90);
  return round1(Math.max(0, level - floor.floorDb));
}

// One listen window, start..end, judged against the floor the cab had when our question ended
// (frames muted under our own voice never count). Returns the floor, the first accepted onset,
// the longest accepted segment and the reply SNR (from that onset on).
export function assessReply(frames, { questionEnd, start, end, opts = {} } = {}) {
  const floor = trackFloor(frames, questionEnd, opts) || trackFloor(frames, end, { ...opts, windowMs: end - start + (opts.windowMs ?? VAD.windowMs) });
  if (!floor) return { floor: null, snrDb: null, onset: null, seg: null, segments: [] };
  const segs = segments(frames, floor, { ...opts, from: start, to: end });
  const ok = segs.filter((x) => !x.reject);
  const seg = ok.reduce((a, x) => (!a || x.durMs > a.durMs ? x : a), null);
  const onset = ok.length ? ok[0].start : null;
  return { floor, snrDb: replySnr(frames, floor, onset ?? start, end), onset, seg, segments: segs };
}

// Dead-zone evidence (offline / speech service down): the recogniser cannot hear him, so the mic
// decides. Stricter than plain detection, because a wrong "answered" here stops the alarm:
//   - at least DEAD_ZONE.minSegments separate accepted segments (syllable-like bursts),
//   - at least DEAD_ZONE.minVoiceMs of accepted voice in total,
//   - none of them a held pitch (horn / music note) or out-of-band shaped (rejected segments never
//     count), and only frames that were not muted (our voice, alarm beeps, chime + 250 ms tail),
//   - a stricter shape test: the voice band must rise at least as much as the out-of-band,
//   - harmonic, not hiss: 35%+ of the voice-band power in its 4 strongest bins (rain is flat),
//   - no two-tone hold: the 2 most common peak bins under 70% of frames (a two-tone horn).
export const DEAD_ZONE = Object.freeze({ minSegments: 2, minVoiceMs: 600, shapeMarginDb: 0, minTonal: 0.35, maxSteady2: 0.7 });

export function deadZoneEvidence(frames, floor = null, { from = -Infinity, to = Infinity, minVoiceMs = DEAD_ZONE.minVoiceMs, ...opts } = {}) {
  const none = { answered: false, segments: 0, voiceMs: 0, first: null, lastEnd: null };
  if (!frames?.length) return none;
  const fl = floor || trackFloor(frames, frames[frames.length - 1].t, { windowMs: Infinity, ...opts });
  if (!fl) return none;
  const ok = segments(frames, fl, { shapeMarginDb: DEAD_ZONE.shapeMarginDb, ...opts, from, to })
    .filter((x) => !x.reject && (x.tonal == null || x.tonal >= DEAD_ZONE.minTonal) && (x.steady2 == null || x.frames < VAD.steadyMinFrames || x.steady2 < DEAD_ZONE.maxSteady2));
  const voiceMs = ok.reduce((a, x) => a + x.durMs, 0);
  const answered = ok.length >= DEAD_ZONE.minSegments && voiceMs >= Math.max(DEAD_ZONE.minVoiceMs, minVoiceMs);
  return { answered, segments: ok.length, voiceMs, first: ok.length ? { start: ok[0].start, end: ok[0].end } : null, lastEnd: ok.length ? ok[ok.length - 1].end : null };
}

// Simple yes/no for the dead-zone lanes (offline, speech-down): did he answer by voice?
// Uses the strict dead-zone evidence above. Noise alone, however loud, is never "heard".
export const voiceHeard = (frames, floor = null, opts = {}) => deadZoneEvidence(frames, floor, opts).answered;

// ---------- low-SNR policy ----------

// noisy = the reply sat under noisySnrDb. Two noisy replies in a row -> the next re-ask is the
// loud, simple yes/no line. An unknown SNR (no meter) is never "noisy".
export function noisePolicy({ snrDb, noisyStreak = 0, threshold = VAD.noisySnrDb } = {}) {
  const noisy = snrDb != null && Number.isFinite(snrDb) && snrDb < threshold;
  const streak = noisy ? noisyStreak + 1 : 0;
  return { noisy, noisyStreak: streak, reask: streak >= 2 ? 'loud-yesno' : 'normal' };
}

// For a noisy reply, keep only what noise cannot fake or hide: latency (time to his first voice,
// confirmed by the recogniser) and whether he answered. Loudness, energy pace and pauses are
// set to "nothing fair to compare" (full points in lib/scoring.js), so noise never costs points.
export function noiseRobust(m, noisy) {
  if (!noisy) return m;
  return { ...m, noisy: true, loudness: null, peaksPerSec: null, pauseRatio: null, longestPauseMs: 0 };
}

// What to do with one listen window, given what the recogniser and the mic each heard.
//   words    : recognised word count
//   deadZone : true only when the recogniser cannot work (offline / speech service down)
//   evidence : deadZoneEvidence() for the window
// Returns { kind: 'answer' | 'voice-only' | 'silence' }.
// HARD RULE: silence must always escalate. With the recogniser working, voice without words is
// NEVER an answer (a horn or rain can look like voice): it goes to the re-ask and then the normal
// ladder (alarm, SMS). Only in dead-zone mode can strict voice evidence count as 'voice-only'.
export function decideReply({ words = 0, deadZone = false, evidence = null } = {}) {
  if (words > 0) return { kind: 'answer' };
  if (deadZone && evidence?.answered) return { kind: 'voice-only' };
  return { kind: 'silence' };
}

// ---------- meter ----------

// Read-only state for the "Cab noise" line. floorDb / voiceDb are dBFS (relative to the mic's
// full scale); snrDb is how far his voice stood above the cab, in dB.
export function meterState(frames, now, { lastReplySnr = null, holdMs = 1500, opts = {} } = {}) {
  const floor = trackFloor(frames, now, opts);
  if (!floor) return { floorDb: null, voiceDb: null, snrDb: lastReplySnr, noisy: lastReplySnr != null && lastReplySnr < VAD.noisySnrDb, live: false };
  const recent = frames.filter((f) => !f.muted && f.t > now - holdMs && f.t <= now).map(vDb);
  const peak = recent.length ? Math.max(...recent) : floor.floorDb;
  const liveSnr = Math.max(0, peak - floor.floorDb);
  const talking = liveSnr >= (opts.onDb ?? VAD.onDb);
  const snrDb = talking ? round1(liveSnr) : lastReplySnr;
  return {
    floorDb: floor.floorDb,
    voiceDb: talking ? round1(peak) : null,
    snrDb,
    noisy: snrDb != null && snrDb < VAD.noisySnrDb,
    live: talking,
  };
}

// "Cab noise: −42 dBFS · Voice +14 dB above noise" (minus sign, never a fake SPL number)
export function meterLine(s) {
  if (!s || s.floorDb == null) return 'Cab noise: measuring…';
  const f = `Cab noise: ${String(Math.round(s.floorDb)).replace('-', '−')} dBFS`;
  if (s.snrDb == null) return f;
  return `${f} · Voice +${Math.round(s.snrDb)} dB above noise${s.noisy ? ' (noisy: timing only)' : ''}`;
}

// ---------- spectrum -> bands (shared by the browser chain and the node eval) ----------

// power[k] = |X_k|^2 of an N-point windowed FFT (k = 0..N/2), winSumSq = sum of window^2.
// Returns RMS-equivalent amplitudes (Parseval), so a band's dBFS is honest.
export function bandsFromPower(power, N, sampleRate, winSumSq, { lo = 300, hi = 3400, floorHz = 20 } = {}) {
  const hz = sampleRate / N;
  let v = 0, o = 0;
  const top = [0, 0, 0, 0];
  let peakMs = 0, peakHz = null;
  for (let k = 1; k < power.length && k < N / 2; k++) {
    const f = k * hz;
    const ms = (2 * power[k]) / (N * winSumSq);
    if (f >= lo && f <= hi) {
      v += ms;
      if (ms > top[3]) { top[3] = ms; top.sort((x, y) => y - x); }
      if (ms > peakMs) { peakMs = ms; peakHz = f; }
    } else if (f >= floorHz) o += ms;
  }
  // tonal: share of voice-band power in its 4 strongest bins. A horn or a held music note puts
  // most of it in a few bins; speech spreads it over many harmonics and formants.
  const tonal = v > 0 ? top.reduce((a, x) => a + x, 0) / v : 0;
  return { voiceBand: Math.sqrt(v), outBand: Math.sqrt(o), tonal, peakHz };
}

// Web Audio AnalyserNode.getFloatFrequencyData gives 20*log10(|X_k| / N) with a Blackman window.
export const BLACKMAN_SUMSQ_PER_N = 0.42 ** 2 + 0.5 ** 2 / 2 + 0.08 ** 2 / 2;
export function powerFromAnalyserDb(dbBins, N) {
  const p = new Float64Array(dbBins.length);
  for (let k = 0; k < dbBins.length; k++) {
    const d = dbBins[k];
    p[k] = Number.isFinite(d) ? (10 ** (d / 20) * N) ** 2 : 0;
  }
  return p;
}
