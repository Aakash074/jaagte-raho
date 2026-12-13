// Call pause: new check-ins wait ONLY while the device itself reports the mic busy or interrupted
// (a phone call took it). Pure functions; voice.js emits the signals, app.js holds the scheduler.
//
// Never on anything spoken: there is no text input here at all. "Phone pe hoon" is just a reply.
// Never touches an alarm: a pause cannot start while an alarm (or its SMS countdown) runs, and an
// alarm that starts during a pause runs as normal (the alarm branch comes first in driveLoop).
// Cap: after 15 minutes the hold ends and the normal ladder resumes (no mic -> the existing
// no-mic / tap-type path, so he still has to answer).

export const CALL_PAUSE = Object.freeze({ probeMs: 3000, capMs: 15 * 60 * 1000 });

// The device signals that mean "the mic is taken". Nothing else pauses.
export const BUSY_SIGNALS = Object.freeze([
  'audio-capture',          // SpeechRecognition error
  'track-mute',             // getUserMedia track 'mute'
  'track-ended',            // track 'ended' / readyState 'ended'
  'ctx-interrupted',        // AudioContext state 'interrupted' (iOS, phone call)
  'ctx-suspended',          // AudioContext 'suspended' without us suspending it, mid-trip
  'reopen-NotReadableError', // re-opening the mic failed: another app holds it
  'reopen-AbortError',
]);
export const isBusySignal = (signal) => BUSY_SIGNALS.includes(signal);

// A busy signal arrives. Returns the pause to keep (existing one, a new one, or null = no pause).
//   trip: { alarm } ; pause: current pause or null
export function startPause({ signal, trip, pause = null, now }) {
  if (!trip || !isBusySignal(signal)) return pause;
  if (trip.alarm) return pause; // never start in the middle of an alarm or its SMS countdown
  if (pause && !pause.capped) return pause; // already paused: keep the first start time (the cap counts from it)
  if (pause?.capped) return pause; // the cap was reached: the ladder runs, a later signal does not re-pause it
  return { since: now, reason: signal, lastProbe: now, capped: false };
}

// The scheduler asks each tick. 'hold' = new check-ins wait; 'cap' = 15 min passed, resume the normal
// ladder now (once); 'run' = no hold. An alarm always runs: the pause never holds it.
export function pauseStatus({ pause, trip, now }) {
  if (!pause || pause.capped) return 'run';
  if (trip?.alarm) return 'run';
  if (now - pause.since >= CALL_PAUSE.capMs) return 'cap';
  return 'hold';
}

export const probeDue = (pause, now) => Boolean(pause && !pause.capped && now - (pause.lastProbe ?? pause.since) >= CALL_PAUSE.probeMs);

// The mic is back: end the pause and ask for an IMMEDIATE check-in (tr.forceAt = now).
// With an alarm running, the alarm stays in charge and no extra check-in is forced.
export function micBack({ pause, trip, now }) {
  if (!pause) return { pause: null, forceAt: null };
  return { pause: null, forceAt: trip?.alarm ? null : now };
}
