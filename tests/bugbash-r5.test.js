// Bug-bash r5 regressions: sleepy answers, silent recogniser ends, cancel phrases, SMS races.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { saysNotOk, alarmDecision, matchIntent } from '../public/lib/intent.js';
import { createAlertService } from '../alerts.js';

const data = JSON.parse(fs.readFileSync(new URL('../public/lines.json', import.meta.url)));
const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const voice = fs.readFileSync(new URL('../public/voice.js', import.meta.url), 'utf8');

test('P1-1: a sleepy or tired check-in answer is flagged, and the app offers a break and raises to amber', () => {
  for (const t of ['I am feeling very sleepy', 'my eyes are closing', 'नींद आ रही है', 'बहुत थक गया हूँ', 'neend aa rahi hai']) {
    assert.equal(saysNotOk(t), true, t);
    assert.equal(matchIntent(t, data.commands, ['break']).intent, 'break', t);
  }
  for (const t of ['I am not sleepy', 'main theek hoon', 'I am fine', 'my friend is sleepy', 'helper ko neend aa rahi hai', 'he is tired']) assert.equal(saysNotOk(t), false, t);
  assert.match(app, /saysNotOk\(reply\.transcript\)/);
  assert.match(app, /tr\.level = 'amber'/);
  assert.match(app, /handleCommand\(reply\.transcript, \['break'\]\)/);
});

test('P1-2: the "I am awake" tap cancels speech and the alarm at once', () => {
  const body = app.slice(app.indexOf('function tapOk'), app.indexOf('function tapOk') + 300);
  assert.match(body, /V\.cancelSpeech\(\)/);
  assert.match(body, /V\.stopAlarm\(\)/);
  assert.match(app, /if \(tr\.alarm\?\.manual\) return cancelAlarm/);
});

test('P1-3: a silent recogniser end never returns silence before the deadline; restarts back off 250 ms to 1 s', () => {
  assert.doesNotMatch(voice, /restarts > 30\) return finish\('silence'\)/);
  assert.match(voice, /Math\.min\(1000, 250 \* 2 \*\* /);
  assert.match(app, /r\.status === 'silence' && deadline - performance\.now\(\) > 300\) continue/);
});

test('P1-3: hearUntil holds its deadline when hear() keeps returning early silence', async () => {
  // re-implement the loop exactly as in app.js against a fake clock
  let now = 0; const calls = [];
  const hear = async () => { calls.push(now); now += 400; return { status: 'silence', transcript: '' }; };
  async function hearUntil(deadline) {
    for (;;) {
      const left = deadline - now;
      if (left < 300) return { status: 'silence', transcript: '' };
      const r = await hear();
      if (r.status === 'silence' && deadline - now > 300) continue;
      if (r.status !== 'error') return r;
    }
  }
  for (const d of [8000, 16000, 46000]) { now = 0; calls.length = 0; await hearUntil(d); assert.ok(now >= d - 300, `held ${d}: ended ${now}`); }
});

test('P2: reassurance phrases cancel the alarm; a negated state does not', () => {
  for (const t of ["I'm fine, thank you", 'all right', "I'm awake now", "no, I'm fine", 'no no I am fine', 'main theek hoon shukriya']) assert.equal(alarmDecision(t, data.commands), 'cancel', t);
  for (const t of ['no not fine', 'I am not fine', 'neend aa rahi hai']) assert.notEqual(alarmDecision(t, data.commands), 'cancel', t);
});

test('P2: a second concurrent SMS for the same trip is "in-flight", not "limit"', async () => {
  let release;
  const fetch = () => new Promise((r) => { release = () => r({ ok: true, status: 201, json: async () => ({ sid: 'SM1234' }) }); });
  const alerts = createAlertService({ env: { TWILIO_ACCOUNT_SID: 'AC' + 'x'.repeat(32), TWILIO_AUTH_TOKEN: 'placeholder', TWILIO_FROM: '+15005550006' }, fetchImpl: fetch });
  const body = { alertId: 'a1', tripId: 'trip1', contact: '9876543210', name: 'R', reason: 'no-answer' };
  const p1 = alerts.send(body, '1.1.1.1');
  const r2 = await alerts.send({ ...body, alertId: 'a2' }, '1.1.1.1');
  assert.equal(r2.state, 'in-flight');
  release(); const r1 = await p1; assert.equal(r1.state, 'sent');
});

test('P2: limit wording says server address; lock respected by the demo button; pulse kept on language switch', () => {
  assert.match(fs.readFileSync(new URL('../alerts.js', import.meta.url), 'utf8'), /this server address/);
  assert.match(app, /demoDriverBtn'\)\.onclick = \(\) => \{\n\s+if \(otherTab\(\)\)/);
  assert.match(app, /alarm\?\.fast \? '0\.667s' : '1s'/);
  assert.match(app, /U\(\)\.tapSound/);
});
