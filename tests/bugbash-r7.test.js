// Bug-bash r7 regressions (reviews/quality-r7-bugbash.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { saysNotOk, alarmDecision, matchIntent, parseName, fill } from '../public/lib/intent.js';
import { alertText } from '../alerts.js';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const app = read('../public/app.js');
const data = JSON.parse(read('../public/lines.json'));
const body = (name) => { const i = app.indexOf(name); return app.slice(i, app.indexOf('\n}\n', i)); };

test('P1-1: English "asleep" phrasing is sleepy at check-in, in the alarm and between check-ins', () => {
  for (const t of ["I'm falling asleep", 'I almost fell asleep', "I'm half asleep", 'I fell asleep for a second', "I'm nodding off",
    'my eyes are heavy', 'I can barely keep awake', 'I could fall asleep any minute', "I'm dozing", "I'm falling asleep, eyes are heavy"]) {
    assert.equal(saysNotOk(t), true, `check-in: ${t}`);
    assert.equal(alarmDecision(t, data.commands), 'not-ok', `alarm: ${t}`);
    assert.equal(matchIntent(t, data.commands, ['break', 'help', 'ok']).intent, 'break', `between: ${t}`);
  }
  for (const t of ["I'm not sleepy", 'I slept well before the trip', 'tired of this traffic']) assert.equal(saysNotOk(t), false, t);
  for (const t of ["I'm not feeling good", 'I feel weak']) assert.equal(saysNotOk(t), true, t);
});

test('P1-2: only navigator.onLine === false pauses; a recogniser network error while online runs the ladder', () => {
  const hear = app.slice(app.indexOf("if (r.error === 'network') {"), app.indexOf("if (r.error === 'network') {") + 500);
  assert.match(hear, /if \(!navigator\.onLine\) goOffline\('browser'\);\s+else banner\('net', 'bad', UB\(\)\.speech, U\(\)\.speechUnreachable\);/);
  assert.doesNotMatch(app, /goOffline\('recogniser'\)/);
  assert.match(body('function offlineHold'), /return !navigator\.onLine \|\|/);
  assert.match(data.ui.en.speechUnreachable, /Can't make out your words — speech service not reachable/);
  // an open question is never held: no early return on offline inside the check-in
  assert.doesNotMatch(body('async function runCheckinInner'), /S\.offline/);
});

test('P1-3: an SMS that came due offline is sent on reconnect with the same alert id; status is kept', () => {
  const on = body('function goOnline');
  assert.match(on, /retryPendingSms\(\);/); // r8: pending or offline SMS re-sent with the same alert id
  assert.doesNotMatch(on.replace(/if \(a && !a\.escalated[^\n]*/, ''), /S\.esc = null/); // only a not-yet-due SMS state is cleared
  assert.match(app, /out = !navigator\.onLine \|\| S\.offline \? \{ state: 'offline'/);
});

test('P2: "no emergency" / "no help" are not help; "nahi, madad karo" still is', () => {
  for (const t of ['no emergency', 'no help', 'nahi emergency']) assert.notEqual(matchIntent(t, data.commands, ['break', 'help', 'ok']).intent, 'help', t);
  assert.equal(alarmDecision('nahi, madad karo', data.commands), 'help');
});

test('P2: 1 kilometre (singular); names refuse a negation; server cuts the route at a word boundary', () => {
  assert.equal(fill(data.lines.en.redDhaba, { km: 1, stop: 'Guru Kripa Dhaba' }), 'Guru Kripa Dhaba is 1 kilometre ahead.');
  assert.match(fill(data.lines.en.redDhaba, { km: 11, stop: 'X' }), /11 kilometres/);
  assert.equal(parseName('naam nahi bataunga').ok, false);
  const txt = alertText({ name: 'Raju', reason: 'no-answer', route: 'Nagpur to Hyderabad via the old highway past Medchal Secunderabad and the ring road', km: 123, time: Date.UTC(2026, 10, 29, 16) });
  assert.match(txt, /Route: Nagpur to Hyderabad via the old highway past Medchal…, approx km 123/);
});

test('P2: demo hrefs never carry the preset number; ?demo=1 is session-only; the alarm caption follows a language switch', () => {
  assert.match(app, /else \{ a\.removeAttribute\('href'\); a\.textContent = label; \}/);
  assert.match(app, /setDemo\(S\.demo, \{ persist: false \}\);/);
  assert.match(body('async function raiseAlarm'), /re: warn/);
  assert.match(app, /say\(L\(\)\.alarmCancelled, \{ re: /);
  assert.match(app, /!navigator\.onLine && !S\.dz && !S\.inCheckin && !tr\.pausedUntil \? U\(\)\.offlinePaused/); // depth: never 'Paused' in a dead zone (check-ins go on)
});
