// Timings. Real mode follows the spec in minutes; demo mode turns every minute into a second
// (intervals and break only). The no-answer ladder (8 s / 16 s / 46 s) and the scoring
// thresholds are already in seconds and stay the same in both modes, so a demo shows
// the real measurement, just with less waiting between questions.

const MIN = 60_000;

export function timings(demo = false) {
  const unit = demo ? 1000 : MIN; // one "minute"
  return {
    demo,
    unit,
    // calibration questions, from trip start (demo: right after the start line)
    calibAt: demo ? [500, 1000] : [2 * unit, 7 * unit],
    steady: 15 * unit,
    firstSteady: demo ? 2 * unit : 15 * unit, // demo: the first scored check-in comes soon after the baseline
    steadyNight: 10 * unit,         // 1 am - 5 am
    breakEvery: 120 * unit,         // scheduled break reminder every 2 h, whatever the score
    amber: 5 * unit,
    red: 5 * unit,
    chaiBreak: 20 * unit,
    repeatAt: 8_000,                // no reply: repeat louder in simpler words
    alarmAt: 16_000,                // no reply: rising alarm, counted as a miss
    escalateAt: 46_000,             // no reply: SMS the emergency contact
    silenceMs: 1_500,               // a reply ends after 1.5 s of quiet
    kmPerHour: 45,                  // average truck speed used to place him on the route
  };
}

export function isNight(date) {
  const h = date.getHours();
  return h >= 1 && h < 5;
}

export function intervalFor(level, date, t) {
  if (level === 'amber') return t.amber;
  if (level === 'red') return t.red;
  return isNight(date) ? t.steadyNight : t.steady;
}

// When the next question is due.
//  calibDone : how many calibration questions are already done
//  lastEnd   : ms timestamp the previous check-in ended (or trip start)
export function nextCheckinAt({ startedAt, calibDone, lastEnd, level, now = Date.now(), scoredDone = 1 }, t) {
  if (calibDone < t.calibAt.length) return Math.max(startedAt + t.calibAt[calibDone], lastEnd + 1500);
  if (scoredDone === 0 && level === 'steady') return lastEnd + t.firstSteady;
  return lastEnd + intervalFor(level, new Date(now), t);
}

// Estimated km travelled. Without GPS on the web prototype we place him on the route
// by trip time at an average speed (demo: one second counts as one minute).
export function kmTravelled(elapsedMs, t) {
  const hours = (elapsedMs / t.unit) / 60;
  return hours * t.kmPerHour;
}
