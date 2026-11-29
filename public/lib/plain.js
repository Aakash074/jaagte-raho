// Plain-words breakdown of one check-in for the driver: each signal compared with the
// start of the trip, as a status word, a direction and a "how normal" fraction (1 = same as
// at the start). Pure; the screen maps the status keys to the current language.

import { MAX } from './scoring.js';

export const SIGNALS = ['latency', 'pace', 'pauses', 'loudness', 'answered'];

function tone(frac) {
  if (frac >= 0.99) return 'ok';
  if (frac >= 0.45) return 'warn';
  return 'alarm';
}

export function plainBreakdown(e) {
  const parts = e.parts || {};
  const frac = (k) => (MAX[k] ? (parts[k] ?? 0) / MAX[k] : 0);
  const rows = [];
  if (e.missed) {
    for (const k of SIGNALS) rows.push({ key: k, status: k === 'answered' ? 'noAnswer' : 'notMeasured', dir: k === 'answered' ? 'down' : 'none', frac: 0, tone: k === 'answered' ? 'alarm' : 'none', measured: k === 'answered' });
    return rows;
  }
  // reply speed: time to first word vs the start of the trip
  {
    const f = frac('latency');
    rows.push({ key: 'latency', status: f >= 0.99 ? 'normal' : f >= 0.45 ? 'slower' : 'muchSlower', dir: f >= 0.99 ? 'same' : 'down', frac: f, tone: tone(f), measured: e.latencyMs != null });
  }
  {
    const measured = e.paceRatio != null;
    const f = frac('pace');
    rows.push({ key: 'pace', status: !measured ? 'notMeasured' : f >= 0.99 ? 'normal' : f >= 0.45 ? 'slower' : 'muchSlower', dir: !measured ? 'none' : f >= 0.99 ? 'same' : 'down', frac: measured ? f : null, tone: measured ? tone(f) : 'none', measured });
  }
  {
    const measured = e.pauseRatio != null;
    const f = frac('pauses');
    rows.push({ key: 'pauses', status: !measured ? 'notMeasured' : f >= 0.99 ? 'normal' : f >= 0.45 ? 'morePauses' : 'manyMorePauses', dir: !measured ? 'none' : f >= 0.99 ? 'same' : 'up', frac: measured ? f : null, tone: measured ? tone(f) : 'none', measured });
  }
  {
    const measured = e.loudnessRatio != null;
    const f = frac('loudness');
    rows.push({ key: 'loudness', status: !measured ? 'notMeasured' : f >= 0.99 ? 'normal' : f >= 0.45 ? 'quieter' : 'muchQuieter', dir: !measured ? 'none' : f >= 0.99 ? 'same' : 'down', frac: measured ? f : null, tone: measured ? tone(f) : 'none', measured });
  }
  {
    const p = parts.answered ?? 0;
    const status = p >= MAX.answered ? 'yes' : !e.words ? 'noAnswer' : e.confidence != null && e.confidence < 0.6 ? 'unclear' : e.short ? 'short' : 'offTopic';
    const f = frac('answered');
    rows.push({ key: 'answered', status, dir: status === 'yes' ? 'same' : 'down', frac: f, tone: tone(f), measured: true });
  }
  return rows;
}

export const ARROW = { same: '=', down: '▼', up: '▲', none: '–' };
