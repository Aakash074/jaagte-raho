// End-to-end: the install bottom sheet in headless Chrome at 390x844 with touch.
// Android (synthetic beforeinstallprompt) shows the install variant, "Later" survives a reload,
// iPhone Safari shows the Share hint, standalone never shows it, and demo login still works under it.
//   PORT=<port> node server.js &   then   E2E_URL=http://localhost:<port> node tests/e2e/install.mjs
//   SHOTS=<dir> also saves install-android.png / install-ios.png
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.E2E_URL || 'http://localhost:4318';
const SHOTS = process.env.SHOTS || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const BIP = `(() => { const e = new Event('beforeinstallprompt', { cancelable: true }); e.prompt = async () => { window.__prompted = true; }; e.userChoice = Promise.resolve({ outcome: 'accepted' }); dispatchEvent(e); })()`;

async function launch() {
  const port = 9300 + Math.floor(Math.random() * 600);
  if (await fetch(`http://127.0.0.1:${port}/json/version`).then(() => true, () => false)) throw new Error(`port ${port} busy`);
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'jr-install-'))}`, '--no-first-run', '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
  return { chrome, port };
}

let chrome; let ws; let ok = false; const errors = [];
try {
  let port;
  try { ({ chrome, port } = await launch()); } catch (e) { if (!/busy/.test(e.message)) throw e; ({ chrome, port } = await launch()); }
  let target;
  for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch { /* starting */ } }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const pending = new Map();
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
  });
  const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
  const waitFor = async (expr, what, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr)) return; await sleep(100); } throw new Error(`timed out: ${what} ${errors.join(' | ')}`); };
  const shown = `(() => { const s = document.getElementById('installSheet'); return !!s && !s.hidden; })()`;
  const shot = async (name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(SHOTS, name), Buffer.from(r.result.data, 'base64'));
  };
  let scriptIds = [];
  const setup = async (ua, extra = '') => {
    for (const identifier of scriptIds) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    scriptIds = [];
    await send('Emulation.setUserAgentOverride', { userAgent: ua, platform: /iPhone/.test(ua) ? 'iPhone' : 'Linux armv8l' });
    if (extra) scriptIds.push((await send('Page.addScriptToEvaluateOnNewDocument', { source: extra })).result.identifier);
  };
  const cold = async (url = BASE + '/') => { await ev(`localStorage.clear()`).catch(() => {}); await send('Page.navigate', { url }); await waitFor(`document.readyState === 'complete' && !!window.jrInstall`, 'page + install.js'); };

  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
  await send('Network.setBypassServiceWorker', { bypass: true });
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' });

  // 1. Android: a beforeinstallprompt shows the install variant (after the ~2 s delay), in the page language
  await setup(ANDROID);
  await send('Page.navigate', { url: BASE + '/' });
  await waitFor(`document.readyState === 'complete' && !!window.jrInstall`, 'page');
  await ev(`localStorage.clear()`);
  await send('Page.reload', { ignoreCache: true });
  await waitFor(`document.readyState === 'complete' && !!window.jrInstall && !!window.jrPwa`, 'page after reset');
  assert.equal(await ev(shown), false, 'not at load: waits ~2 s so it does not fight the landing CTA');
  await ev(BIP);
  await waitFor(shown, 'Android sheet appears', 6000);
  assert.equal(await ev(`document.getElementById('installSheet').dataset.variant`), 'android');
  assert.equal(await ev(`(() => { const s = document.getElementById('installSheet'); return [s.getAttribute('role'), s.getAttribute('aria-modal'), !!s.getAttribute('aria-label'), s.tabIndex].join(); })()`), 'dialog,false,true,-1');
  assert.equal(await ev(`!document.getElementById('installGo').hidden && !document.getElementById('installLater').hidden`), true, 'install + later buttons');
  // above the bottom edge, not covering the landing's main CTA
  assert.equal(await ev(`(() => { const r = document.getElementById('installSheet').getBoundingClientRect(); return r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; })()`), true, 'sheet inside the viewport');
  assert.equal(await ev(`(() => { const b = document.getElementById('landingTry'); if (!b || b.closest('[hidden]')) return true; const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return b.contains(e); })()`), true, 'landing CTA not covered');
  await shot('install-android.png');
  // Hindi labels when the page is Hindi
  await ev(`document.documentElement.lang = 'hi'`);
  await waitFor(`document.getElementById('installTitle').textContent === 'Jaagte Raho ऐप इंस्टॉल करें' && document.getElementById('installLater').textContent === 'बाद में'`, 'Hindi strings');
  await shot('install-android-hi.png');
  await ev(`document.documentElement.lang = 'en'`);
  // the menu item is there while the prompt is ready
  await waitFor(`!document.getElementById('ssInstall').hidden`, 'menu Install app item');
  // demo login still works with the sheet open
  assert.equal(await ev(shown), true);
  await ev(`document.getElementById('landingTry').click()`);
  await waitFor(`JSON.parse(localStorage.getItem('jr.session') || 'null')?.demo === true`, 'demo login with the sheet open');
  await waitFor(`!document.getElementById('screenLive').hidden`, 'demo runs', 30000);
  await waitFor(`!${shown}`, 'sheet steps aside during the trip');
  await ev(`window.jrInstall.open()`);
  assert.equal(await ev(shown), false, 'never during a trip, even from the menu');

  // 2. "Later" survives a reload
  await cold();
  await ev(BIP);
  await waitFor(shown, 'sheet again (cold)', 6000);
  await ev(`document.getElementById('installLater').click()`);
  assert.equal(await ev(shown), false, 'Later hides');
  assert.ok(Number(await ev(`localStorage.getItem('jr.installDismissedAt')`)) > 0, 'dismissal stored');
  await send('Page.reload', {});
  await waitFor(`document.readyState === 'complete' && !!window.jrInstall`, 'reloaded');
  await ev(BIP);
  await sleep(3000);
  assert.equal(await ev(shown), false, 'stays hidden after reload');
  // Esc closes a sheet opened from the menu
  await ev(`window.jrInstall.open()`);
  await waitFor(shown, 'menu reopens it');
  assert.equal(await ev(`document.activeElement?.id`), 'installSheet', 'focused when opened from the menu');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await waitFor(`!${shown}`, 'Esc closes');
  // Install calls the stashed prompt
  await ev(`localStorage.removeItem('jr.installDismissedAt')`);
  await ev(`window.jrInstall.open()`);
  await waitFor(shown, 'open for install');
  await ev(`document.getElementById('installGo').click()`);
  await waitFor(`window.__prompted === true && !${shown}`, 'install tap calls prompt()');
  await ev(`dispatchEvent(new Event('appinstalled'))`);
  assert.ok(await ev(`!!localStorage.getItem('jr.installedAt')`), 'appinstalled hides it forever');
  await ev(BIP);
  assert.equal(await ev(`window.jrInstall.available()`), false, 'not offered after appinstalled');

  // 3. iPhone Safari: the Share hint variant
  // Safari never fires beforeinstallprompt; headless Chrome does (the app is installable), so drop the real one
  await setup(IPHONE, `addEventListener('beforeinstallprompt', (e) => { if (e.isTrusted) e.stopImmediatePropagation(); }, true);`);
  await cold();
  await waitFor(shown, 'iOS hint appears', 6000);
  assert.equal(await ev(`document.getElementById('installSheet').dataset.variant`), 'ios');
  assert.equal(await ev(`!document.querySelector('#installSheet .install-steps').hidden && !!document.querySelector('#installSheet .install-steps svg') && document.getElementById('installLater').hidden`), true, 'two steps with the share icon, no Later');
  assert.ok(['OK', 'ठीक है'].includes(await ev(`document.getElementById('installGo').textContent`)), 'OK button (en or hi)');
  await shot('install-ios.png');
  await ev(`document.documentElement.lang = 'hi'`);
  await waitFor(`document.getElementById('installGo').textContent === 'ठीक है'`, 'Hindi OK');
  await shot('install-ios-hi.png');
  await ev(`document.getElementById('installGo').click()`);
  assert.equal(await ev(shown), false, 'OK closes');

  // 4. standalone: never
  await setup(ANDROID, `(() => { const mm = window.matchMedia.bind(window); window.matchMedia = (q) => /display-mode:\\s*standalone/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : mm(q); })();`);
  await cold();
  await ev(BIP);
  await sleep(3000);
  assert.equal(await ev(shown), false, 'standalone: no automatic sheet');
  await ev(`window.jrInstall.open()`);
  assert.equal(await ev(shown), false, 'standalone: not even from the menu');
  assert.equal(await ev(`window.jrInstall.available()`), false);

  assert.deepEqual(errors, [], 'no page errors');
  ok = true;
  console.log('ok - install: Android sheet after delay (aria, CTA free, Hindi), demo login under it, hides in trip, Later survives reload, Esc, prompt(), appinstalled, iOS Share hint, standalone never');
} catch (e) {
  console.log(`not ok - install: ${e.message}`);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome?.kill();
}
process.exit(ok ? 0 : 1);
