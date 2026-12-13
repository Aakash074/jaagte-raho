// Check-in level state machine: steady -> amber -> red, driven only by measured reply bands.
// "steady" means "no change noticed" vs his own start-of-trip baseline. It is never shown as
// "safe": the app cannot know that.
//   Steady: mid -> amber; bad -> red.
//   Amber:  steady band -> steady; a second mid in a row, or bad -> red.
//   Red:    steady band -> amber; anything lower stays red.
//   A missed reply (no answer by the alarm deadline) -> red from any level.
// During calibration the level does not change (but a miss still goes red, always).

import { BAND_CUTOFF } from './scoring.js';

export const LEVELS = ['steady', 'amber', 'red'];
export const RANK = { steady: 0, amber: 1, red: 2 };

export function initialState() {
  return { level: 'steady', midStreak: 0 };
}

export function applyBand(state, band, { calibrating = false } = {}) {
  const s = { ...state };
  if (calibrating) return { ...s, changed: false, improved: false, worsened: false };
  const before = s.level;
  if (s.level === 'steady') {
    if (band === 'mid') { s.level = 'amber'; s.midStreak = 1; }
    else if (band === 'bad') { s.level = 'red'; s.midStreak = 0; }
    else s.midStreak = 0;
  } else if (s.level === 'amber') {
    if (band === 'steady') { s.level = 'steady'; s.midStreak = 0; }
    else if (band === 'mid') {
      s.midStreak += 1;
      if (s.midStreak >= 2) { s.level = 'red'; s.midStreak = 0; }
    } else { s.level = 'red'; s.midStreak = 0; }
  } else if (band === 'steady') {
    s.level = 'amber'; s.midStreak = 0;
  }
  return describe(before, s);
}

export function applyMiss(state) {
  return describe(state.level, { level: 'red', midStreak: 0 });
}

function describe(before, s) {
  return {
    level: s.level,
    midStreak: s.midStreak,
    changed: before !== s.level,
    improved: RANK[s.level] < RANK[before],
    worsened: RANK[s.level] > RANK[before],
  };
}

// Meter colour: the score band, except at level red, where the level wins (red digits, red arc).
// Amber and steady levels keep band colouring.
export function dialTone(level, score) {
  if (level === 'red') return 'red';
  if (score == null) return null;
  return score >= BAND_CUTOFF.steady ? 'steady' : score >= BAND_CUTOFF.amber ? 'amber' : 'red';
}
// Good (steady-band) answers needed to step down one level: red -> amber, amber -> steady.
export const stepsDown = (level) => (level === 'red' || level === 'amber' ? 1 : 0);
// What the level word says: nothing claimed before the baseline, "baseline set" until the first scored check-in.
export function levelWordKey(level, { scoredDone = 0, redTwice = false } = {}) {
  if (level === 'red' && redTwice) return 'redTwice';
  if (level === 'steady' && scoredDone === 0) return 'baselineSet';
  return level;
}
