// Dead-zone mode: no network (or the speech service is unreachable), so the recogniser cannot read
// words. Check-ins keep going on the on-device mic loudness only (getUserMedia + AnalyserNode work
// offline). Any voice above the noise floor in the window counts as "answered"; the answer is scored
// on latency and loudness only. Pure functions over mic RMS frames ({ t: ms, rms: 0..1 }).

import { noiseFloor, voiceThreshold, meanVoicedRms } from './signals.js';
import { latencyPoints, loudnessPoints, loudnessRatio, band, MAX } from './scoring.js';

export const VOICE_RUN_MS = 250;   // a check-in answer: at least this much voice (a click or cough is shorter)
export const ALARM_RUN_MS = 700;   // cancelling the alarm: longer than one alarm beep (~350 ms), so beeps never cancel it
export const MAX_GAP_MS = 200;     // gaps inside a word or between words; beeps are >300 ms apart
export const PROBE_MS = 60_000;    // online but the speech service failed: try it again after a minute
export const OFFLINE_LABEL = 'offline: voice heard, words not read';

// Threshold from the cabin frames just before listening. No ambient-peak term: those frames can hold
// our own question, which would push the threshold above his voice.
export function offlineThreshold(ambient) {
  return voiceThreshold(noiseFloor(ambient || []));
}

// Voiced stretches above threshold, joining gaps up to maxGapMs.
export function voiceSegments(frames, threshold, { from = -Infinity, maxGapMs = MAX_GAP_MS } = {}) {
  const segs = [];
  let cur = null;
  for (const f of frames) {
    if (f.t < from || f.rms <= threshold) continue;
    if (cur && f.t - cur.end <= maxGapMs) cur.end = f.t;
    else { cur = { start: f.t, end: f.t }; segs.push(cur); }
  }
  return segs;
}

// One step of a voice-only listen. Returns { done: false } while waiting, or
// { done: true, status: 'speech'|'silence', speechAt, lastAt }.
export function energyStep(frames, { from, now, threshold, maxWaitMs = 8000, silenceMs = 1500, minRunMs = VOICE_RUN_MS, maxSpeechMs = 15000 }) {
  const segs = voiceSegments(frames, threshold, { from });
  const first = segs.find((s) => s.end - s.start >= minRunMs);
  if (!first) {
    // a stretch still growing at the deadline gets a moment to qualify
    const growing = segs.length && now - segs[segs.length - 1].end <= MAX_GAP_MS;
    if (now - from > maxWaitMs && !(growing && now - from < maxWaitMs + 1500)) return { done: true, status: 'silence', speechAt: null, lastAt: null };
    return { done: false };
  }
  const lastAt = segs[segs.length - 1].end;
  if (now - lastAt > silenceMs || now - first.start > maxSpeechMs) return { done: true, status: 'speech', speechAt: first.start, lastAt };
  return { done: false };
}

// Use the voice-only listen? Offline: always. A simulated drop: always. Online after a speech-service
// failure: yes, until PROBE_MS has passed, then the recogniser is tried again.
export function useVoiceOnly({ online, dz, now, probeMs = PROBE_MS }) {
  if (!online) return true;
  if (!dz) return false;
  if (dz.why === 'simulated') return true;
  if (dz.why === 'speech') return now - dz.since < probeMs;
  return false; // 'offline' but the browser is back online: the normal path takes over
}

// Measures for a voice-only answer: latency from the end of our question, loudness of the voice.
export function offlineMeasures(frames, { questionEnd, speechAt, lastAt, threshold }) {
  const latencyMs = speechAt == null ? null : Math.max(0, Math.round(speechAt - questionEnd));
  const loudness = speechAt == null ? null : meanVoicedRms(frames, threshold, speechAt, lastAt);
  return {
    latencyMs, loudness: loudness || null, words: 0, wps: 0, durationMs: speechAt == null ? 0 : Math.round(lastAt - speechAt),
    peaksPerSec: null, pauseRatio: null, longestPauseMs: 0, confidence: null, short: false, onTopic: true,
    offline: true, noiseFloor: Math.round(threshold * 10000) / 10000,
  };
}

// Score on latency and loudness only. Pace and pauses cannot be measured fairly without words and are
// credited as "no change" (as the online scorer does when it has nothing fair to compare); "answered"
// is credited because a voice was heard, capped at 10 after a re-ask (as online). Same 0-100 scale and bands.
export function scoreOffline(m, base = null) {
  const lr = loudnessRatio(m, base);
  const parts = {
    latency: latencyPoints(m.latencyMs, base),
    pace: MAX.pace,
    pauses: MAX.pauses,
    loudness: loudnessPoints(lr),
    answered: m.reasked ? 10 : MAX.answered,
  };
  const score = parts.latency + parts.pace + parts.pauses + parts.loudness + parts.answered;
  const latencyRatio = base && m.latencyMs != null ? Math.round((m.latencyMs / Math.max(base.latencyMs || 0, 800)) * 100) / 100 : null;
  return { score, band: band(score), parts, paceRatio: null, loudnessRatio: lr, latencyRatio, offline: true };
}

export function offlineBreakdown(res, m) {
  const parts = [OFFLINE_LABEL, m.latencyMs == null ? 'latency —' : `latency ${(m.latencyMs / 1000).toFixed(1)} s${res.latencyRatio ? ` (${res.latencyRatio}x start)` : ''}`];
  if (res.loudnessRatio != null) parts.push(`loudness ${Math.round(res.loudnessRatio * 100)}% of start`);
  parts.push('pace and pauses not measured');
  return parts.join(' · ');
}
