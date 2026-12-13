// e2e: the language pill opens a real list; picking Tamil switches the UI to Tamil.
import { spawn } from 'node:child_process'; import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const BASE = process.env.E2E_URL || 'http://localhost:4173';
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = 9800 + Math.floor(Math.random() * 400);
const chrome = spawn(CHROME, ['--headless=new', '--mute-audio', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'jr-lang-'))}`, '--no-first-run', '--window-size=1470,746', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fail = null;
try {
  let tabs; for (let i = 0; i < 60 && !tabs; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); } catch { await sleep(200); } }
  const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let id = 0; const pend = new Map(); ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (x) => (await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true })).result.result?.value;
  await send('Page.enable');
  await send('Page.navigate', { url: `${BASE}/?demo=1` }); await sleep(6000);
  await ev(`document.getElementById('langPill').click()`); await sleep(300);
  const n = await ev(`document.querySelectorAll('#langPop [role=option]').length`);
  if (n !== 5) throw new Error(`list has ${n} options`);
  await ev(`document.querySelector('#langPop [data-lang=ta]').click()`); await sleep(800);
  const lang = await ev(`document.documentElement.lang`);
  if (lang !== 'ta') throw new Error(`lang is ${lang}`);
  const gone = await ev(`!document.getElementById('langPop')`);
  if (!gone) throw new Error('list did not close');
  ws.close();
} catch (e) { fail = e; } finally { chrome.kill(); }
if (fail) { console.log(`not ok - langpop: ${fail.message}`); process.exit(1); }
console.log('ok - langpop: pill opens a 5-language list, Tamil switches the UI, list closes');
