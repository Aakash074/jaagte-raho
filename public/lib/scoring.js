// Alertness check-in score, 0-100. It measures how quickly and fluently he answers
// vs his own start-of-trip baseline (the calibration answers). It never judges what he said
// beyond "was there a real, on-topic reply".
//
//   latency   30  end of our question -> his first voice, vs his baseline latency
//   pace      20  words/sec vs baseline (falls back to energy peaks/sec)
//   pauses    15  share of the answer spent in pauses, vs baseline
//   loudness  15  mean voiced loudness vs baseline
//   answered  20  a clear, on-topic reply of 2+ words; short / off-topic / unclear lose points
//
// Bands: 75+ = no change noticed, 40-74 = amber, under 40 = red. (75, so that a reply with
// no latency points at all can never count as "no change".) A missed answer is handled
// by the level machine (straight to red), not here.

export const DEFAULT_BASELINE = { latencyMs: 1200, wps: 2.0, peaksPerSec: null, pauseRatio: 0.15, loudness: null, samples: 0 };
export const LOW_CONFIDENCE = 0.6;
// Absolute latency caps, whatever the baseline (his learned one included): full latency points only at
// or under FULL_LATENCY_MAX_MS, none over ABS_SLOW_MS, and a voice reply slower than ABS_SLOW_MS can
// never read "no change" (band capped at mid -> amber).
export const FULL_LATENCY_MAX_MS = 4000;
export const ABS_SLOW_MS = 6000;
const MIN_DURATION_MS = 400;

export function wordCount(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

export function wordsPerSecond(words, durationMs) {
  if (!words) return 0;
  return round2(words / (Math.max(durationMs || 0, MIN_DURATION_MS) / 1000));
}

export function latencyPoints(ms, base) {
  if (ms == null || !Number.isFinite(ms)) return 0;
  if (ms < 1500) return 30;
  if (ms > ABS_SLOW_MS) return 0;
  if (!base) return ms <= FULL_LATENCY_MAX_MS ? 15 : 0;
  const ratio = ms / Math.max(base.latencyMs || 0, 800);
  if (ratio <= 1.5 && ms <= FULL_LATENCY_MAX_MS) return 30;
  if (ratio <= 2.5) return 15;
  return 0;
}

export function paceRatio(m, base) {
  if (!base || m.noisy) return null; // noisy reply (lib/vad.js noiseRobust): judged on latency
  if (m.words >= 3 && base.wps) return round2(m.wps / base.wps);
  if (m.words < 3 && m.peaksPerSec && base.peaksPerSec) return round2(m.peaksPerSec / base.peaksPerSec);
  return null;
}

export function pacePoints(ratio) {
  if (ratio == null) return 20; // short reply, nothing fair to compare
  if (ratio >= 0.85) return 20;
  if (ratio >= 0.65) return 10;
  return 0;
}

export function pausePoints(m, base) {
  const r = m.pauseRatio ?? 0;
  let p;
  if (!base) p = r <= 0.35 ? 15 : r <= 0.5 ? 7 : 0;
  else {
    const d = r - (base.pauseRatio ?? DEFAULT_BASELINE.pauseRatio);
    p = d <= 0.15 ? 15 : d <= 0.3 ? 7 : 0;
  }
  if ((m.longestPauseMs ?? 0) > 2000) p = Math.min(p, 7);
  return p;
}

export function loudnessRatio(m, base) {
  if (!base || !base.loudness || !m.loudness || m.noisy) return null;
  return round2(m.loudness / base.loudness);
}

export function loudnessPoints(ratio) {
  if (ratio == null) return 15;
  if (ratio >= 0.7) return 15;
  if (ratio >= 0.5) return 7;
  return 0;
}

export function answeredPoints(m) {
  if (!m.words) return 0;
  let p = 20;
  if (m.confidence != null && m.confidence < LOW_CONFIDENCE) p = 5;
  else if (m.short || m.onTopic === false) p = 10;
  return m.reasked ? Math.min(p, 10) : p;
}

// Score band cut-offs (see the header): 75+ steady, 40-74 amber ('mid'), under 40 red ('bad').
export const BAND_CUTOFF = Object.freeze({ steady: 75, amber: 40 });

export function band(score) {
  if (score >= BAND_CUTOFF.steady) return 'steady';
  if (score >= BAND_CUTOFF.amber) return 'mid';
  return 'bad';
}

// A reply that should trigger "phir se boliye" instead of being scored as-is.
export function isUnclear(reply) {
  if (!reply || reply.status !== 'speech') return true;
  if (!wordCount(reply.transcript)) return true;
  return reply.confidence != null && reply.confidence < 0.35;
}

/** m: { latencyMs, words, wps, peaksPerSec, pauseRatio, longestPauseMs, loudness, confidence, short, onTopic, reasked }
 *  base: baseline object, or null while calibrating */
export function scoreReply(m, base = null) {
  // a typed / tapped answer: pace, pauses and loudness are not judged (typing speed is not talking speed),
  // but its reply delay (question end -> first keystroke / tap) is, exactly like a spoken one. Only an
  // old typed entry with no delay recorded keeps the full latency points.
  const typedUntimed = m.typed && !Number.isFinite(m.latencyMs);
  const pr = m.typed ? null : paceRatio(m, base);
  const lr = loudnessRatio(m, base);
  const parts = {
    latency: typedUntimed ? MAX.latency : latencyPoints(m.latencyMs, base),
    pace: pacePoints(pr),
    pauses: pausePoints(m, base),
    loudness: loudnessPoints(lr),
    answered: answeredPoints(m),
  };
  const score = parts.latency + parts.pace + parts.pauses + parts.loudness + parts.answered;
  const latencyRatio = base && m.latencyMs != null ? round2(m.latencyMs / Math.max(base.latencyMs || 0, 800)) : null;
  let b = band(score);
  if (b === 'steady' && Number.isFinite(m.latencyMs) && m.latencyMs > ABS_SLOW_MS) b = 'mid'; // absolute ceiling (typed too)
  return { score, band: b, parts, paceRatio: pr, loudnessRatio: lr, latencyRatio };
}

export const MAX = { latency: 30, pace: 20, pauses: 15, loudness: 15, answered: 20 };

// The plain-words reasons, biggest loss first: [{ key, x }]
export function reasons(result, m) {
  const out = [];
  const lost = (k) => MAX[k] - result.parts[k];
  if (lost('latency') > 0) out.push({ key: 'slow', x: result.latencyRatio && result.latencyRatio >= 1.2 ? round1(result.latencyRatio) : null, lost: lost('latency') });
  if (lost('pace') > 0) out.push({ key: 'pace', x: result.paceRatio ? round1(1 / result.paceRatio) : null, lost: lost('pace') });
  if (lost('pauses') > 0) out.push({ key: 'pauses', x: null, lost: lost('pauses') });
  if (lost('loudness') > 0) out.push({ key: 'quiet', x: null, lost: lost('loudness') });
  if (lost('answered') > 0) out.push({ key: m.confidence != null && m.confidence < LOW_CONFIDENCE ? 'unclear' : 'short', x: null, lost: lost('answered') });
  return out.sort((a, b) => b.lost - a.lost);
}

// One line for the screen and log, e.g.
// "latency 3.9 s (3.2x start) · pace 64% of start · pauses 22% · loudness 80% · answered: yes"
export function breakdownText(result, m) {
  const parts = [m.latencyMs == null ? 'latency —' : `latency ${(m.latencyMs / 1000).toFixed(1)} s${result.latencyRatio ? ` (${result.latencyRatio}x start)` : ''}`];
  if (result.paceRatio != null) parts.push(`pace ${Math.round(result.paceRatio * 100)}% of start`);
  if (m.pauseRatio != null) parts.push(`pauses ${Math.round(m.pauseRatio * 100)}%`);
  if (result.loudnessRatio != null) parts.push(`loudness ${Math.round(result.loudnessRatio * 100)}% of start`);
  const ans = result.parts.answered >= 20 ? 'yes' : result.parts.answered >= 10 ? (m.short ? 'short' : 'off-topic') : m.words ? 'unclear' : 'no';
  parts.push(`answered: ${ans}`);
  return parts.join(' · ');
}

// Baseline from calibration measures (mean of each usable signal).
export function computeBaseline(samples) {
  const ok = (samples || []).filter(Boolean);
  const mean = (xs, fallback) => (xs.length ? round2(xs.reduce((a, b) => a + b, 0) / xs.length) : fallback);
  return {
    latencyMs: Math.round(mean(ok.map((s) => s.latencyMs).filter((x) => x != null && x < 6000), DEFAULT_BASELINE.latencyMs)),
    wps: mean(ok.filter((s) => s.words >= 3 && s.wps > 0).map((s) => s.wps), DEFAULT_BASELINE.wps),
    peaksPerSec: mean(ok.map((s) => s.peaksPerSec).filter((x) => x > 0), null),
    pauseRatio: mean(ok.map((s) => s.pauseRatio).filter((x) => x != null), DEFAULT_BASELINE.pauseRatio),
    loudness: (() => { const v = ok.map((s) => s.loudness).filter((x) => x > 0); return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10000) / 10000 : null; })(),
    samples: ok.length,
  };
}

const round2 = (n) => Math.round(n * 100) / 100;
const round1 = (n) => Math.round(n * 10) / 10;
