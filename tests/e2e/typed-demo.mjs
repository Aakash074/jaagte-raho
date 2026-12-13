// End-to-end: the 2-minute demo with no voice input, in headless Chrome over the DevTools protocol.
// Three ways voice can be missing: no SpeechRecognition (iOS in-app browsers, Firefox), mic denied, no mic.
// Each run answers by tap and text, says "not OK" by tap, lets a question go unanswered to reach the
// alarm, and cancels the alarm by tap. Needs Chrome and a running server:
//   PORT=4318 node server.js &   then   npm run e2e   (E2E_URL overrides http://localhost:4318)
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL0 = (process.env.E2E_URL || 'http://localhost:4318') + '/?demo=1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MODES = {
  unsupported: `Object.defineProperty(window, 'webkitSpeechRecognition', { value: undefined, configurable: true }); Object.defineProperty(window, 'SpeechRecognition', { value: undefined, configurable: true });`,
  'mic-denied': `navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));`,
  'no-mic': `navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('none', 'NotFoundError'));`,
};

async function run(mode, port) {
  // never attach to someone else's browser: the debugging port must be free
  if (await fetch(`http://127.0.0.1:${port}/json/version`).then(() => true, () => false)) throw new Error(`port ${port} busy`);
  const prof = mkdtempSync(join(tmpdir(), 'jr-e2e-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
  let ws; let id = 0; const pending = new Map(); const errors = [];
  try {
    let target;
    for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch { /* starting */ } }
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r));
    ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text); });
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
    const waitFor = async (expr, what, ms = 45000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr)) return; await sleep(200); } const st = await ev(`JSON.stringify({ ctx: document.getElementById('typedBox')?.dataset.ctx, hidden: document.getElementById('typedBox')?.hidden, chips: document.getElementById('typedChips')?.children.length, cap: document.getElementById('caption')?.textContent, body: document.body.className, err: document.getElementById('screenError').hidden ? '' : document.getElementById('errBody').textContent })`); throw new Error(`${mode}: timed out waiting for ${what} — ${st} ${errors.join(' | ')}`); };
    const chipsCtx = (ctx) => `(() => { const b = document.getElementById('typedBox'); return b && !b.hidden && b.dataset.ctx === '${ctx}' && !!b.querySelector('.typed-chip'); })()`;
    const tap = (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).click()`);
    await send('Runtime.enable'); await send('Page.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: MODES[mode] });
    await send('Page.navigate', { url: URL0 });
    await waitFor(`typeof document.getElementById('demoDriverBtn')?.onclick === 'function'`, 'start screen wired');
    // cold visit on /?demo=1: signed in as the demo driver automatically (no anonymous path), then the demo button
    await waitFor(`JSON.parse(localStorage.getItem('jr.session') || 'null')?.demo === true && !(document.getElementById('authSheet') && !document.getElementById('authSheet').hidden)`, '?demo=1 demo login', 10000);
    // /?demo=1 cold: the demo login starts the demo by itself (no second tap)
    await waitFor(`!document.getElementById('screenLive').hidden`, 'demo started after the auto demo login', 30000);
    await waitFor(`document.body.classList.contains('typed-mode')`, 'typed mode');
    assert.equal(await ev(`document.getElementById('screenError').hidden`), true, `${mode}: error screen shown`);
    // two baseline answers: one tapped, one typed
    await waitFor(chipsCtx('answer'), 'first question chips');
    await tap('#typedChips .typed-chip.answer');
    await waitFor(`JSON.parse(localStorage.getItem('jr.trip')).trip.calibDone === 1`, 'baseline 1/2');
    await waitFor(chipsCtx('answer'), 'second question chips');
    await ev(`(() => { const i = document.getElementById('typedInput'); i.value = 'two trucks and a bus'; i.dispatchEvent(new Event('input')); document.getElementById('typedForm').requestSubmit(); })()`);
    await waitFor(`JSON.parse(localStorage.getItem('jr.trip')).trip.calibDone === 2`, 'baseline 2/2');
    // a scored check-in answered "not OK" by tap: same guardrail as speech (amber + break offer)
    await waitFor(chipsCtx('answer'), 'first scored question');
    await tap('#typedChips .typed-chip.not-ok');
    await waitFor(chipsCtx('yn'), 'break offer (yes / no)');
    const lv = await ev(`JSON.parse(localStorage.getItem('jr.trip')).trip.level`);
    assert.equal(lv, 'amber', `${mode}: typed not-OK did not raise the level`);
    await tap('#typedChips .typed-chip.no');
    // the next question goes unanswered: re-ask, then the alarm
    await waitFor(chipsCtx('answer'), 'next question', 60000);
    await waitFor(`!document.getElementById('alarm').hidden`, 'alarm', 40000);
    await waitFor(chipsCtx('alarm'), 'alarm chips');
    await tap('#alarmOkBtn');
    await waitFor(`document.getElementById('alarm').hidden && !JSON.parse(localStorage.getItem('jr.trip')).trip.alarm`, 'alarm cancelled by tap');
    const trip = await ev(`JSON.parse(localStorage.getItem('jr.trip')).trip`);
    const sources = trip.log.map((e) => e.source);
    assert.ok(sources.filter((s) => s === 'typed').length >= 3, `${mode}: typed answers not marked: ${sources}`);
    assert.ok(trip.events.some((e) => e.type === 'alarm-tap'), `${mode}: no alarm tap event`);
    assert.ok(!trip.events.some((e) => e.type === 'sms' && e.state === 'sent'), `${mode}: an SMS was sent`);
    // W2: the demo driver shows a SAMPLE learned baseline, and nothing is ever stored as his real baseline
    assert.equal(trip.learned?.sample, true, `${mode}: no sample learned baseline`);
    assert.equal(trip.learned?.trips, 3); assert.equal(trip.learned?.replies, 41);
    assert.equal(await ev(`localStorage.getItem('jr.baseline')`), null, `${mode}: demo wrote a stored baseline`);
    assert.deepEqual(errors, [], `${mode}: page errors`);
    // End trip from the live screen: a tap arms it, a second tap ends it, then the trip-end screen
    await waitFor(`!document.getElementById('endTripLive').hidden`, 'End trip on the live screen');
    await tap('#endTripLive'); await sleep(300); await tap('#endTripLive');
    await waitFor(`!document.getElementById('tripEnd').hidden && !localStorage.getItem('jr.trip')`, 'trip-end screen after End trip');
    console.log(`ok - ${mode}: demo ran end to end by tap and text (${trip.log.length} check-ins, alarm cancelled by tap)`);
  } finally {
    try { ws?.close(); } catch { /* closed */ }
    chrome.kill();
  }
}

const only = process.argv[2];
let port = 9410 + Math.floor(Math.random() * 80) * 3;
let failed = 0;
for (const mode of Object.keys(MODES).filter((m) => !only || m === only)) {
  try { await run(mode, port++); } catch (e) { failed++; console.log(`not ok - ${mode}: ${e.message}`); }
}
process.exit(failed ? 1 : 0);
