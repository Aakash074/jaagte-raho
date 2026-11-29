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
export function noiseFloor(frames) {
  return percentile(frames.map((f) => f.rms), 20);
}

export function voiceThreshold(floor) {
  return Math.max(floor * 2.2, floor + 0.015, 0.02);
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

// Latency from end of our question to his first voice. Energy onset is only trusted when the
// speech recogniser also heard words soon after it (a passenger or a horn is not an answer).
export function answerLatency({ questionEnd, energyOnset, sttFirstWord, maxLeadMs = 2500 }) {
  if (sttFirstWord == null) return null;
  if (energyOnset != null && energyOnset >= questionEnd && energyOnset <= sttFirstWord && sttFirstWord - energyOnset <= maxLeadMs) {
    return Math.round(energyOnset - questionEnd);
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
