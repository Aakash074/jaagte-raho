// What one listen (or a whole listen window) means for the no-answer ladder.
import { noiseFloor, voiceThreshold, voiceOnset } from './signals.js';
import { voiceHeard, trackFloor } from './vad.js';

// Finale audit P0-5: Chrome returns error 'network' when its speech service is unreachable even though the
// browser is online (captive or flaky venue wifi, Brave). Nobody heard him, so it must not count as
// "no answer" toward the alarm or the SMS. Offline (navigator.onLine false) keeps its own path (goOffline).

export const SPEECH_DOWN = 'speech-down';

/** One V.listen() result -> 'speech' | 'silence' | 'error' | 'speech-down'. */
export function classifyListen(r, { online = true } = {}) {
  if (!r || !r.status) return 'silence';
  if (r.status === 'error' && r.error === 'network' && online) return SPEECH_DOWN;
  return r.status;
}

/** A listen window reached its deadline with no speech. last: classifyListen() of the last attempt. */
export function windowEnd(last) {
  return last === SPEECH_DOWN ? { status: SPEECH_DOWN, transcript: '' } : { status: 'silence', transcript: '' };
}

/** Does a window that ended without a usable reply advance the miss ladder (re-ask -> alarm -> SMS)? */
export const countsAsMiss = (status) => status !== SPEECH_DOWN && status !== 'speech';

/**
 * Dead-zone decision for a speech-down window: the recogniser could not hear him, so the on-device mic level
 * decides. Sustained voice above the cabin floor inside [from, to] = 'answered' (not scored, no words);
 * no voice = 'miss' (the ladder goes on: re-ask -> alarm -> SMS, so a silent driver still escalates).
 * No mic meter or too few frames = 'miss' too, the old behaviour: never pause on missing evidence.
 * frames: mic RMS frames { t, rms } (V.framesBetween); ambient: frames before the question.
 */
export function deadZoneDecision(frames, { from, to, ambient = [], meterRunning = true, minVoiceMs = 400 } = {}) {
  if (!meterRunning || !Array.isArray(frames)) return 'miss';
  const win = frames.filter((f) => f.t >= from && f.t <= to);
  if (win.length < 10) return 'miss';
  // band frames from the cab-noise chain: the strict dead-zone evidence of lib/vad.js (2+ syllable-like
  // segments, 600+ ms of voice, no held pitch, alarm beeps and our own voice excluded)
  if (win.some((f) => f.voiceBand != null)) return voiceHeard(frames, trackFloor(frames, from), { from, to }) ? 'answered' : 'miss';
  const floor = noiseFloor(ambient.length >= 10 ? ambient : win);
  const thr = voiceThreshold(floor, ambient.length >= 10 ? ambient : null);
  return voiceOnset(win, thr, { from, minRunMs: minVoiceMs }) != null ? 'answered' : 'miss';
}
