// Bug-bash r6 regressions (reviews/quality-r6-bugbash.md). Browser timings are measured separately
// with the Playwright harness; these pin the logic and the code paths.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { saysNotOk, alarmDecision, matchIntent, parseName } from '../public/lib/intent.js';
import { smsView } from '../public/lib/sms.js';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const app = read('../public/app.js');
const data = JSON.parse(read('../public/lines.json'));
const body = (name) => { const i = app.indexOf(name); return app.slice(i, app.indexOf('\n}\n', i)); };

test('P1-1: after a tap nothing restarts: every beep restart in the alarm goes through resumeBeeps', () => {
  assert.match(app, /const alarmLive = \(\) => Boolean\(S\.trip\?\.alarm && !S\.trip\.alarm\.manual\);/);
  for (const fn of ['async function raiseAlarm', 'async function alarmTick']) assert.doesNotMatch(body(fn), /V\.startAlarm\(/, fn);
  assert.match(body('async function alarmTick'), /if \(a\.manual\) return cancelAlarm/);
  const tap = body('function tapOk');
  for (const call of ['V.stopAlarm()', 'V.cancelSpeech()', 'showAlarm(false)']) assert.ok(tap.includes(call), call);
  assert.match(app, /!a\.fast && !a\.manual\) \{ a\.fast = true;/); // the 20 s speed-up never restarts beeps after a tap
});

test('P1-2: sleepy answers with a negation elsewhere, and negated phrases that mean sleepy', () => {
  for (const t of ["I didn't eat anything, I'm sleepy", 'kuch nahi khaya, neend aa rahi hai', "I can't keep my eyes open",
    'not hungry, just tired', "I'm tired, no dinner yet", "I'm feeling sleepy, can't keep my eyes open", 'not hungry just tired', 'neend ruk nahi rahi']) assert.equal(saysNotOk(t), true, t);
  for (const t of ['I am not sleepy', 'neend nahi aa rahi', 'I am not tired', 'I had sleep before trip', 'ghar jaake so jaunga']) assert.equal(saysNotOk(t), false, t);
});

test('P1-3: a sleepy answer during calibration is not used for the baseline; break offered; baseline restarts', () => {
  const i = app.indexOf('if (calibrating && saysNotOk(reply.transcript))');
  assert.ok(i > 0 && i < app.indexOf('const res = scoreReply(m, calibrating'), 'checked before the sample is stored');
  const blk = app.slice(i, i + 600);
  assert.match(blk, /tr\.calibDone = 0; tr\.samples = \[\]; tr\.baseline = null;/);
  assert.match(blk, /handleCommand\(reply\.transcript, \['break'\]\)/);
});

test('P1-4: offline pauses check-ins truthfully; an alarm already running says SMS cannot go', () => {
  assert.match(data.ui.en.offlineBanner, /Questions go on, SMS sends when net is back/); // finale depth: dead-zone mode replaced the offline pause
  assert.doesNotMatch(app, /check-ins will wait/);
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) { assert.ok(data.ui[l].offlineBanner && data.lines[l].offlinePause && data.ui[l].sms.offline, l); }
  const loop = body('async function driveLoop');
  assert.ok(loop.indexOf('offlineHold(now)') > loop.indexOf('breakDueAt()'), 'break reminders run before the offline hold');
  assert.ok(loop.indexOf('offlineHold(now)') < loop.indexOf('runCheckin()'), 'check-ins wait while offline');
  assert.doesNotMatch(app, /if \(!reply && S\.offline\) \{/); // r7: an open question always finishes its ladder
  assert.match(app, /S\.onlineAt = Date\.now\(\) \+ 4000/); // resume after a short delay
  const v = smsView({ state: 'offline' }, '9812345610');
  assert.match(v.title, /can't be sent offline — call if you can/);
  assert.equal(v.links, true); // a phone call still works offline
});

test('P1-5: the demo profile is never saved, never offered as "same as last time", cleared at End trip', () => {
  assert.match(app, /!S\.profile\.demoPreset\) store\.set\('jr\.profile'/);
  assert.equal((app.match(/store\.set\('jr\.profile'/g) || []).length, 3); // setup (spoken consent) + setLang (guarded) + voice "change contact" (demo returns first)
  assert.match(app, /if \(!S\.profile \|\| S\.profile\.demoPreset\) return false;/);
  assert.match(app, /if \(saved\?\.demoPreset\) \{ store\.del\('jr\.profile'\); saved = null; \}/);
  assert.match(app, /saved\.consent === 'spoken'/);
  assert.match(app, /consentAt, consent: 'spoken' \}/);
  const end = body('function endTrip');
  assert.match(end, /if \(demo\) store\.del\('jr\.lastTrip'\)/);
  assert.match(end, /if \(demo\) \{ S\.profile = null;/);
});

test('P2: alarm replies "not tired" style cancel; triple repeats and "accha theek hai" cancel', () => {
  for (const t of ["I'm not tired", "I wasn't sleeping", "I don't feel sleepy", "I'm fine I'm fine I'm fine", 'accha theek hai']) assert.equal(alarmDecision(t, data.commands), 'cancel', t);
  for (const t of ["I'm not fine", 'neend aa rahi hai', 'hmm']) assert.notEqual(alarmDecision(t, data.commands), 'cancel', t);
});

test('P2: "hmm" never confirms a setup value; route clamped to 60 for SMS; greetings are not names', () => {
  assert.match(app, /S\.data\.yes\.filter\(\(w\) => !HMM\.has\(w\)\)/);
  assert.match(app, /route: clampRoute\(S\.profile\.routeEn \|\| ''\)/);
  const clamp = new Function(`${app.slice(app.indexOf('function clampRoute'), app.indexOf('async function escalate'))}; return clampRoute;`)();
  const long = 'Nagpur to Hyderabad via the old highway past the big bridge and then the long ghat road down';
  assert.ok([...clamp(long)].length <= 60);
  assert.match(clamp(long), /…$/);
  assert.equal(clamp('Nagpur → Hyderabad (NH44)'), 'Nagpur → Hyderabad (NH44)');
  assert.equal(parseName('Hi, I am Ramesh').name, 'Ramesh');
  assert.equal(parseName('Hello this is Ramesh').name, 'Ramesh');
});

test('P2: a confirmed chai break steps red down; "break later" is not a break', () => {
  assert.match(app, /if \(tr\.level === 'red'\) \{ tr\.level = 'amber'; tr\.midStreak = 0; tr\.redTwice = false; \}/);
  assert.equal(matchIntent("I'll take a break later", data.commands, ['break', 'help', 'ok']).intent, null);
  assert.equal(matchIntent('chai break', data.commands, ['break', 'help', 'ok']).intent, 'break');
});

test('P2: refresh while the SMS was sending re-sends with the same alert id', () => {
  assert.match(app, /if \(S\.trip\.alarm\.escalated && \(!S\.esc \|\| S\.esc\.state === 'sending'\)\) escalate\(S\.trip\.alarm\.reason, S\.trip\.alarm\.alertId\)/);
});

test('on a chai break only "help" is heard: "chai break" again does not re-ask', () => {
  assert.match(app, /await idle\(Math\.min\(tr\.pausedUntil - now, 8000\), \['help'\]\)/);
});
