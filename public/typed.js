// Tap / type answers: the fallback when this browser has no speech recognition, the mic is
// denied or missing, or recognition keeps failing (venue Wi-Fi). Not a second pipeline:
// a typed or tapped answer comes back in the same shape as V.listen(), so it goes through the
// same intent matching, guardrails, scoring, alarm and SMS logic as a spoken one.
// The only difference: source 'typed', and only the reply delay (to the first keystroke / tap) is timed.

// One pending answer at a time, like one recognition session at a time.
export function createTypedInput({ now = () => performance.now(), setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let pending = null;
  let firstAt = null;
  function settle(r) {
    if (!pending) return false;
    const p = pending;
    pending = null;
    clearTimer(p.timer);
    p.resolve(r);
    return true;
  }
  return {
    // Same contract as V.listen(): resolves { status: 'speech'|'silence'|'cancelled', transcript, ... }
    listen({ maxWaitMs = 8000 } = {}) {
      settle({ status: 'cancelled', transcript: '', source: 'typed' });
      const startedAt = now();
      firstAt = null;
      return new Promise((resolve) => {
        const timer = setTimer(() => settle({ status: 'silence', transcript: '', startedAt, speechAt: null, lastAt: null, confidence: null, source: 'typed' }), Math.max(0, maxWaitMs));
        pending = { resolve, timer, startedAt };
      });
    },
    // the first keystroke marks when the answer started: the reply delay is scored from it
    keystroke() { if (pending && firstAt == null) firstAt = now(); },
    submit(text, via = 'typed') {
      const t = String(text ?? '').replace(/\s+/g, ' ').trim();
      if (!t || !pending) return false;
      const at = now();
      return settle({ status: 'speech', transcript: t, confidence: null, startedAt: pending.startedAt, speechAt: firstAt ?? at, lastAt: at, source: 'typed', via });
    },
    cancel() { return settle({ status: 'cancelled', transcript: '', source: 'typed' }); },
    get waiting() { return Boolean(pending); },
  };
}

// The chips for what the app is waiting for. Every chip's text is a phrase the existing
// intent matchers already understand (tests/typed.test.js checks each one through them).
//   ctx: 'answer' (a check-in question) | 'yn' (yes/no, confirms) | 'alarm' | 'idle' | 'start' | 'free'
export function chipsFor(ctx, ui) {
  const t = ui.typed;
  const ok = { label: ui.okBtn, text: ui.okBtn, kind: 'ok' };
  const notOk = { label: t.notOk, text: t.notOk, kind: 'not-ok' };
  switch (ctx) {
    case 'yn': return [{ label: t.yes, text: t.yes, kind: 'yes' }, { label: t.no, text: t.no, kind: 'no' }];
    case 'alarm': return [ok, notOk];
    case 'idle': return [{ label: t.brk, text: t.brk, kind: 'break' }];
    case 'start': return [{ label: ui.start, text: 'start', kind: 'start' }]; // 'start' is in commands.start for every language
    case 'free': return [];
    default: return [...t.answers.map((a) => ({ label: a, text: a, kind: 'answer' })), ok, notOk];
  }
}

// Recognition errors that mean "voice will not work here": go to tap / type straight away.
export const NO_VOICE_ERRORS = new Set(['unsupported', 'mic-denied', 'no-mic', 'dictation-off']);

// Which banner line explains it: the advice must match the cause (an iPhone with Dictation off is not a mic permission problem).
export function bannerKey(why, ua = '') {
  const ios = /iPhone|iPad|iPod/.test(ua);
  if (why === 'network') return 'netBanner';
  if (why === 'dictation-off') return 'dictationBanner';
  if (why === 'unsupported' && ios) return 'iosBanner';
  return 'banner';
}
// Anything else (network, language, busy, restart): after this many failures in a row.
export const ERRORS_BEFORE_TYPED = 2;
