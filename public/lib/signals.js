// Voice-timing signals computed from mic RMS frames ({ t: ms, rms: 0..1 }) captured in the
// browser with a Web Audio AnalyserNode. Pure functions: no browser APIs, unit-tested.
// Nothing here looks at what was said, only when and how loudly.

export function percentile(values, p) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))));
  return s[i];
}

// Adaptive noise floor: the quiet end of recent ambient frames (engine hum, road noise).
// Threshold for "voice" sits well above it, so steady cabin noise never counts as speech.
// Voice threshold over the floor (RMS units, 0..1): the highest of these wins.
export const THRESHOLD = Object.freeze({
  floorPct: 20,     // the floor is the 20th percentile of ambient RMS
  floorMult: 2.2,   // voice is at least 2.2x the floor...
  floorAdd: 0.015,  // ...and at least this much above it (a near-silent floor)
  min: 0.02,        // never below this absolute RMS
  minAmbient: 10,   // ambient frames needed before the engine-peak rule applies
  peakPct: 95,      // engine peak = 95th percentile of ambient RMS...
  peakMult: 1.2,    // ...plus 20% headroom
});
// relativeLoudness clamps the floor here (about -48 dBFS) so a near-silent room cannot blow the ratio up
const LOUDNESS_FLOOR_MIN = 0.004;

export function noiseFloor(frames) {
  return percentile(frames.map((f) => f.rms), THRESHOLD.floorPct);
}

// ambient: optional recent cabin frames; a revving engine raises the threshold above its own peaks.
export function voiceThreshold(floor, ambient = null) {
  const T = THRESHOLD;
  const peak = ambient && ambient.length >= T.minAmbient ? percentile(ambient.map((f) => f.rms), T.peakPct) * T.peakMult : 0;
  return Math.max(floor * T.floorMult, floor + T.floorAdd, T.min, peak);
}

// First moment the signal stays above threshold for minRunMs (a cough/click is shorter).
export function voiceOnset(frames, threshold, { from = -Infinity, minRunMs = 150 } = {}) {
  let runStart = null;
  for (const f of frames) {
    if (f.t < from) continue;
    if (f.rms > threshold) {
      if (runStart == null) runStart = f.t;
      if (f.t - runStart >= minRunMs) return runStart;
    } else runStart = null;
  }
  return null;
}

// Start of the voiced stretch that runs straight into the recogniser's first word.
// Earlier energy (a passenger, a horn, an engine burst) separated from it by a gap of more
// than maxGapMs is ignored, so it can never make a slow answer look fast. Returns null when
// no sustained stretch (minRunMs) leads into the words; the caller then uses the STT time.
export function answerOnset(frames, threshold, { sttFirstWord, from = -Infinity, minRunMs = 250, maxGapMs = 300, maxLeadMs = 1500 } = {}) {
  if (sttFirstWord == null) return null;
  const segs = [];
  let cur = null;
  for (const f of frames) {
    if (f.t < from || f.t > sttFirstWord + 400) continue;
    if (f.rms <= threshold) continue;
    if (cur && f.t - cur.end <= maxGapMs) cur.end = f.t;
    else { cur = { start: f.t, end: f.t }; segs.push(cur); }
  }
  const seg = segs.reverse().find((x) => x.end >= sttFirstWord - maxGapMs);
  if (!seg) return null;
  if (seg.end - seg.start < minRunMs) return null;
  if (sttFirstWord - seg.start > maxLeadMs) return null;
  return seg.start;
}

// Latency from end of our question to his first voice. Energy onset is only trusted when the
// recogniser also heard words right after it; otherwise the recogniser's own timing is used.
export function answerLatency({ questionEnd, energyOnset, sttFirstWord, maxLeadMs = 1500 }) {
  if (sttFirstWord == null) return null;
  if (energyOnset != null && energyOnset >= questionEnd && energyOnset <= sttFirstWord + 150 && sttFirstWord - energyOnset <= maxLeadMs) {
    return Math.round(Math.min(energyOnset, sttFirstWord) - questionEnd);
  }
  return Math.max(0, Math.round(sttFirstWord - questionEnd));
}

// Pauses inside the answer (between onset and end): gaps below threshold of at least minPauseMs.
export function pauseStats(frames, threshold, start, end, { minPauseMs = 250 } = {}) {
  const span = end - start;
  if (!(span > 0)) return { pauses: 0, longestMs: 0, ratio: 0 };
  let total = 0, longest = 0, count = 0, gapStart = null;
  const inside = frames.filter((f) => f.t >= start && f.t <= end);
  for (const f of inside) {
    if (f.rms <= threshold) { if (gapStart == null) gapStart = f.t; }
    else if (gapStart != null) {
      const g = f.t - gapStart;
      if (g >= minPauseMs) { total += g; count++; longest = Math.max(longest, g); }
      gapStart = null;
    }
  }
  return { pauses: count, longestMs: Math.round(longest), ratio: round2(Math.min(1, total / span)) };
}

// Energy peaks per second: a rough syllable rate, used when the recogniser gives no words.
export function peaksPerSecond(frames, threshold, start, end, { minGapMs = 120 } = {}) {
  const inside = frames.filter((f) => f.t >= start && f.t <= end);
  if (inside.length < 3 || end <= start) return 0;
  let peaks = 0, lastPeak = -Infinity;
  for (let i = 1; i < inside.length - 1; i++) {
    const f = inside[i];
    if (f.rms > threshold && f.rms >= inside[i - 1].rms && f.rms > inside[i + 1].rms && f.t - lastPeak >= minGapMs) {
      peaks++; lastPeak = f.t;
    }
  }
  return round2(peaks / ((end - start) / 1000));
}

// Mean RMS of voiced frames (loudness of the answer).
export function meanVoicedRms(frames, threshold, start, end) {
  const v = frames.filter((f) => f.t >= start && f.t <= end && f.rms > threshold).map((f) => f.rms);
  return v.length ? round4(v.reduce((a, b) => a + b, 0) / v.length) : 0;
}

// Loudness RELATIVE to the cab's floor: mean voiced RMS / floor RMS ("how many times above the
// noise"). Absolute RMS made a loud cab read as a loud (alert) voice, since the engine adds to
// every frame, and a quiet cab read as mumbling; this ratio compares him with his own cab.
// The floor is clamped at 0.004 (about -48 dBFS) so a near-silent room cannot blow the ratio up.
export function relativeLoudness(frames, threshold, start, end, floor) {
  const v = meanVoicedRms(frames, threshold, start, end);
  if (!v) return 0;
  return round2(v / Math.max(floor || 0, LOUDNESS_FLOOR_MIN));
}

const STOP = new Set(['है', 'हैं', 'में', 'से', 'को', 'का', 'की', 'के', 'पे', 'पर', 'क्या', 'कौन', 'कहाँ', 'कब', 'कैसे', 'कैसा', 'सा', 'सी', 'आप', 'आपका', 'आपके', 'आपकी', 'आज', 'तो', 'हो', 'था', 'थे', 'थी', 'और', 'भी', 'एक',
  'ਹੈ', 'ਨੇ', 'ਵਿੱਚ', 'ਤੇ', 'ਕੀ', 'ਕਿੱਥੇ', 'ਕਿਹੜਾ', 'ਕਿਹੜੀ', 'ਦਾ', 'ਦੀ', 'ਦੇ', 'ਤੁਹਾਡਾ', 'ਤੁਹਾਡੇ', 'ਅੱਜ', 'ਨਾਲ',
  'என்ன', 'எங்க', 'எந்த', 'யாரு', 'உங்க', 'இன்னைக்கு', 'எப்போ', 'எப்படி']);

const topicWords = (s) => String(s || '').toLowerCase().replace(/[?.,!।]/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w));

// Short or off-topic. Off-topic is a light heuristic: 4+ words always count as engaged;
// shorter replies need to share a word (or a topic keyword) with the question.
export function answerShape(transcript, question, topicKeywords = []) {
  const words = String(transcript || '').trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return { words: words.length, short: true, onTopic: words.length > 0 };
  if (words.length >= 4) return { words: words.length, short: false, onTopic: true };
  const said = new Set(topicWords(transcript));
  const keys = [...topicWords(question), ...topicKeywords.map((k) => k.toLowerCase())];
  const onTopic = keys.some((k) => said.has(k) || [...said].some((w) => w.length > 2 && (w.startsWith(k) || k.startsWith(w))));
  return { words: words.length, short: false, onTopic };
}

const round2 = (n) => Math.round(n * 100) / 100;
const round4 = (n) => Math.round(n * 10000) / 10000;
