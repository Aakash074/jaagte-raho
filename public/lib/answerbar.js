// "How you answered vs your usual": the live answer gauge. Reads the existing signal values and the
// existing point rules in scoring.js (latencyPoints / pacePoints / loudnessPoints); it adds no scoring.
import { latencyPoints, pacePoints, loudnessPoints } from './scoring.js';

export const TIME_SCALE_MS = 8000; // the re-ask comes at 8 s: the bar is full there

const toneOf = (p, max) => (p >= max ? 'steady' : p > 0 ? 'amber' : 'red');
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

// Response time so far (live) or measured: amber once it loses latency points vs his baseline.
export function latencyTone(ms, base) {
  if (ms == null) return null;
  return toneOf(latencyPoints(ms, base), 30);
}

export function timeRow(ms, base) {
  return {
    key: 'time', value: ms == null ? '—' : secs(ms), usual: base?.latencyMs ? secs(base.latencyMs) : null,
    frac: ms == null ? 0 : clamp01(ms / TIME_SCALE_MS), usualFrac: base?.latencyMs ? clamp01(base.latencyMs / TIME_SCALE_MS) : null,
    tone: latencyTone(ms, base),
  };
}

// A ratio vs his start (1 = usual): the bar's middle is "usual", full is 2x.
function ratioRow(key, ratio, points, max) {
  if (ratio == null) return null;
  return { key, value: `${Math.round(ratio * 100)}%`, usual: '100%', frac: clamp01(ratio / 2), usualFrac: 0.5, tone: toneOf(points, max) };
}

// Rows for a scored reply (a trip-log entry): time, then pace and loudness when they were measured.
export function answerRows(e, base) {
  const rows = [timeRow(e.latencyMs, base)];
  if (base) {
    const pace = ratioRow('pace', e.paceRatio ?? null, pacePoints(e.paceRatio ?? null), 20);
    const loud = ratioRow('loud', e.loudnessRatio ?? null, loudnessPoints(e.loudnessRatio ?? null), 15);
    if (pace) rows.push(pace);
    if (loud) rows.push(loud);
  }
  return rows;
}
