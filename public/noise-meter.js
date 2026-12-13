// Compact cab-noise meter: "Cab noise: −42 dBFS · Voice +14 dB above noise". Read-only: it only
// reads voice.js noiseState(). Mountable anywhere (live card, Why trace). Levels are dBFS from the
// mic, relative values, not calibrated sound pressure. Uses the existing CSS tokens.
import { meterLine } from './lib/vad.js';

const CSS = `
.noise-meter{display:flex;flex-direction:column;gap:var(--s2);padding-top:var(--s3);border-top:1px solid var(--hairline)}
.noise-meter__line{margin:0;font-size:var(--t-label);color:var(--text-2);font-variant-numeric:tabular-nums}
.noise-meter__bar{position:relative;height:6px;border-radius:var(--r-pill);background:var(--surface-3);overflow:hidden}
.noise-meter__floor,.noise-meter__voice{position:absolute;top:0;bottom:0;left:0;border-radius:var(--r-pill);transition:width var(--d-fast) var(--ease-out)}
.noise-meter__floor{background:var(--text-3);opacity:.55}
.noise-meter__voice{background:var(--lvl-ok);mix-blend-mode:normal;opacity:.9}
.noise-meter.is-noisy .noise-meter__voice{background:var(--lvl-warn)}
.noise-meter__demo{align-self:flex-start;min-height:40px;padding:0 var(--s4);border-radius:var(--r-pill);border:1px solid var(--hairline);background:var(--surface-2);color:var(--text-1);font:inherit;font-size:var(--t-label);cursor:pointer}
.noise-meter__demo[aria-pressed="true"]{border-color:var(--lvl-warn);color:var(--lvl-warn)}
`;

// -90..0 dBFS -> 0..100 %
const METER_RANGE_DB = 90;
const pos = (db) => Math.max(0, Math.min(100, ((db + METER_RANGE_DB) / METER_RANGE_DB) * 100));

export function mountNoiseMeter(host, { state, truckNoise = null, demo = false } = {}) {
  if (!host || !state) return null;
  if (!document.getElementById('noiseMeterCss')) {
    const st = document.createElement('style'); st.id = 'noiseMeterCss'; st.textContent = CSS; document.head.append(st);
  }
  const el = document.createElement('div');
  el.className = 'noise-meter';
  el.innerHTML = '<p class="noise-meter__line" lang="en" aria-live="off"></p><div class="noise-meter__bar" aria-hidden="true"><span class="noise-meter__floor"></span><span class="noise-meter__voice"></span></div>';
  const line = el.querySelector('.noise-meter__line');
  const floorEl = el.querySelector('.noise-meter__floor');
  const voiceEl = el.querySelector('.noise-meter__voice');
  if (demo && truckNoise) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'noise-meter__demo'; b.setAttribute('aria-pressed', 'false');
    b.textContent = 'Try it: add truck noise';
    b.onclick = () => {
      const on = !truckNoise.on();
      if (on) truckNoise.start(); else truckNoise.stop();
      b.setAttribute('aria-pressed', String(on));
      b.textContent = on ? 'Stop truck noise' : 'Try it: add truck noise';
    };
    el.append(b);
  }
  host.append(el);
  const paint = () => {
    const s = state();
    line.textContent = s.off === 'audio-capture' ? 'Cab noise: meter off (the speech service needs the mic on this phone)' : s.off ? 'Cab noise: meter off' : meterLine(s);
    floorEl.style.width = s.floorDb == null ? '0%' : `${pos(s.floorDb)}%`;
    voiceEl.style.width = s.voiceDb == null ? '0%' : `${pos(s.voiceDb)}%`;
    el.classList.toggle('is-noisy', Boolean(s.noisy));
  };
  paint();
  const timer = setInterval(paint, 250);
  return { el, destroy() { clearInterval(timer); el.remove(); } };
}
