// Finale bug-bash 2: flow fixes (logic and markup hooks only).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const fn = (name) => { const i = app.indexOf(`function ${name}(`); return app.slice(i, app.indexOf('\n}\n', i)); };

test('P1-3: End trip and the error screen release a pending tap / type answer (no 8 s dead demo button)', () => {
  assert.match(fn('endTrip'), /stopHearing\(\)/);
  assert.match(fn('showFatal'), /stopHearing\(\)/);
  assert.match(fn('stopHearing'), /TI\.cancel\(\)/);
});

test('P1-4: Back mid-trip is held with an "End trip first" toast; closing a running trip asks first', () => {
  assert.match(fn('begin'), /guardBack\(\);/);
  assert.match(app, /addEventListener\('popstate', \(\) => \{ if \(tripLive\(\)\) \{ history\.pushState\(\{ jr: 'trip' \}, ''\); toast\(U\(\)\.endTripFirst\); \} \}\);/);
  assert.match(app, /addEventListener\('beforeunload'/);
  const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) assert.ok(D.ui[l].endTripFirst, l);
});

test('P2: the louder re-ask is re-captioned in the new language after a switch', () => {
  assert.match(app, /await say\(simple\(\), \{ loud: true, re: simple \}\);/);
  assert.doesNotMatch(app, /await say\(simple, \{ loud: true \}\);/);
});

test('P2: the "tap to resume sound" banner never sits over the other-tab screen and clears with the alarm', () => {
  assert.match(app, /if \(!otherTab\(\)\) banner\('sound', 'warn', UB\(\)\.sound, U\(\)\.tapSound\)/);
  assert.match(fn('showFatal'), /banner\('sound'\);/);
  assert.match(fn('cancelAlarm'), /banner\('sound'\);/);
});

test('P2: denied then granted mic: "Try voice again" in the tap / type banner, no reload needed', () => {
  assert.match(fn('enterTyped'), /V\.support\(\)\.recognition \? \{ label: t\.retry, run: tryVoiceAgain \} : null/);
  const t = fn('tryVoiceAgain');
  assert.match(t, /await V\.openMic\(\)/);
  assert.match(t, /S\.typed = false;/);
  assert.doesNotMatch(t, /TI\.cancel/); // a pending answer is never turned into "no answer"
  const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) assert.ok(D.ui[l].typed.retry && D.ui[l].typed.stillBlocked, l);
});

test('P2: Try-it buttons are disabled with a hint until the 2 start-of-trip answers exist', () => {
  const tryit = readFileSync(new URL('../public/tryit.js', import.meta.url), 'utf8');
  assert.match(tryit, /b\[k\]\.disabled = !ready;/);
  assert.match(tryit, /ready \? S\.tryTip : S\.tryWait/);
  assert.match(fn('tapSim'), /if \(!\(S\.trip\?\.calibDone >= 2\)\) return;/);
  assert.match(app, /simAllowed\(S\)\), \(S\.trip\?\.calibDone \?\? 0\) >= 2\);/);
  const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) assert.ok(D.ui[l].tryWait, l);
});

test('P2: /api/tts with a non-JSON body answers a JSON 400 on Vercel (the body getter throws)', async () => {
  const { default: tts } = await import('../api/tts.js');
  const req = { method: 'POST', headers: {}, socket: {}, get body() { throw new Error('Invalid JSON'); } };
  const res = { statusCode: 0, headers: {}, out: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.out = b; } };
  await tts(req, res);
  assert.equal(res.statusCode, 400);
  assert.match(res.headers['content-type'], /application\/json/);
  assert.deepEqual(JSON.parse(res.out), { error: 'invalid json' });
  const { body } = await import('../api/_shared.js');
  assert.deepEqual(await body({ body: 'not json' }), { status: 400 });
  assert.deepEqual(await body({ body: { text: 'x' } }), { body: { text: 'x' } });
});
