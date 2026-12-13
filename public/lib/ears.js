// "Tara's ears": pure mapping for the judge panel (public/ears.js draws it). Display only: it reads
// the meter frames (voice.js frameRing) and the scorer's outputs; it never feeds a decision.
//
// Units are honest: dBFS relative to the mic's full scale (lib/vad.js toDb), never calibrated SPL.
// Every per-frame function writes into a caller-owned typed array and returns a count, so the
// canvas loop allocates nothing on low-end Android.
import { toDb, VAD } from './vad.js';
import { answerRows } from './answerbar.js';

export const EARS = Object.freeze({
  spanMs: 10_000,     // the trace shows the last 10 s
  loDb: -80,          // bottom of the plot (dBFS)
  hiDb: 0,            // top of the plot (dBFS): the mic's full scale
  frameMs: 1000 / 30, // draw at most 30 fps
  maxWatchMs: 8000,   // the re-ask comes at 8 s: the stopwatch stops there, like the answer bar
  gridDb: [-20, -40, -60],
});

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

// dBFS -> canvas y (0 = top). Out-of-range levels sit on the edge, never outside.
export function dbToY(db, h, lo = EARS.loDb, hi = EARS.hiDb) {
  return h - ((clamp(db, lo, hi) - lo) / (hi - lo)) * h;
}

// time (performance.now ms) -> canvas x: `now` is the right edge, now - span the left edge.
export function timeToX(t, now, w, span = EARS.spanMs) {
  return w - ((now - t) / span) * w;
}

// Frames -> plot points for one band ('voice' or 'out'), oldest first, as x,y pairs in `out`.
// Returns the number of points written. Frames older than the span (plus one, so the line
// reaches the left edge) and frames without that band are skipped. No allocation.
export function plotPoints(frames, now, w, h, band, out, { span = EARS.spanMs, lo = EARS.loDb, hi = EARS.hiDb } = {}) {
  if (!frames || !frames.length) return 0;
  let i = frames.length - 1;
  while (i > 0 && frames[i - 1].t >= now - span) i--;
  if (i > 0) i--;
  let n = 0;
  const cap = out.length >> 1;
  for (; i < frames.length && n < cap; i++) {
    const f = frames[i];
    if (f.t > now) break;
    const a = band === 'out' ? f.outBand : (f.voiceBand ?? f.rms);
    if (a == null) continue;
    out[2 * n] = timeToX(f.t, now, w, span);
    out[2 * n + 1] = dbToY(toDb(a), h, lo, hi);
    n++;
  }
  return n;
}

// Runs of muted frames (Tara speaking, a chime or an alarm beep, plus the echo tail) as x0,x1
// pairs in `out`. Returns the number of runs. No allocation.
export function mutedRuns(frames, now, w, out, span = EARS.spanMs) {
  let n = 0, open = -1;
  const cap = out.length >> 1;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.t < now - span || f.t > now) continue;
    if (f.muted && open < 0) open = f.t;
    if (!f.muted && open >= 0) {
      if (n < cap) { out[2 * n] = timeToX(open, now, w, span); out[2 * n + 1] = timeToX(f.t, now, w, span); n++; }
      open = -1;
    }
  }
  if (open >= 0 && n < cap) { out[2 * n] = timeToX(open, now, w, span); out[2 * n + 1] = w; n++; }
  return n;
}

// What a horn or a pothole was rejected as (lib/vad.js segments reject codes), in a word.
export const REJECT_WORD = Object.freeze({ transient: 'too short', shape: 'thump', tonal: 'horn' });

// Markers from lib/vad.js segments(): the first accepted voice after the question end (the reply
// onset, a tick) and every rejected segment in view (a small x). Called a few times a second,
// not per frame.
export function replyMarkers(segs, { questionEnd = null, now, span = EARS.spanMs } = {}) {
  let onset = null;
  const rejects = [];
  for (const s of segs || []) {
    if (s.start < now - span || s.start > now) continue;
    if (s.reject) rejects.push({ t: s.start, end: s.end, why: s.reject, word: REJECT_WORD[s.reject] || s.reject });
    else if (onset == null && questionEnd != null && s.start >= questionEnd) onset = s.start;
  }
  return { onset, rejects };
}

const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

// The reply-latency stopwatch: runs from the question end until the first voice onset, then
// freezes. A scored reply's measured latency (latencyMs) wins over the live onset.
//   state: { questionEnd, onset, latencyMs, missed }
// Returns { ms, running, text }: "2.1 s · usual 1.6 s" once frozen, "1.3 s" while running.
export function stopwatch(state, now, base = null, usualTpl = 'usual {v}') {
  if (!state || state.questionEnd == null) return { ms: null, running: false, text: '—' };
  const usual = base?.latencyMs ? ` · ${usualTpl.replace('{v}', secs(base.latencyMs))}` : '';
  if (state.missed) return { ms: null, running: false, text: `—${usual}` };
  let ms, running;
  if (state.latencyMs != null) { ms = state.latencyMs; running = false; }
  else if (state.onset != null) { ms = state.onset - state.questionEnd; running = false; }
  else { ms = now - state.questionEnd; running = ms < EARS.maxWatchMs; }
  ms = clamp(ms, 0, EARS.maxWatchMs);
  return { ms, running, text: running ? secs(ms) : `${secs(ms)}${usual}` };
}

// Pace and loudness against his baseline for one scored reply, from the scorer's own outputs
// (entry.paceRatio / entry.loudnessRatio via lib/answerbar.js answerRows). null before a baseline.
export function replySummary(entry, base) {
  if (!entry || entry.missed || !base) return null;
  const rows = answerRows(entry, base);
  const get = (k) => rows.find((r) => r.key === k) || null;
  const pick = (r) => (r ? { value: r.value, frac: r.frac, tone: r.tone } : null);
  return { pace: pick(get('pace')), loud: pick(get('loud')) };
}

// The detection line drawn over the floor: a frame counts as voice this far above it (lib/vad.js).
export const onDb = () => VAD.onDb;

// The `?ears=1` demo switch.
export const earsParam = (search) => new URLSearchParams(search || '').get('ears') === '1';
