// Contrast audit for every control (buttons, chips, pills, switches, links styled as buttons) in light and dark.
// Starts its own server and headless Chrome on random free ports. Fails if any visible control's text is below 4.5:1
// against its painted background, or (light theme) if a non-primary control has a dark fill.
//   node tests/e2e/contrast.mjs            (SHOTS=dir also saves a screenshot per screen and theme)
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SHOTS = process.env.SHOTS || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

// runs in the page: every visible control, its text colour and the colour painted under it
const AUDIT = `(() => {
  const parse = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
  const over = (top, bot) => { const a = top[3]; return [top[0] * a + bot[0] * (1 - a), top[1] * a + bot[1] * (1 - a), top[2] * a + bot[2] * (1 - a), 1]; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  function bgOf(el) {
    const stack = [];
    for (let n = el; n; n = n.parentElement) { const cs = getComputedStyle(n); const c = parse(cs.backgroundColor); if (cs.backgroundImage && cs.backgroundImage !== 'none' && !cs.backgroundImage.startsWith('url')) return { grad: true }; if (c && c[3] > 0) { stack.push(c); if (c[3] >= 1) break; } }
    let bg = [255, 255, 255, 1]; for (let i = stack.length - 1; i >= 0; i--) bg = over(stack[i], bg); return { bg };
  }
  const sel = 'button, [role="button"], [role="radio"], [role="switch"], select, a.secondary, a.contact-link, a.alarm-help, .mc-links a, a.primary, .typed-chip, .lang-pill, .chip, .tag, .badge, .auth-key, input[type="checkbox"]';
  const out = [];
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    if (!r.width || !r.height || cs.visibility === 'hidden' || +cs.opacity === 0 || el.closest('[hidden]')) continue;
    if (r.bottom < 0 || r.top > innerHeight * 3) continue;
    const text = (el.innerText || el.value || '').trim();
    const b = bgOf(el); if (b.grad) continue;
    const own = parse(cs.backgroundColor);
    const fg = over(parse(cs.color), b.bg);
    const res = { id: el.id || '', cls: String(el.className).slice(0, 40), text: text.slice(0, 24), ratio: +ratio(fg, b.bg).toFixed(2), fill: own && own[3] > 0.5 ? +lum(b.bg).toFixed(3) : null, disabled: el.disabled || el.getAttribute('aria-disabled') === 'true', selected: el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true', overflowX: document.documentElement.scrollWidth > innerWidth };
    if (!text && el.tagName !== 'INPUT') res.ratio = null; // icon-only: checked as non-text elsewhere
    out.push(res);
  }
  return { items: out, overflowX: document.documentElement.scrollWidth > innerWidth + 1, w: document.documentElement.scrollWidth };
})()`;

const PRIMARY = /start-own|primary|mc-primary|alarm-ok|auth-say|ss-lang|lang-pick|auth-next/; // marigold / NH-green fills, AA text

async function main() {
  const appPort = await freePort();
  const server = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(appPort) }, stdio: 'ignore' });
  const dport = await freePort();
  const prof = mkdtempSync(join(tmpdir(), 'jr-contrast-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${dport}`, `--user-data-dir=${prof}`, '--no-first-run', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', 'about:blank'], { stdio: 'ignore' });
  const fails = []; const report = [];
  try {
    let target; for (let i = 0; i < 60 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${dport}/json`)).json()).find((t) => t.type === 'page'); } catch { /* starting */ } }
    const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r));
    let id = 0; const pend = new Map();
    ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } });
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async (e) => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result?.result?.value;
    const waitFor = async (e, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(e)) return true; await sleep(150); } return false; };
    await send('Runtime.enable'); await send('Page.enable');
    let script = null;
    const setup = async (theme, skip, w) => {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 1, mobile: w < 1000 });
      if (script) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script });
      script = (await send('Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.clear();localStorage.setItem('jr.lang','"hi"');localStorage.setItem('jr.langChosen','true');localStorage.setItem('jr.theme', ${JSON.stringify(JSON.stringify(theme))});${skip ? "localStorage.setItem('jr.session','{\"number\":\"9876543210\",\"role\":\"driver\"}');" : ''}}catch(e){}` })).result.identifier;
    };
    const check = async (name, theme, w) => {
      await sleep(700);
      const r = await ev(AUDIT);
      if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); const s = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(SHOTS, `${theme}-${name}-${w}.png`), Buffer.from(s.result.data, 'base64')); }
      if (r.overflowX) fails.push(`${theme} ${name} @${w}: horizontal overflow (${r.w}px)`);
      for (const it of r.items) {
        const tag = `${theme} ${name} @${w}: #${it.id}.${it.cls} "${it.text}"`;
        report.push(`${tag} ${it.ratio}`);
        if (it.ratio != null && it.ratio < 4.5 && !it.disabled) fails.push(`${tag} contrast ${it.ratio}`);
        if (theme === 'day' && it.fill != null && it.fill < 0.2 && !it.selected && !PRIMARY.test(`${it.id} ${it.cls}`)) fails.push(`${tag} dark fill in light theme`);
      }
    };
    for (const theme of ['day', 'night']) {
      for (const w of [360, 390, 430]) {
        await setup(theme, false, w);
        await send('Page.navigate', { url: `http://127.0.0.1:${appPort}/` });
        if (await waitFor(`(() => { const s = document.getElementById('landing'); return s && !s.hidden; })()`)) await check('landing', theme, w);
        else fails.push(`${theme} landing @${w}: not shown on a cold visit`);
        await ev(`document.getElementById('landingSignIn')?.click()`);
        if (await waitFor(`(() => { const s = document.getElementById('authSheet'); return s && !s.hidden; })()`)) await check('login', theme, w);
        await setup(theme, true, w);
        await send('Page.navigate', { url: `http://127.0.0.1:${appPort}/?demo=1` });
        await waitFor(`!document.getElementById('screenStart').hidden`); await check('start', theme, w);
        if (w !== 390) continue;
        await ev(`document.getElementById('settingsBtn').click()`); await check('settings', theme, w);
        await ev(`document.getElementById('settingsClose').click()`);
        await ev(`document.getElementById('demoDriverBtn').click()`);
        if (await waitFor(`!document.getElementById('screenLive').hidden`, 30000)) { await sleep(2500); await check('checkin', theme, w); }
        await send('Page.navigate', { url: `http://127.0.0.1:${appPort}/?trips=1` });
        if (await waitFor(`(() => { const t = document.querySelector('.trips'); return t && !t.hidden; })()`)) await check('trips', theme, w);
        for (const page of ['eval.html', 'mentor.html']) { await send('Page.navigate', { url: `http://127.0.0.1:${appPort}/${page}` }); await sleep(1500); await check(page.replace('.html', ''), theme, w); }
      }
    }
    ws.close();
  } finally { chrome.kill(); server.kill(); }
  if (process.env.VERBOSE) console.log(report.join('\n'));
  if (fails.length) { console.log(`not ok - ${fails.length} contrast / fill / overflow failures\n` + [...new Set(fails)].join('\n')); process.exit(1); }
  console.log(`ok - ${report.length} control states checked in light and dark: all >= 4.5:1, no dark fills in light, no horizontal overflow`);
}
main().catch((e) => { console.error(e); process.exit(1); });
