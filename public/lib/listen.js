// What one listen (or a whole listen window) means for the no-answer ladder.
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

/** How long to wait before asking again after a speech-down check-in (the schedule itself is unchanged). */
export const SPEECH_DOWN_RETRY_MS = 30_000;
