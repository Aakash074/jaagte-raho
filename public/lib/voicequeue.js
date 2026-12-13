// One queue for everything Tara says (voice.js speak). Lines never overlap and never cut each
// other off: a line asked for while another is playing waits for it to finish.
// Only an urgent line (the alarm) pre-empts: the current line fades out (~150 ms) and any lines
// still waiting are dropped (they are stale by then). cancel() (tap "I'm awake", end trip, fatal
// error) stops at once and drops the waiting lines.
// A dropped line resolves { spoken: true, skipped: true, mode: 'skipped' } so the caller moves on.

export function createSpeechQueue({ play, fade = async () => {}, stopNow = () => {}, now = () => Date.now() }) {
  let tail = Promise.resolve();
  let epoch = 0;
  let current = null;
  let pending = 0; // asked for, not started yet
  const stats = { lines: 0, waited: 0, preempted: 0, skipped: 0 };

  function say(item, { urgent = false } = {}) {
    stats.lines += 1;
    if (urgent) epoch += 1;
    const my = epoch;
    const start = async () => {
      pending -= 1;
      if (my !== epoch) { stats.skipped += 1; return { spoken: true, skipped: true, endAt: now(), mode: 'skipped' }; }
      const me = { my };
      current = me;
      try { return await play(item); } finally { if (current === me) current = null; }
    };
    const busy = Boolean(current) || pending > 0;
    pending += 1;
    let p;
    if (urgent) {
      const prev = tail;
      p = (async () => {
        if (current) { stats.preempted += 1; await fade(); }
        await prev.catch(() => {});
        return start();
      })();
    } else {
      if (busy) stats.waited += 1;
      p = tail.then(start, start);
    }
    tail = p.catch(() => {});
    return p;
  }

  function cancel() { epoch += 1; stopNow(); }

  return { say, cancel, busy: () => Boolean(current), stats };
}
