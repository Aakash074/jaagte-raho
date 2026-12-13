// The "Why" decision trace: the last few decisions as rows a mentor can read,
// heard -> read as -> rule -> action. Pure and display-only: it re-reads the trip log and
// events the app already writes. It decides nothing; the wording mirrors lib/levels.js,
// lib/scoring.js and the no-answer ladder in app.js.

const sec = (ms) => (ms / 1000).toFixed(1);
const LEVEL = { steady: 'no change', amber: 'amber', red: 'red' };
const BAND = { steady: 'like your usual', mid: 'slower than usual', bad: 'much slower than usual' };

// "answered in 2.4 s · your usual 1.6 s" (or "typed: not timed")
export function replyTime(e) {
  if (e.missed) return 'no answer';
  if ((e.typed || e.source === 'typed') && e.latencyMs == null) return 'typed: not timed';
  if (e.latencyMs == null) return 'reply time not measured';
  const usual = e.baseline?.latencyMs;
  return usual ? `answered in ${sec(e.latencyMs)} s · your usual ${sec(usual)} s` : `answered in ${sec(e.latencyMs)} s`;
}

// Which level rule fired (lib/levels.js applyBand / applyMiss)
function levelRule(e) {
  const b = e.levelBefore, a = e.levelAfter;
  if (e.missed) return 'no answer → red from any level';
  if (e.saidNotOk && b === 'steady') return 'said not OK → at least amber';
  if (b === a) return a === 'red' && e.band !== 'steady' ? 'still slow at red → stays red' : `level stays ${LEVEL[a]}`;
  if (b === 'steady' && a === 'amber') return '1 slower answer → amber';
  if (b === 'steady' && a === 'red') return 'much slower answer → red';
  if (b === 'amber' && a === 'red') return e.band === 'mid' ? '2 slower answers in a row → red' : 'much slower answer → red';
  if (a === 'amber' && b === 'red') return 'good answer → down to amber';
  if (a === 'steady' && b === 'amber') return 'good answer → back to no change';
  return `${LEVEL[b]} → ${LEVEL[a]}`;
}

function checkinRow(e, calIndex) {
  const heard = e.missed ? null : e.transcript;
  const source = e.missed ? null : e.source || 'voice';
  if (e.kind === 'calibration' && !e.missed) {
    return { at: e.at, heard, source, reply: replyTime(e), readAs: `start-of-trip answer ${calIndex} of 2`, rule: 'builds your usual pace', action: calIndex >= 2 ? 'your usual is set' : 'one more to go', level: 'steady' };
  }
  const rules = [];
  if (e.missed) rules.push('no answer by 8 s → asked again louder; none by 16 s → alarm');
  else {
    if (e.reasked) rules.push('no clear answer by 8 s → asked again louder');
    const lat = e.latencyRatio != null && e.baseline?.latencyMs && e.latencyMs != null && e.latencyRatio >= 1.2
      ? `answer slower than usual +${sec(e.latencyMs - e.baseline.latencyMs)} s` : replyTime(e);
    rules.push(lat);
  }
  rules.push(levelRule(e));
  const readAs = e.missed ? 'no answer' : e.saidNotOk ? 'says not OK' : `${BAND[e.band === 'bad' ? 'bad' : e.band] || e.band} · ${e.score}/100`;
  let action;
  if (e.missed || (e.levelAfter === 'red' && e.band !== 'steady' && !e.saidNotOk)) action = 'alarm';
  else if (e.saidNotOk) action = 'offered a 20-minute break';
  else if (e.levelAfter === 'amber') action = 'amber: asks again in 5 min, names the next dhaba';
  else if (e.levelAfter === 'red') action = 'red: asks again in 5 min';
  else action = 'next check-in at the normal gap';
  return { at: e.at, heard, source, reply: replyTime(e), readAs, rule: rules.join(' · '), action, level: e.levelAfter };
}

function eventRow(ev) {
  const src = ev.source || 'voice';
  switch (ev.type) {
    case 'alarm-cancelled':
      if (ev.heard === '(tapped)') return { at: ev.at, heard: null, source: 'tap', readAs: '"I\'m awake" button', rule: 'button always ends the alarm', action: `alarm off after ${Math.round((ev.afterMs || 0) / 1000)} s`, level: 'red' };
      return { at: ev.at, heard: ev.heard, source: src, readAs: "I'm awake / I'm fine", rule: 'cancel phrase during the alarm', action: `alarm off after ${Math.round((ev.afterMs || 0) / 1000)} s`, level: 'red' };
    case 'alarm-tap':
      return { at: ev.at, heard: null, source: 'tap', readAs: '"I\'m awake" button', rule: 'button always ends the alarm', action: `alarm off after ${Math.round((ev.afterMs || 0) / 1000)} s`, level: 'red' };
    case 'alarm-reply':
      return { at: ev.at, heard: ev.heard, source: src, readAs: ev.kept ? 'not OK (sleepy / unwell)' : 'not a cancel', rule: ev.kept ? 'not OK never cancels the alarm' : 'only a clear "I\'m awake / I\'m fine" cancels', action: ev.kept ? 'alarm stays, warning repeated' : 'alarm stays', level: 'red' };
    case 'command':
      return { at: ev.at, heard: ev.heard, source: src, readAs: `asks for: ${ev.intent === 'ok' ? 'a check-in now' : ev.intent}`, rule: ev.intent === 'help' ? 'an SMS outside the alarm needs a spoken yes' : ev.intent === 'break' ? 'every break is confirmed first' : 'command heard between questions', action: ev.intent === 'ok' ? 'check-in now' : 'asks to confirm', level: null };
    case 'help-declined': return { at: ev.at, heard: ev.heard, source: src, readAs: 'no to the SMS', rule: 'no clear yes → nothing sent', action: 'no SMS', level: null };
    case 'break-declined': return { at: ev.at, heard: null, source: src, readAs: 'no to the break', rule: 'no clear yes → no break', action: 'trip goes on', level: null };
    case 'sms':
      return { at: ev.at, heard: null, source: null, readAs: ev.reason === 'help' ? 'asked for help' : 'no cancel in time', rule: ev.reason === 'help' ? 'help + yes → SMS' : 'alarm unanswered → SMS step', action: ev.state === 'demo-off' ? 'SMS preview shown (demo, nothing sent)' : `SMS ${ev.state}`, level: 'red' };
    case 'typed-mode':
      return { at: ev.at, heard: null, source: null, readAs: ev.why === 'network' ? 'speech service failing' : 'no mic or no speech recognition', rule: 'voice unavailable → tap / type, same checks', action: 'answers by tap or text', level: null };
    default: return null;
  }
}

/** Newest first, at most `limit` rows. */
export function traceRows(trip, { limit = 5 } = {}) {
  if (!trip) return [];
  const rows = [];
  let cal = 0;
  for (const e of trip.log || []) {
    if (e.kind === 'calibration' && !e.missed) cal++;
    rows.push(checkinRow(e, cal));
  }
  for (const ev of trip.events || []) { const r = eventRow(ev); if (r) rows.push(r); }
  return rows.filter(Boolean).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, limit);
}

// One-line verdict for the collapsed summary: the newest row.
export function verdict(rows) {
  const r = rows[0];
  if (!r) return 'Nothing decided yet. Rows appear as you answer.';
  return `${r.readAs} → ${r.action}`;
}
