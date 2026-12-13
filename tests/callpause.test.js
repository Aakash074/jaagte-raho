// Call pause: new check-ins wait ONLY while the device reports the mic busy (a phone call).
// Never on anything spoken; never touches a running alarm or its SMS countdown; 15-minute cap.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CALL_PAUSE, BUSY_SIGNALS, isBusySignal, startPause, pauseStatus, probeDue, micBack, onVisibility } from '../public/lib/callpause.js';
import { matchIntent, saysNotOk, alarmDecision } from '../public/lib/intent.js';
import { applyBand } from '../public/lib/levels.js';
import { timings } from '../public/lib/schedule.js';
import { ladderState } from '../public/lib/ladder.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const D = JSON.parse(read('../public/lines.json'));
const app = read('../public/app.js');
const voice = read('../public/voice.js');
const MIN = 60_000;

test('every device busy-mic signal pauses a running trip', () => {
  assert.deepEqual([...BUSY_SIGNALS], ['audio-capture', 'track-mute', 'track-ended', 'ctx-interrupted', 'ctx-suspended', 'reopen-NotReadableError', 'reopen-AbortError']);
  for (const signal of BUSY_SIGNALS) {
    const p = startPause({ signal, trip: { alarm: null }, now: 1000 });
    assert.deepEqual(p, { since: 1000, reason: signal, lastProbe: 1000, capped: false }, signal);
    assert.equal(pauseStatus({ pause: p, trip: { alarm: null }, now: 5000 }), 'hold');
  }
  // anything else does not
  for (const signal of ['network', 'no-speech', 'not-allowed', 'aborted', 'reopen-NotAllowedError', '', undefined]) {
    assert.equal(startPause({ signal, trip: { alarm: null }, now: 1 }), null, String(signal));
  }
  assert.equal(startPause({ signal: 'track-mute', trip: null, now: 1 }), null); // no trip: nothing to pause
  // a second signal keeps the first start time (the cap counts from the first)
  const p = startPause({ signal: 'track-mute', trip: { alarm: null }, now: 1000 });
  assert.equal(startPause({ signal: 'ctx-interrupted', trip: { alarm: null }, pause: p, now: 9000 }), p);
});

test('voice.js emits the busy signals only from device events', () => {
  assert.match(voice, /if \(ev\.error === 'audio-capture'\) micBusy\('audio-capture'\);/);
  assert.match(voice, /track\.addEventListener\('mute', \(\) => micBusy\('track-mute'\)\);/);
  assert.match(voice, /if \(track\.readyState === 'ended'\) micBusy\('track-ended'\);/);
  assert.match(voice, /micBusy\('track-ended'\);/);
  assert.match(voice, /else if \(st === 'interrupted'\) micBusy\('ctx-interrupted'\);/);
  assert.match(voice, /else if \(st === 'suspended' && ctxWasRunning\) micBusy\('ctx-suspended'\);/);
  assert.match(voice, /if \(err\.name === 'NotReadableError' \|\| err\.name === 'AbortError'\) micBusy\(`reopen-\$\{err\.name\}`\);/);
  // micBusy is never called with a transcript
  const calls = [...voice.matchAll(/micBusy\(([^)]*)\)/g)].map((m) => m[1]).filter((a) => a !== 'signal');
  for (const a of calls) assert.match(a, /^'[a-z-]+'$|^`reopen-\$\{err\.name\}`$/, a);
});

test('a spoken "phone pe hoon" does NOT pause and does not relax amber or red', () => {
  // the call pause has no text input at all: only device signal names
  for (const said of ['phone pe hoon', 'call pe hoon', 'फ़ोन पे हूँ', 'कॉल पे हूँ', 'ਫ਼ੋਨ ਤੇ ਹਾਂ', 'போன்ல இருக்கேன்', 'main call pe hoon, baad mein']) {
    assert.equal(isBusySignal(said), false, said);
    assert.equal(startPause({ signal: said, trip: { alarm: null }, now: 1 }), null, said);
    assert.equal(matchIntent(said, D.commands, Object.keys(D.commands)).intent, null, said); // not a break, not ok, not help
    assert.equal(saysNotOk(said), false, said);
    assert.notEqual(alarmDecision(said, D.commands), 'cancel', said); // never cancels an alarm either
  }
  // amber / red stay where the band puts them: a slow "phone pe hoon" reply keeps amber, a bad one red
  assert.notEqual(applyBand({ level: 'red', midStreak: 0 }, 'bad').level, 'steady');
  assert.notEqual(applyBand({ level: 'amber', midStreak: 1 }, 'bad').level, 'steady');
  // app.js has no spoken call/phone handling and starts a pause only from V.onMicBusy
  assert.doesNotMatch(app, /phone pe|call pe|फ़ोन पे|कॉल पे/i);
  assert.equal((app.match(/startPause\(/g) || []).length, 1);
  assert.match(app, /V\.onMicBusy\(\(signal\) => \{\n\s*if \(!S\.trip \|\| S\.phase !== 'trip' \|\| S\.typed\) return;\n[^]*?const p = startPause\(\{ signal,/);
});

test('mic back -> the pause ends and an IMMEDIATE check-in runs', () => {
  const p = startPause({ signal: 'ctx-interrupted', trip: { alarm: null }, now: 0 });
  assert.equal(probeDue(p, 2999), false);
  assert.equal(probeDue(p, 3000), true); // probe every 3 s
  assert.equal(CALL_PAUSE.probeMs, 3000);
  assert.deepEqual(micBack({ pause: p, trip: { alarm: null }, now: 42_000 }), { pause: null, forceAt: 42_000 });
  assert.equal(pauseStatus({ pause: null, trip: { alarm: null }, now: 42_001 }), 'run');
  // app.js: a successful probe clears the banner and sets tr.forceAt (dueAt returns forceAt first)
  assert.match(app, /if \(await V\.probeMic\(\)\) \{\n\s*const back = micBack\(/);
  assert.match(app, /S\.callPause = back\.pause; banner\('call'\);/);
  assert.match(app, /if \(back\.forceAt\) S\.trip\.forceAt = back\.forceAt;/);
  assert.match(app, /if \(tr\.forceAt\) return tr\.forceAt;/);
});

test('the 15-minute cap holds: the ladder resumes even with the mic still busy', () => {
  assert.equal(CALL_PAUSE.capMs, 15 * MIN);
  const p = startPause({ signal: 'track-mute', trip: { alarm: null }, now: 0 });
  assert.equal(pauseStatus({ pause: p, trip: { alarm: null }, now: 15 * MIN - 1 }), 'hold');
  assert.equal(pauseStatus({ pause: p, trip: { alarm: null }, now: 15 * MIN }), 'cap');
  const capped = { ...p, capped: true };
  assert.equal(pauseStatus({ pause: capped, trip: { alarm: null }, now: 15 * MIN + 1 }), 'run');
  assert.equal(probeDue(capped, 99 * MIN), false);
  // a new busy signal after the cap cannot start another 15 minutes
  assert.equal(startPause({ signal: 'track-mute', trip: { alarm: null }, pause: capped, now: 20 * MIN }), capped);
  assert.equal(pauseStatus({ pause: capped, trip: { alarm: null }, now: 30 * MIN }), 'run');
  // app.js: on cap the hold ends and a check-in is due now (no mic -> existing no-mic / tap-type path)
  assert.match(app, /if \(st === 'cap'\) \{ S\.callPause\.capped = true; banner\('call'\); event\('call-pause-cap'\); S\.trip\.forceAt = now; return false; \}/);
});

test('a pause never touches a running alarm or its SMS countdown', () => {
  const t = timings(false);
  const alarm = { since: 16_000, escalateAt: 46_000, reason: 'no-answer' };
  // cannot start during an alarm or the SMS countdown
  assert.equal(startPause({ signal: 'audio-capture', trip: { alarm }, now: 20_000 }), null);
  assert.equal(startPause({ signal: 'track-ended', trip: { alarm: { ...alarm, escalated: true } }, now: 50_000 }), null);
  // an alarm that starts while paused is never held
  const p = startPause({ signal: 'track-mute', trip: { alarm: null }, now: 0 });
  assert.equal(pauseStatus({ pause: p, trip: { alarm }, now: 20_000 }), 'run');
  assert.deepEqual(micBack({ pause: p, trip: { alarm }, now: 21_000 }), { pause: null, forceAt: null }); // the alarm stays in charge
  // the ladder clock still reaches the SMS step on time
  assert.equal(ladderState({ now: 46_000, askedAt: 0, reaskAt: 8000, alarm }, t).stage, 'sms');
  // driveLoop: the alarm branch comes before the call-pause hold, so alarmTick (I'm awake, SMS timer) always runs
  const loop = app.slice(app.indexOf('async function driveLoop'), app.indexOf('// Between questions the mic listens'));
  const iAlarm = loop.indexOf('if (tr.alarm) { await alarmTick(); continue; }');
  const iHold = loop.indexOf('if (await callPauseHold(now)) { await sleep(1000); continue; }');
  assert.ok(iAlarm > 0 && iHold > iAlarm, 'alarm branch first');
  // nothing in the call-pause code touches the alarm, escalation or the awake button
  const cp = app.slice(app.indexOf('V.onMicBusy('), app.indexOf('// ---------------------------------------------------------------- one tab only'));
  assert.doesNotMatch(cp, /stopAlarm|alarm\s*=|escalate|cancelAlarm|awake/);
});

test('banner copy in all 4 languages (no banned words)', () => {
  assert.deepEqual(D.ui.hi.banners.callPause, ['फ़ोन पर बात चल रही है', 'रुका है']);
  for (const l of ['en', 'hi', 'pa', 'ta']) {
    const c = D.ui[l].banners.callPause;
    assert.equal(c.length, 2, l);
    const BANNED = ['c2FmZQ==', 'ZHJvd3NpbmVzcw==', 'ZmF0aWd1ZQ==', 'YWxjb2hvbA==', 'ZGl6emluZXNz', 'Y28tZHJpdmVy', 'c2FhdGhp', 'aHVtc2FmYXI='].map((b) => Buffer.from(b, 'base64').toString());
    for (const w of BANNED) assert.ok(!c.join(' ').toLowerCase().includes(w), l);
  }
  assert.match(app, /banner\('call', 'warn', \.\.\.UB\(\)\.callPause\)/);
});

// ---------- screen lock is not a call (visibility rule) ----------

test('visible + busy mic pauses', () => {
  for (const signal of BUSY_SIGNALS) {
    const p = startPause({ signal, trip: { alarm: null }, now: 1000, visible: true });
    assert.equal(p.reason, signal);
    assert.equal(pauseStatus({ pause: p, trip: { alarm: null }, now: 4000, visible: true }), 'hold');
  }
  // app.js passes the real page visibility
  assert.match(app, /const visible = document\.visibilityState === 'visible';/);
  assert.match(app, /const p = startPause\(\{ signal, trip: S\.trip, pause: S\.callPause, now: Date\.now\(\), visible \}\);/);
});

test('hidden + busy mic does NOT pause (screen lock / background), and clears any pause', () => {
  for (const signal of BUSY_SIGNALS) assert.equal(startPause({ signal, trip: { alarm: null }, now: 1000, visible: false }), null, signal);
  const p = startPause({ signal: 'track-mute', trip: { alarm: null }, now: 0, visible: true });
  assert.equal(startPause({ signal: 'ctx-suspended', trip: { alarm: null }, pause: p, now: 5000, visible: false }), null);
  // app.js: hidden -> end the pause, never start one
  assert.match(app, /if \(!visible\) \{ if \(S\.callPause\) endCallPause\('hidden'\); return; \}/);
});

test('the page going hidden during a call pause ends it; the ladder runs', () => {
  const p = startPause({ signal: 'ctx-interrupted', trip: { alarm: null }, now: 0, visible: true });
  assert.equal(pauseStatus({ pause: p, trip: { alarm: null }, now: 60_000, visible: false }), 'end');
  assert.deepEqual(onVisibility({ pause: p, trip: { alarm: null }, visible: false, now: 60_000 }), { pause: null, forceAt: null, ended: true });
  // app.js: both the scheduler tick and the visibilitychange handler end it
  assert.match(app, /if \(st === 'end'\) \{ endCallPause\('hidden'\); return false; \}/);
  assert.match(app, /pauseStatus\(\{ pause: S\.callPause, trip: S\.trip, now, visible: document\.visibilityState === 'visible' \}\)/);
  assert.match(app, /if \(vis\.ended\) endCallPause\('hidden'\);/);
  assert.match(app, /function endCallPause\(why\) \{ S\.callPause = null; banner\('call'\);/);
});

test('visible again -> an immediate check-in and the wake lock re-acquired', () => {
  assert.deepEqual(onVisibility({ pause: null, trip: { alarm: null }, visible: true, now: 99_000 }), { pause: null, forceAt: 99_000, ended: false });
  // an alarm already running stays in charge (no extra check-in over it)
  assert.equal(onVisibility({ pause: null, trip: { alarm: { since: 1 } }, visible: true, now: 99_000 }).forceAt, null);
  assert.equal(onVisibility({ pause: null, trip: null, visible: true, now: 1 }).forceAt, null);
  const h = app.slice(app.indexOf("document.addEventListener('visibilitychange'"), app.indexOf('// Offline: check-ins pause'));
  assert.match(h, /if \(vis\.forceAt && S\.phase === 'trip' && !S\.inCheckin\) \{ S\.trip\.forceAt = vis\.forceAt; stopHearing\(\); \}/);
  assert.match(h, /requestWakeLock\(\);/);
});
