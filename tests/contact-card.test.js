import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { alertText as serverText } from '../alerts.js';
import { alertText as previewText } from '../public/lib/smstext.js';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));

test('the preview card shows exactly the SMS the server would send', () => {
  const t = Date.UTC(2026, 11, 12, 21, 40);
  for (const a of [
    { name: 'Ramesh', reason: 'no-answer', route: 'Nagpur → Hyderabad (NH 44)', km: 37.4, time: t },
    { name: 'रमेश', reason: 'red-level', route: '', km: null, time: t },
    { name: 'Gurpreet <b>', reason: 'help', route: 'A very long route name that goes on and on past sixty characters for sure yes', km: 3, time: t },
  ]) assert.equal(previewText(a), serverText(a));
});

test('card copy in four languages names the SMS step and says nothing is sent in the demo', () => {
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) {
    const c = D.ui[l].contactCard;
    for (const k of ['title', 'preview', 'step', 'demoNote', 'realNote']) assert.ok(c[k], `${l}.${k}`);
    assert.match(c.step, /\{s\}/); assert.match(c.step, /\{ok\}/); assert.match(c.realNote, /\{who\}/);
  }
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /fill\(c\.step, \{ s: Math\.round\(T\(\)\.escalateAt \/ 1000\), ok: U\(\)\.okBtn \}\)/); // 30 s demo, 46 s real
  assert.match(app, /p\.demoPreset \? `\$\{contactName\(\)\} · \$\{c\.demoNote\}`/);
  const sms = readFileSync(new URL('../public/lib/smstext.js', import.meta.url), 'utf8');
  assert.doesNotMatch(sms, /fetch|XMLHttpRequest|sendBeacon/);
});
