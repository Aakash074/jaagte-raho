// Proof screenshots for "Tara's ears": the 1440 judge view with truck noise on and a voice reply.
// Headless Chrome over the DevTools protocol. The fake mic lives HERE ONLY: a synthetic voice
// (moving pitch, syllable bursts) and a short horn tap are injected as the getUserMedia stream, and a
// scripted SpeechRecognition returns words while the fake voice plays. The app code is untouched.
//   PORT=<free port> node server.js &   then   E2E_URL=http://localhost:<port> node scripts/ears-shots.mjs [outDir]
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.E2E_URL || 'http://localhost:4318';
const OUT = process.argv[2] || 'shots';
const DBG = Number(process.env.DBG_PORT) || 9000 + Math.floor(Math.random() * 900);
const PHONE = process.env.PHONE === '1';
const VW = PHONE ? 390 : 1440, VH = PHONE ? 844 : 900;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FAKE = `(() => {
  const ac = new AudioContext();
  const dest = ac.createMediaStreamDestination();
  // quiet cab bed so the floor has something to track
  const len = ac.sampleRate * 2, nb = ac.createBuffer(1, len, ac.sampleRate), d = nb.getChannelData(0);
  let b = 0; for (let i = 0; i < len; i++) { b = 0.97 * b + 0.03 * (Math.random() * 2 - 1); d[i] = b * 0.5 + (Math.random() * 2 - 1) * 0.004; }
  const bed = ac.createBufferSource(); bed.buffer = nb; bed.loop = true; bed.connect(dest); bed.start();
  // voice: a sawtooth glottal source through two formant band-passes, gated into syllables
  const src = ac.createOscillator(); src.type = 'sawtooth'; src.frequency.value = 140;
  const f1 = ac.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 700; f1.Q.value = 3;
  const f2 = ac.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 1600; f2.Q.value = 4;
  const gate = ac.createGain(); gate.gain.value = 0;
  src.connect(f1); src.connect(f2); f1.connect(gate); f2.connect(gate); gate.connect(dest); src.start();
  window.__fakeVoice = (ms) => {
    ac.resume();
    const t0 = ac.currentTime + 0.02, n = Math.max(2, Math.round(ms / 230));
    for (let i = 0; i < n; i++) {
      const s = t0 + i * 0.23;
      gate.gain.setValueAtTime(0, s); gate.gain.linearRampToValueAtTime(1.6, s + 0.04); gate.gain.linearRampToValueAtTime(1.1, s + 0.15); gate.gain.linearRampToValueAtTime(0.02, s + 0.21);
      src.frequency.setValueAtTime(120 + ((i * 37) % 70), s); src.frequency.linearRampToValueAtTime(150 + ((i * 53) % 60), s + 0.2);
      f1.frequency.setValueAtTime(500 + ((i * 131) % 400), s); f2.frequency.setValueAtTime(1200 + ((i * 271) % 900), s);
    }
  };
  // a horn tap: 50 ms, too short to be voice (lib/vad.js transientMs)
  const horn = ac.createOscillator(); horn.type = 'square'; horn.frequency.value = 480;
  const hg = ac.createGain(); hg.gain.value = 0; horn.connect(hg); hg.connect(dest); horn.start();
  window.__fakeHorn = () => { ac.resume(); const s = ac.currentTime + 0.02; hg.gain.setValueAtTime(0.5, s); hg.gain.setValueAtTime(0, s + 0.05); };
  navigator.mediaDevices.getUserMedia = async () => { await ac.resume(); return dest.stream; };
  // scripted recogniser: hears the fake voice it starts, then returns words
  const SAY = ['two trucks and a bus', 'all good, road is clear', 'yes I am fine, chai at the next dhaba'];
  let k = 0;
  class FakeSR {
    constructor() { this.timers = []; }
    start() {
      const at = (ms, fn) => this.timers.push(setTimeout(fn, ms));
      const lead = 1500 + (k % 3) * 400; const words = SAY[k++ % SAY.length];
      at(lead, () => window.__fakeVoice(1600));
      at(lead + 150, () => this.onspeechstart?.());
      const res = (fin) => ({ resultIndex: 0, results: Object.assign([Object.assign([{ transcript: words, confidence: 0.9 }], { isFinal: fin })], {}) });
      at(lead + 700, () => this.onresult?.(res(false)));
      at(lead + 1600, () => this.onresult?.(res(true)));
    }
    stop() { this.abort(); }
    abort() { this.timers.forEach(clearTimeout); this.timers = []; }
  }
  Object.defineProperty(window, 'webkitSpeechRecognition', { value: FakeSR, configurable: true });
  Object.defineProperty(window, 'SpeechRecognition', { value: FakeSR, configurable: true });
  // headless Chrome's own TTS ends instantly; with no voices the app reads each line as a caption for its
  // reading time (the real speaking window), so the muted 'Tara speaking' frames show as on a phone
  if (window.speechSynthesis) speechSynthesis.getVoices = () => [];
  localStorage.setItem('jr.theme', JSON.stringify('day'));
})();`;

async function main() {
  if (await fetch(`http://127.0.0.1:${DBG}/json/version`).then(() => true, () => false)) throw new Error(`debug port ${DBG} busy`);
  mkdirSync(OUT, { recursive: true });
  const prof = mkdtempSync(join(tmpdir(), 'jr-ears-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${DBG}`, `--user-data-dir=${prof}`, '--no-first-run', '--autoplay-policy=no-user-gesture-required',
    '--use-fake-ui-for-media-stream', `--window-size=${VW},${VH}`, 'about:blank'], { stdio: 'ignore' });
  let ws, id = 0; const pending = new Map(); const errors = [];
  try {
    let target;
    for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${DBG}/json`)).json()).find((t) => t.type === 'page'); } catch { /* starting */ } }
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r));
    ws.addEventListener('message', (m) => { const x = JSON.parse(m.data); if (x.id && pending.has(x.id)) { pending.get(x.id)(x); pending.delete(x.id); } if (x.method === 'Runtime.exceptionThrown') errors.push(x.params.exceptionDetails.exception?.description || x.params.exceptionDetails.text); });
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
    const waitFor = async (expr, what, ms = 60000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr)) return; await sleep(250); } throw new Error(`timed out: ${what} ${errors.join(' | ')}`); };
    const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, name), Buffer.from(r.result.data, 'base64')); console.log('saved', join(OUT, name)); };
    await send('Runtime.enable'); await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: VW, height: VH, deviceScaleFactor: PHONE ? 2 : 1, mobile: PHONE });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE });
    await send('Page.navigate', { url: `${BASE}/?demo=1&ears=1` });
    await waitFor(`typeof document.getElementById('demoDriverBtn')?.onclick === 'function'`, 'start screen');
    if (await ev(`!!document.getElementById('authDemoDriver') && !document.getElementById('authSheet')?.hidden`)) {
      await ev(`document.getElementById('authDemoDriver').click()`);
      await waitFor(`document.getElementById('authSheet').hidden`, 'demo login');
    }
    await ev(`document.getElementById('demoDriverBtn').click()`);
    await waitFor(`!!document.getElementById('ears')`, 'ears mounted');
    const inPanel = await ev(`!!document.getElementById('checkPanel').querySelector('#ears') && !document.querySelector('.col-main #ears')`);
    if (!inPanel) throw new Error('ears is not inside #checkPanel');
    if (PHONE) { // ?ears=1 on a phone: the Details sheet opens on the panel; the main screen never holds it
      await waitFor(`document.getElementById('checkPanel').classList.contains('open')`, 'Details sheet open');
      await waitFor(`(JSON.parse(localStorage.getItem('jr.trip'))?.trip?.calibDone || 0) >= 1`, 'a reply', 120000);
      await sleep(600);
      await shot('ears-phone-details.png');
      if (errors.length) throw new Error('page exceptions: ' + errors.join(' | '));
      console.log('ok phone'); return;
    }
    // truck noise on (the existing demo button)
    await waitFor(`!!document.querySelector('.noise-meter__demo')`, 'truck noise button');
    await ev(`document.querySelector('.noise-meter__demo').click()`);
    // two baseline replies, then a scored check-in with "usual" on the stopwatch
    await waitFor(`(JSON.parse(localStorage.getItem('jr.trip'))?.trip?.calibDone || 0) >= 2`, 'baseline', 120000);
    await ev(`document.getElementById('ears').scrollIntoView({ block: 'start' })`);
    await waitFor(`/%/.test(document.getElementById('earsPace').textContent)`, 'a scored reply with pace vs usual', 180000);
    await sleep(400);
    await ev(`window.__fakeHorn()`);
    await sleep(700);
    await shot('ears-1440-truck-noise-reply.png');
    const state = await ev(`JSON.stringify({ watch: document.getElementById('earsWatch').textContent, pace: document.getElementById('earsPace').textContent, loud: document.getElementById('earsLoud').textContent, noise: document.querySelector('.noise-meter__line')?.textContent })`);
    console.log(state);
    // the next question: stopwatch running live under truck noise
    await waitFor(`document.getElementById('earsWatch').dataset.running === 'true'`, 'next question stopwatch', 120000);
    await sleep(900);
    await shot('ears-1440-stopwatch-live.png');
    await waitFor(`document.getElementById('earsWatch').dataset.running === 'false'`, 'frozen on onset', 30000);
    await sleep(1200);
    await shot('ears-1440-frozen.png');
    if (errors.length) throw new Error('page exceptions: ' + errors.join(' | '));
    console.log('ok', state);
  } finally {
    try { ws?.close(); } catch { /* closed */ }
    chrome.kill('SIGTERM');
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
