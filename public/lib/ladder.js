// The no-answer ladder, made visible: question -> louder re-ask -> alarm -> SMS.
// Display only. A pure function of timestamps the check-in loop and the alarm already keep
// (when the question ended, when the re-ask started, alarm.since / escalateAt / escalated).
// It never owns a timer and never decides anything: the steps happen in app.js, this only
// reports where the trip is on the ladder. Node times come from timings() (demo SMS 30 s, real 46 s).

export const STEPS = ['ask', 'reask', 'alarm', 'sms'];

export function ladderNodes(t) {
  return [
    { key: 'ask', at: 0 },
    { key: 'reask', at: t.repeatAt },
    { key: 'alarm', at: t.alarmAt },
    { key: 'sms', at: t.escalateAt },
  ];
}

/**
 * @param {{ now:number, askedAt?:number|null, reaskAt?:number|null, alarm?:{since:number, escalateAt:number, escalated?:boolean, reason?:string}|null }} s
 * @param {ReturnType<import('./schedule.js').timings>} t
 * @returns {{ stage:string|null, elapsedMs:number|null, frac:number, total:number, nodes:Array<{key:string, at:number, pos:number, state:string}> }}
 *   state: 'done' | 'current' | 'next' | 'todo' | 'skipped'
 */
export function ladderState({ now, askedAt = null, reaskAt = null, alarm = null }, t) {
  const total = t.escalateAt;
  const base = ladderNodes(t).map((n) => ({ ...n, pos: n.at / total }));
  let stage = null;
  let elapsed = null;
  if (alarm) {
    // on the alarm the clock is the alarm's own: the SMS node is reached exactly when escalateAt passes
    const smsDone = Boolean(alarm.escalated) || now >= alarm.escalateAt;
    stage = smsDone ? 'sms' : 'alarm';
    elapsed = smsDone ? Math.max(total, t.alarmAt + (now - alarm.since)) : Math.min(total, t.alarmAt + Math.max(0, now - alarm.since));
  } else if (askedAt != null) {
    stage = reaskAt != null ? 'reask' : 'ask';
    // never run past a step that has not happened yet (the re-ask can start a moment late)
    elapsed = Math.min(Math.max(0, now - askedAt), stage === 'ask' ? t.repeatAt : t.alarmAt);
  }
  const idx = stage ? STEPS.indexOf(stage) : -1;
  // an alarm raised by slow answers (not by silence) never went through the re-ask
  const skippedReask = Boolean(alarm && alarm.reason && alarm.reason !== 'no-answer' && reaskAt == null);
  const nodes = base.map((n, i) => {
    let state = idx < 0 ? 'todo' : i < idx ? 'done' : i === idx ? 'current' : i === idx + 1 ? 'next' : 'todo';
    if (n.key === 'reask' && skippedReask && state === 'done') state = 'skipped';
    return { ...n, state };
  });
  const frac = elapsed == null ? 0 : Math.max(0, Math.min(1, elapsed / total));
  return { stage, elapsedMs: elapsed, frac, total, nodes };
}

// "19.0 s": the seconds cursor (desktop only; the phone strip shows no numbers)
export const cursorText = (ms) => (ms == null ? '' : `${(ms / 1000).toFixed(1)} s`);

// Escalation order (mentor #3): vibrate (with the re-ask) -> loud alarm -> a loud call-out to anyone else
// in the cab -> only then the SMS to his contact. The call-out is due CAB_LEAD_MS before the SMS time.
// The SMS waits for the call-out to have been spoken, but never more than CAB_GRACE_MS past its own
// time: silence always escalates, even if the call-out never plays.
export const CAB_LEAD_MS = 6000;
export const CAB_GRACE_MS = 15000;
export const cabDue = (a, now) => Boolean(a && !a.cabSaid && a.cabAt != null && now >= a.cabAt);
export function smsDue(a, now) {
  if (!a || a.escalated) return false;
  if (now < a.escalateAt) return false;
  if (a.cabAt == null || a.cabSaid) return true; // an alarm saved before this step existed: unchanged timing
  return now >= a.escalateAt + CAB_GRACE_MS;
}
