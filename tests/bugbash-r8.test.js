// Bug-bash r8 regressions (reviews/quality-r8-bugbash.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { alertText } from '../alerts.js';
import { parseRoute, saysNotOk, matchIntent } from '../public/lib/intent.js';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const app = read('../public/app.js');
const voice = read('../public/voice.js');
const D = JSON.parse(read('../public/lines.json'));
const body = (name) => { const i = app.indexOf(name); return app.slice(i, app.indexOf('\n}\n', i)); };
const t = Date.UTC(2026, 10, 29, 16);

test('P1-1: the reviewer\'s names and routes keep their vowel signs', () => {
  const txt = alertText({ name: 'रमेश', reason: 'no-answer', route: 'नागपुर से हैदराबाद', km: 12, time: t });
  assert.match(txt, /रमेश/); assert.match(txt, /नागपुर से हैदराबाद/);
  assert.doesNotMatch(txt, /नगपर स हदरबद/);
  assert.match(alertText({ name: 'ਰਮੇਸ਼', reason: 'help', route: '', km: 1, time: t }), /ਰਮੇਸ਼/);
  assert.match(alertText({ name: 'ரமேஷ்', reason: 'help', route: '', km: 1, time: t }), /ரமேஷ்/);
});

test('P1-2: a network-class failure stays pending and is retried with the same alert id', () => {
  assert.match(app, /if \(out\.state === 'offline' \|\| \(out\.state === 'failed' && \/network\|reach\/i\.test\(out\.reason \|\| ''\)\)\) out\.pending = true;/);
  const retry = body('function retryPendingSms');
  assert.match(retry, /S\.esc\?\.pending \|\| S\.esc\?\.state === 'offline'/);
  assert.match(retry, /escalate\(a\.reason, a\.alertId\)/); // same alert id: the server never double-sends
  assert.match(body('function goOnline'), /retryPendingSms\(\)/);
  assert.match(app, /if \(S\.esc\?\.pending && now - \(S\.esc\.at \|\| 0\) > 15000\) retryPendingSms\(\);/); // also without an 'online' event
});

test('P1-3: after a refresh a queued SMS is restored and sent once online', () => {
  assert.match(app, /else if \(S\.trip\.alarm\.escalated && \(S\.esc\.pending \|\| S\.esc\.state === 'offline'\)\) retryPendingSms\(\);/);
  assert.match(body('function goOnline'), /if \(!S\.offline\) \{ banner\('net'\); retryPendingSms\(\); return; \}/); // a fresh page is never "offline"
});

test('P1-4: the alarm is audible at once with or without a voice', () => {
  const raise = body('async function raiseAlarm');
  assert.ok(raise.indexOf('resumeBeeps({ rampSec: 10 })') < raise.indexOf('await say(warn()'), 'beeps start before the spoken warning');
  assert.match(voice, /beep\(\); \/\/ the first beep now/);
  assert.match(body('async function say'), /if \(!voiced && V\.voicesReadyNow\(\)\) V\.chime\(\);/); // re-ask chimes at its start without a voice
  assert.match(app, /const duck = \(\) => \{ if \(V\.hasVoice\(code\(\)\)\) V\.stopAlarm\(\); \};/);
  assert.doesNotMatch(body('async function alarmTick'), /V\.stopAlarm\(\)/); // never silenced for a line nobody will hear
});

test('P1-5: an unended demo trip is never offered on a plain visit', () => {
  assert.match(body('function bootStartScreen'), /if \(saved\?\.profile\?\.demoPreset && !S\.demo\) \{ store\.del\('jr\.trip'\); saved = null; \}/);
});

test('P2: demo contact never masked in log or export; alarm plate re-localised; emoji route; plate keeps its size; phrases', () => {
  assert.equal((app.match(/p\.demoPreset \? 'demo contact' : maskPhone\(p\.contact\)/g) || []).length, 2);
  assert.match(app, /if \(S\.trip\?\.alarm && S\.heldStop\) fillAlarmSign\(S\.heldStop\);/);
  assert.equal(parseRoute('🚚🚚 ➡️ 🏠').ok, false);
  assert.doesNotMatch(alertText({ name: 'Ramesh', reason: 'help', route: '🚚🚚 ➡️ 🏠', km: 12, time: t }), /Route: ,/);
  assert.match(read('../public/styles.css'), /\.nh-alarm \{ flex-shrink: 0; \}/);
  assert.equal(saysNotOk('ਅੱਖਾਂ ਬੰਦ ਹੋ ਰਹੀਆਂ'), true);
  assert.equal(matchIntent('ஓய்வு வேணும்', D.commands, ['break', 'help', 'ok']).intent, 'break');
});
