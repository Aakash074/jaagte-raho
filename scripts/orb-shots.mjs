// Visual check for Tara's orb: screenshots (390 / 1440), a short recording and a perf run under 4x CPU throttle.
// Needs Chrome and a running server: ORB_URL=http://localhost:PORT CDP_PORT=NNNNN node scripts/orb-shots.mjs OUT_DIR
// Drives only the orb's own visual API (canvas.__orb) and the alarm screen's visibility; app logic is untouched.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.ORB_URL;
const PORT = Number(process.env.CDP_PORT);
const OUT = process.argv[2];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });

if (await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true, () => false)) throw new Error(`port ${PORT} busy`);
const prof = mkdtempSync(join(tmpdir(), 'jr-orb-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, '--no-first-run', '--autoplay-policy=no-user-gesture-required', '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
let ws, id = 0; const pending = new Map(); const handlers = [];
try {
  let target;
  for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page'); } catch { /* starting */ } }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } else for (const h of handlers) h(d); });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
  const waitFor = async (expr, what, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr)) return; await sleep(150); } throw new Error(`timed out: ${what}`); };
  const size = (w, h, mobile) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile });
  const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, name), Buffer.from(r.result.data, 'base64')); console.log('shot', name); };
  await send('Runtime.enable'); await send('Page.enable');
  // freeze the app's own orb state changes so a screenshot shows exactly the state asked for
  const FREEZE = `(() => { const c = document.getElementById('orbCanvas'), o = c.__orb; if (!o.__set) { o.__set = o.setState; o.__tint = o.setTint; o.setState = () => {}; o.setTint = () => {}; } return true; })()`;
  const orb = (st, tint = 'ok', lvl = null) => ev(`(() => { ${FREEZE}; const c = document.getElementById('orbCanvas'), o = c.__orb; c.__fakeLevel = ${lvl ? `(t) => 0.02 + 0.06 * Math.abs(Math.sin(t * 5)) * (0.6 + 0.4 * Math.sin(t * 1.3))` : 'null'}; o.__tint('${tint}'); o.__set('${st}'); const g = document.getElementById('gauge'); g.dataset.state = '${st}'; if ('${tint}' === 'warn') g.dataset.level = 'amber'; return true; })()`);

  for (const [w, h, mobile] of [[390, 844, true], [1440, 900, false]]) {
    await size(w, h, mobile);
    await send('Page.navigate', { url: `${BASE}/?demo=1` });
    await waitFor(`typeof document.getElementById('demoDriverBtn')?.onclick === 'function'`, 'start wired');
    if (await ev(`(() => { const s = document.getElementById('authSheet'); return s && !s.hidden && !!document.getElementById('authDemoDriver'); })()`)) {
      await ev(`document.getElementById('authDemoDriver').click()`);
      await waitFor(`document.getElementById('authSheet').hidden`, 'demo login');
    }
    await sleep(1500);
    await shot(`start-${w}.png`);
    await ev(`document.getElementById('demoDriverBtn').click()`);
    // headless has no speech recognition (typed mode): show the voice layout the driver sees on a phone
    await ev(`(() => { const st = document.createElement('style'); st.textContent = 'body.typed-mode .screen-live .orb-zone{display:flex !important} #typedBox{display:none !important}'; document.head.append(st); return true; })()`); 
    await waitFor(`!!document.getElementById('orbCanvas')?.__orb && document.getElementById('orbCanvas').offsetParent`, 'live orb');
    await sleep(800);
    await orb('listening', 'ok', true); await sleep(1400); await shot(`checkin-listening-${w}.png`);
    await orb('speaking'); await ev(`setInterval(() => document.getElementById('orbCanvas').__orb.kick(), 330)`); await sleep(1200); await shot(`checkin-speaking-${w}.png`);
    await orb('idle'); await sleep(1200); await shot(`checkin-steady-${w}.png`);
    await orb('listening', 'warn'); await sleep(1400); await shot(`amber-${w}.png`);
    await ev(`(() => { document.getElementById('alarm').hidden = false; return true; })()`);
    await sleep(1600); await shot(`alarm-${w}.png`);
    await ev(`(() => { document.getElementById('alarm').hidden = true; return true; })()`);
    if (w === 390) { // night theme
      await ev(`(() => { document.documentElement.dataset.theme = 'night'; return true; })()`);
      await orb('listening', 'ok', true); await sleep(1400); await shot(`night-listening-${w}.png`);
      await ev(`(() => { document.documentElement.dataset.theme = 'day'; return true; })()`);
    }
  }

  // recording at 390: idle -> listening -> speaking (~6 s)
  await size(390, 844, true);
  await send('Page.navigate', { url: `${BASE}/?demo=1` });
  await waitFor(`typeof document.getElementById('demoDriverBtn')?.onclick === 'function'`, 'start wired');
  if (await ev(`(() => { const s = document.getElementById('authSheet'); return s && !s.hidden; })()`)) { await ev(`document.getElementById('authDemoDriver')?.click()`); await sleep(500); }
  await ev(`document.getElementById('demoDriverBtn').click()`);
    // headless has no speech recognition (typed mode): show the voice layout the driver sees on a phone
    await ev(`(() => { const st = document.createElement('style'); st.textContent = 'body.typed-mode .screen-live .orb-zone{display:flex !important} #typedBox{display:none !important}'; document.head.append(st); return true; })()`); 
  await waitFor(`!!document.getElementById('orbCanvas')?.__orb`, 'live orb');
  await orb('idle', 'ok'); await sleep(800);
  const frames = [];
  handlers.push((d) => { if (d.method === 'Page.screencastFrame') { frames.push({ data: d.params.data, ts: d.params.metadata.timestamp }); send('Page.screencastFrameAck', { sessionId: d.params.sessionId }); } });
  // crop to the orb region via clip is not available for screencast; capture the page and crop with ffmpeg
  const box = await ev(`(() => { const r = document.getElementById('orbBtn').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`);
  await send('Page.startScreencast', { format: 'jpeg', quality: 85, everyNthFrame: 1, maxWidth: 780, maxHeight: 1688 });
  await sleep(2000); await orb('listening', 'ok', true); await sleep(2000); await orb('speaking'); await ev(`setInterval(() => document.getElementById('orbCanvas').__orb.kick(), 330)`); await sleep(2000);
  await send('Page.stopScreencast');
  const fdir = mkdtempSync(join(tmpdir(), 'jr-orb-frames-'));
  // resample to a constant 25 fps by timestamp
  const t0 = frames[0].ts, dur = frames.at(-1).ts - t0, n = Math.floor(dur * 25);
  for (let i = 0, j = 0; i < n; i++) { const tt = t0 + i / 25; while (j + 1 < frames.length && frames[j + 1].ts <= tt) j++; writeFileSync(join(fdir, `f${String(i).padStart(4, '0')}.jpg`), Buffer.from(frames[j].data, 'base64')); }
  const pad = 40, fx = Math.max(0, box[0] - pad) / 390, fy = Math.max(0, box[1] - pad) / 844, fw = Math.min(1 - fx, (box[2] + 2 * pad) / 390), fh = Math.min(1 - fy, (box[3] + 2 * pad) / 844);
  const crop = `crop=trunc(iw*${fw.toFixed(4)}/2)*2:trunc(ih*${fh.toFixed(4)}/2)*2:iw*${fx.toFixed(4)}:ih*${fy.toFixed(4)}`;
  try {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '25', '-i', join(fdir, 'f%04d.jpg'), '-vf', `scale=780:-2`, '-pix_fmt', 'yuv420p', join(OUT, 'orb-idle-listening-speaking.mp4')]);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '25', '-i', join(fdir, 'f%04d.jpg'), '-vf', `${crop},scale=360:-2`, '-pix_fmt', 'yuv420p', join(OUT, 'orb-closeup.mp4')]);
    console.log('recording', frames.length, 'frames over', dur.toFixed(1), 's');
  } finally { rmSync(fdir, { recursive: true, force: true }); }

  // perf: 4x CPU throttle, listening with a live level, then speaking; rAF intervals + long tasks + orb draw cost
  await send('Performance.enable');
  await send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await orb('listening', 'ok', true);
  const before = (await send('Performance.getMetrics')).result.metrics;
  const perf = await ev(`new Promise((res) => {
    const long = []; let po; try { po = new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push(Math.round(e.duration)); }); po.observe({ type: 'longtask', buffered: false }); } catch {}
    const ctx = document.getElementById('orbCanvas').getContext('2d'); const draws = []; const di = ctx.drawImage; let mark = 0;
    const fr = []; let lastT = 0; const end = performance.now() + 6000;
    const o = document.getElementById('orbCanvas').__orb;
    setTimeout(() => o.__set('speaking'), 3000);
    // time the orb's own frame: from its clearRect to its last drawImage (the gloss)
    const cr = ctx.clearRect; ctx.clearRect = function (...a) { mark = performance.now(); return cr.apply(this, a); };
    ctx.drawImage = function (...a) { const r = di.apply(this, a); if (mark) draws.push(performance.now() - mark); return r; };
    (function f(t) { if (lastT) fr.push(t - lastT); lastT = t; if (t < end) requestAnimationFrame(f); else {
      po?.disconnect(); ctx.clearRect = cr; ctx.drawImage = di;
      fr.sort((a, b) => a - b); const p = (q) => fr[Math.floor(q * (fr.length - 1))];
      // per frame cost = max elapsed since clearRect within that frame
      res({ frames: fr.length, rafMedian: +p(0.5).toFixed(1), rafP95: +p(0.95).toFixed(1), drawMaxMs: +Math.max(...draws).toFixed(2), longTasks: long });
    } })(performance.now());
  })`);
  const after = (await send('Performance.getMetrics')).result.metrics;
  const m = (a, k) => a.find((x) => x.name === k)?.value || 0;
  perf.scriptMsPerSec = +((m(after, 'ScriptDuration') - m(before, 'ScriptDuration')) * 1000 / 6).toFixed(1);
  perf.taskMsPerSec = +((m(after, 'TaskDuration') - m(before, 'TaskDuration')) * 1000 / 6).toFixed(1);
  console.log('perf (4x throttle)', JSON.stringify(perf));
  writeFileSync(join(OUT, 'perf.json'), JSON.stringify(perf, null, 2));
} finally {
  try { ws?.close(); } catch { /* closed */ }
  chrome.kill('SIGTERM');
}
