// End-to-end: the sign-in sheet in headless Chrome. Paste, autofill, keyboard + Enter, the keypad and
// the spoken number all fill the same phone input; PIN by paste and typing; SMS code with Firebase
// mocked (the module is swapped at the network layer, nothing reaches gstatic); demo login is 1 tap.
//   PORT=<port> node server.js &   then   E2E_URL=http://localhost:<port> node tests/e2e/login.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.E2E_URL || 'http://localhost:4318';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MOCK_CONFIG = JSON.stringify({ configured: true, config: { projectId: 'mock-project' } });
const MOCK = `export const FIREBASE_VERSION = 'mock';
export async function sendCode(phone10) { window.__otpSent = phone10; return { async confirm(code) { return code === '123456' ? { ok: true, idToken: 'mock-token' } : { ok: false, error: 'codeWrong' }; } }; }
export const resetForTests = () => {};`;

const port = 9530 + Math.floor(Math.random() * 200);
if (await fetch(`http://127.0.0.1:${port}/json/version`).then(() => true, () => false)) throw new Error(`port ${port} busy`);
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'jr-login-'))}`, '--no-first-run', '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
let ws; let id = 0; const pending = new Map(); const errors = []; const firebaseHits = [];
let ok = false;
try {
  let target;
  for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch { /* starting */ } }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    if (d.method === 'Fetch.requestPaused') {
      const u = d.params.request.url;
      if (/gstatic\.com\/firebasejs/.test(u)) { firebaseHits.push(u); send('Fetch.failRequest', { requestId: d.params.requestId, errorReason: 'BlockedByClient' }); }
      else if (/\/api\/firebase-config/.test(u)) send('Fetch.fulfillRequest', { requestId: d.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(MOCK_CONFIG).toString('base64') });
      else send('Fetch.fulfillRequest', { requestId: d.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/javascript' }], body: Buffer.from(MOCK).toString('base64') });
    }
  });
  const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
  const waitFor = async (expr, what, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr)) return; await sleep(100); } throw new Error(`timed out: ${what} ${errors.join(' | ')}`); };
  const val = (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).value`);
  const tap = (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const clear = () => ev(`(() => { const i = document.getElementById('authNumber'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const type = async (sel, text) => { await ev(`document.querySelector(${JSON.stringify(sel)}).focus()`); for (const ch of text) { await send('Input.insertText', { text: ch }); await sleep(20); } };
  const enter = async () => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); };
  const sheetOpen = `(() => { const s = document.getElementById('authSheet'); return s && !s.hidden; })()`;

  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
  await send('Network.setBypassServiceWorker', { bypass: true }); // the swap below must not be served from the sw cache
  await send('Fetch.enable', { patterns: [{ urlPattern: '*firebase-otp.js*' }, { urlPattern: '*/api/firebase-config*' }, { urlPattern: '*gstatic.com/firebasejs*' }] });
  await send('Page.navigate', { url: BASE + '/' });
  const landingOpen = `(() => { const l = document.getElementById('landing'); return l && !l.hidden; })()`;
  await waitFor(landingOpen, 'landing on a cold visit');
  assert.ok(!(await ev(sheetOpen)), 'no sheet on a cold visit');
  assert.equal(await ev(`document.getElementById('landingTitle').textContent`), 'Tara keeps him talking.');
  await tap('#landingSignIn');
  await waitFor(`${sheetOpen} && !!document.getElementById('authNumber') && !${landingOpen}`, 'Sign in opens the sheet');

  const num = '#authNumber';
  assert.equal(await ev(`(() => { const i = document.getElementById('authNumber'); return [i.type, i.inputMode, i.autocomplete].join(); })()`), 'tel,numeric,tel-national');
  // 1. paste "+91 98765-43210"
  await ev(`(() => { const i = document.getElementById('authNumber'); i.focus(); const dt = new DataTransfer(); dt.setData('text/plain', '+91 98765-43210'); i.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`);
  assert.equal(await val(num), '98765 43210', 'paste');
  assert.equal(await ev(`document.getElementById('authNext').disabled`), false);
  // 2. autofill-style value set
  await clear();
  await ev(`(() => { const i = document.getElementById('authNumber'); i.value = '+919876543210'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  assert.equal(await val(num), '98765 43210', 'autofill');
  // 3. keyboard typing
  await clear();
  await type(num, '9876543210');
  assert.equal(await val(num), '98765 43210', 'keyboard');
  // 4. the keypad appends to the same input
  await clear();
  for (const k of '98765432') await tap(`#authSheet [data-key="${k}"]`);
  await tap('#authSheet [data-key="del"]');
  assert.equal(await val(num), '98765 43', 'keypad');
  // 5. spoken number fills the input
  await clear();
  await ev(`window.jrAuth.fillSpoken(['nine eight seven six five four three two one zero'])`);
  assert.equal(await val(num), '98765 43210', 'voice');
  // inline error in the chosen language, field kept
  await clear();
  await type(num, '5876543210');
  await enter();
  assert.ok((await ev(`document.getElementById('authError').textContent`)).length > 0, 'inline error');
  assert.equal(await val(num), '58765 43210', 'field kept on error');

  // new number + PIN: Enter submits, PIN pasted then typed
  await clear();
  await type(num, '7000012345');
  await enter();
  await waitFor(`document.getElementById('authCode')?.autocomplete === 'new-password'`, 'create PIN step');
  await ev(`(() => { const i = document.getElementById('authCode'); i.focus(); const dt = new DataTransfer(); dt.setData('text/plain', ' 4821 '); i.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`);
  await waitFor(`document.getElementById('authTitle') && document.getElementById('authCode')?.value === '' && document.getElementById('authGo')?.textContent.length > 0 && !!document.querySelector('#authForm label[for=authCode]')`, 'confirm step');
  await type('#authCode', '4821');
  await waitFor(`!${sheetOpen} && JSON.parse(localStorage.getItem('jr.session') || 'null')?.number === '7000012345'`, 'signed in with PIN');
  assert.ok(!(await ev(`localStorage.getItem('jr.accounts')`)).includes('4821'), 'PIN hashed');

  // SMS code (mocked Firebase)
  await tap('#authBtn'); await sleep(200); await tap('#authBtn');
  await waitFor(`${sheetOpen} && document.getElementById('authOtp')?.hidden === false`, 'code-by-SMS button shown (server says configured)');
  await type(num, '98765 43210');
  await tap('#authOtp');
  await waitFor(`document.getElementById('authCode')?.autocomplete === 'one-time-code'`, 'SMS code step');
  assert.equal(await ev(`window.__otpSent`), '9876543210');
  await type('#authCode', '111111');
  await waitFor(`document.getElementById('authError')?.textContent.length > 0`, 'wrong code message');
  await type('#authCode', '123456');
  await waitFor(`!${sheetOpen} && JSON.parse(localStorage.getItem('jr.session') || 'null')?.via === 'otp'`, 'signed in by SMS code');

  // demo login is still one tap
  await tap('#authBtn'); await sleep(200); await tap('#authBtn');
  await waitFor(sheetOpen, 'sheet again');
  await tap('#authDemoDriver');
  await waitFor(`!${sheetOpen} && JSON.parse(localStorage.getItem('jr.session') || 'null')?.demo === true`, 'demo login in one tap');
  // no anonymous path: cold -> login (Escape does not close it, no Skip) -> demo tap -> the demo runs
  await ev(`localStorage.clear()`);
  await send('Page.navigate', { url: BASE + '/' });
  await waitFor(landingOpen, 'cold visit lands on the landing');
  await tap('#landingSignIn');
  await waitFor(`${sheetOpen} && !!document.getElementById('authDemoDriver')`, 'Sign in opens login');
  assert.equal(await ev(`!!document.getElementById('authSkip')`), false, 'no Skip');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(200);
  assert.equal(await ev(sheetOpen), true, 'Escape does not bypass sign-in');
  // cold -> own trip -> asks for sign-in (never reaches the live screen)
  await waitFor(`typeof document.getElementById('startBtn')?.onclick === 'function'`, 'start screen wired');
  await tap('#startBtn'); await sleep(400);
  assert.equal(await ev(`${sheetOpen} && document.getElementById('screenLive').hidden`), true, 'own trip without a session asks for sign-in');
  // the demo button without a session: demo login first, then the demo
  await ev(`(() => { const b = document.getElementById('demoDriverBtn'); b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); })()`);
  await waitFor(`!document.getElementById('screenLive').hidden && JSON.parse(localStorage.getItem('jr.session') || 'null')?.demo === true`, 'demo button without a session: demo login, then the demo', 30000);
  // cold -> demo login -> straight into the demo, no extra tap
  await ev(`localStorage.clear()`);
  await send('Page.navigate', { url: BASE + '/' });
  await waitFor(landingOpen, 'cold visit lands on the landing (2)');
  await tap('#landingTry');
  await waitFor(`!${sheetOpen} && !${landingOpen} && JSON.parse(localStorage.getItem('jr.session') || 'null')?.demo === true`, 'Try Tara now signs in');
  await waitFor(`!document.getElementById('screenLive').hidden`, 'demo runs straight after Try Tara now', 30000);
  // cold -> Sign in -> sheet's demo button -> the demo
  await ev(`localStorage.clear()`);
  await send('Page.navigate', { url: BASE + '/' });
  await waitFor(landingOpen, 'cold visit lands on the landing (3)');
  await tap('#landingSignIn');
  await waitFor(sheetOpen, 'sheet (3)');
  await tap('#authDemoDriver');
  await waitFor(`!${sheetOpen} && JSON.parse(localStorage.getItem('jr.session') || 'null')?.demo === true`, 'demo tap signs in');
  await waitFor(`!document.getElementById('screenLive').hidden`, 'demo runs straight after the demo login', 30000);
  // deep link: /?demo=1 cold signs in as the demo driver, no sheet
  await ev(`localStorage.clear()`);
  await send('Page.navigate', { url: BASE + '/?demo=1' });
  await waitFor(`JSON.parse(localStorage.getItem('jr.session') || 'null')?.demo === true && !${sheetOpen}`, '?demo=1 cold: demo session');
  assert.ok(!(await ev(landingOpen)), '?demo=1: no landing');
  await waitFor(`!document.getElementById('screenLive').hidden`, '?demo=1 demo runs with no tap', 30000);
  assert.equal(await ev(`localStorage.getItem('jr.authSkip')`), null, 'old Skip flag cleared');
  assert.deepEqual(firebaseHits, [], 'no request to Firebase');
  assert.deepEqual(errors, [], 'no page errors');
  ok = true;
  console.log('ok - login: paste, autofill, keyboard + Enter, keypad, voice, PIN paste/typing, SMS code (mocked), demo 1 tap, no anonymous path (own trip asks sign-in, demo button logs in), demo login -> demo, ?demo=1 auto demo');
} catch (e) {
  console.log(`not ok - login: ${e.message}`);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
process.exit(ok ? 0 : 1);
