// Dead-zone mode: no network (or the speech service is unreachable), so the recogniser cannot read
// words. Check-ins keep going on the on-device mic loudness only (getUserMedia + AnalyserNode work
// offline). Any voice above the noise floor in the window counts as "answered"; the answer is scored
// on latency and loudness only. Pure functions over mic RMS frames ({ t: ms, rms: 0..1 }).

import { noiseFloor, voiceThreshold, meanVoicedRms } from './signals.js';
import { deadZoneEvidence, trackFloor } from './vad.js';
import { latencyPoints, loudnessPoints, loudnessRatio, band, MAX, isUnclear } from './scoring.js';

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

// THE "voice above the noise floor" check: the one place that decides whether his voice was heard
// (dead-zone answers, alarm cancel by voice, the live answer gauge). Swap point for lib/vad.js.
// frames should include ~3 s before `from` (the cabin floor); pass `threshold` to skip that.
// Band frames (voiceBand present, from the cab-noise chain in audio-chain.js): the decision is
// lib/vad.js deadZoneEvidence, the strict rule (2+ syllable-like segments, 600+ ms of voice and at
// least minRunMs, no held / two-tone pitch, not flat hiss, beeps and our own voice excluded), so a
// horn or rain can never answer for a silent driver. The RMS rule below is only the fallback for
// frames without band data. `first` is set only once the evidence is enough.
export function heardVoice(frames, { from, to = Infinity, threshold = null, minRunMs = VOICE_RUN_MS } = {}) {
  const thr = threshold ?? offlineThreshold(frames.filter((f) => f.t < from && f.t >= from - 3000));
  if (frames.some((f) => f.voiceBand != null)) {
    const ev = deadZoneEvidence(frames, trackFloor(frames, from), { from, to, minVoiceMs: minRunMs });
    return { threshold: thr, first: ev.answered ? ev.first : null, lastEnd: ev.lastEnd, evidence: ev };
  }
  const segs = voiceSegments(frames, thr, { from });
  const first = segs.find((s) => s.end - s.start >= minRunMs) || null;
  return { threshold: thr, first, lastEnd: segs.length ? segs[segs.length - 1].end : null };
}

// One step of a voice-only listen. Returns { done: false } while waiting, or
// { done: true, status: 'speech'|'silence', speechAt, lastAt, threshold }.
export function energyStep(frames, { from, now, threshold = null, maxWaitMs = 8000, silenceMs = 1500, minRunMs = VOICE_RUN_MS, maxSpeechMs = 15000 }) {
  const v = heardVoice(frames, { from, threshold, minRunMs });
  if (!v.first) {
    // a stretch still growing at the deadline gets a moment to qualify
    const growing = v.lastEnd != null && now - v.lastEnd <= MAX_GAP_MS;
    if (now - from > maxWaitMs && !(growing && now - from < maxWaitMs + 1500)) return { done: true, status: 'silence', speechAt: null, lastAt: null, threshold: v.threshold };
    return { done: false };
  }
  if (now - v.lastEnd > silenceMs || now - v.first.start > maxSpeechMs) return { done: true, status: 'speech', speechAt: v.first.start, lastAt: v.lastEnd, threshold: v.threshold };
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

// A listen that failed because the speech service needs the network: { status: 'error', error: 'network' },
// or the guardrail lane's { status: 'speech-down' } (also accepted: 'network'). All of these, and
// navigator.onLine === false, mean: dead zone.
export const isNetworkFailure = (r) => Boolean(r && (r.status === 'speech-down' || r.status === 'network' || (r.status === 'error' && (r.error === 'network' || r.error === 'speech-down'))));

// Does this reply count as an answer? Online: a clear reply with words (scoring.js isUnclear).
// Dead zone: any voice heard (status 'speech' from the voice-only listen). Silence never does, so the
// re-ask -> alarm -> SMS ladder runs exactly as online.
export function countsAsAnswer(r) {
  if (!r) return false;
  if (r.offline) return r.status === 'speech';
  return !isUnclear(r);
}

// ONE input precedence for every listen (app.js hear()):
//  (a) 'dead-zone': in a trip with a working mic, when offline, the speech service is down ('network' /
//      'speech-down', or tap/type was entered for 'network'), or the demo Network drop. The mic level decides;
//      the tap chips stay up as an extra way to answer.
//  (b) 'typed': no mic, mic denied, no recognition API, Dictation off (or a non-network typed reason, or
//      before the trip): tap / type only.
//  (c) 'voice': the recogniser.
// Silence reaches the alarm in every mode: (a) and (c) hear nothing -> the re-ask -> alarm -> SMS ladder runs.
// In (b) the app cannot hear him; L1's behaviour is kept: an untapped window times out as silence, so the
// same ladder still runs on time.
export const NO_MIC_REASONS = new Set(['unsupported', 'mic-denied', 'no-mic', 'dictation-off']);
export function inputMode({ typedWhy = null, online = true, dz = null, now = 0, micOk = true, inTrip = false } = {}) {
  if (typedWhy && NO_MIC_REASONS.has(typedWhy)) return 'typed';
  if (inTrip && micOk && (typedWhy === 'network' || useVoiceOnly({ online, dz, now }))) return 'dead-zone';
  if (typedWhy) return 'typed';
  return 'voice';
}
