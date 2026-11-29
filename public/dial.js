// Alertness dial: 240° sweep (gap at the bottom for the odometer), ticks cached to an offscreen
// canvas, a three-pass glowing arc, a tapered needle on a spring (k 120, c 18), and a one-time
// wake-up sweep. Zones follow the real score bands in lib/scoring.js: under 40 = red,
// 40-74 = amber, 75+ = no change noticed.

const DEG = Math.PI / 180;
const START = 150, SWEEP = 240; // degrees, canvas convention (0 = +x, clockwise)
const angle = (v) => (START + (SWEEP * v) / 100) * DEG;
export const ZONES = [[0, 40, 'alarm'], [40, 75, 'warn'], [75, 100, 'ok']];

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export function createDial(canvas, { reducedMotion = false } = {}) {
  const ctx = canvas.getContext('2d');
  let size = 300, dpr = 1, ticksDim = null, ticksHi = null;
  let x = 0, vel = 0, target = 0, k = 120, raf = 0, last = 0, color = '#8FB0C8', shown = false;
  let pal = {};

  function readPalette() {
    pal = { ok: css('--lvl-ok'), warn: css('--lvl-warn'), alarm: css('--lvl-alarm'), t1: css('--text-1'), t2: css('--text-2'), t3: css('--text-3'), s3: css('--surface-3'), hair: css('--hairline') };
  }

  function tickLayer(col, alpha) {
    const off = document.createElement('canvas');
    off.width = off.height = Math.round(size * dpr);
    const g = off.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const c = size / 2;
    g.strokeStyle = col; g.fillStyle = col; g.globalAlpha = alpha;
    for (let v = 0; v <= 100; v += 2) {
      const major = v % 10 === 0;
      const a = angle(v), r1 = size * 0.40, r0 = r1 - size * (major ? 0.07 : 0.035);
      g.lineWidth = major ? 2 : 1;
      g.beginPath(); g.moveTo(c + r0 * Math.cos(a), c + r0 * Math.sin(a)); g.lineTo(c + r1 * Math.cos(a), c + r1 * Math.sin(a)); g.stroke();
    }
    g.font = `500 ${size > 380 ? 14 : 12}px "Barlow Condensed", "Arial Narrow", system-ui, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let v = 0; v <= 100; v += 20) { const a = angle(v), r = size * 0.27; g.fillText(String(v), c + r * Math.cos(a), c + r * Math.sin(a)); }
    return off;
  }

  function resize() {
    size = canvas.clientWidth || 300;
    dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = canvas.height = Math.round(size * dpr);
    readPalette();
    ticksDim = tickLayer(pal.t3, 0.5);
    ticksHi = tickLayer(pal.t2, 0.95);
    draw();
  }

  const levelOf = (v) => (v < 40 ? 'alarm' : v < 75 ? 'warn' : 'ok');

  function draw() {
    const S = size, c = S / 2, R = S * 0.42, w = S * 0.035;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, S, S);
    // zone tints on the track
    ctx.lineWidth = w; ctx.lineCap = 'butt';
    for (const [a, b, z] of ZONES) {
      ctx.strokeStyle = pal[z]; ctx.globalAlpha = 0.10;
      ctx.beginPath(); ctx.arc(c, c, R, angle(a), angle(b)); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.drawImage(ticksDim, 0, 0, S, S);
    const v = Math.max(0, Math.min(100, x));
    if (shown && v > 0.3) {
      // brighter ticks under the active arc
      ctx.save();
      ctx.beginPath(); ctx.moveTo(c, c); ctx.arc(c, c, S, angle(0), angle(v)); ctx.closePath(); ctx.clip();
      ctx.drawImage(ticksHi, 0, 0, S, S);
      ctx.restore();
      // glowing arc: wide/low alpha, mid, core
      let stroke = color;
      if (ctx.createConicGradient) {
        const g = ctx.createConicGradient(angle(0) - 0.05, c, c);
        g.addColorStop(0, shade(color, 0.85)); g.addColorStop(Math.min(0.999, (SWEEP * v / 100) / 360 + 0.01), color); g.addColorStop(1, color);
        stroke = g;
      }
      ctx.lineCap = 'round';
      for (const [mul, a] of [[3, 0.12], [1.6, 0.25], [1, 0.95]]) {
        ctx.globalAlpha = a; ctx.strokeStyle = stroke; ctx.lineWidth = w * mul;
        ctx.beginPath(); ctx.arc(c, c, R, angle(0), angle(v)); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      const ta = angle(v);
      const tx = c + R * Math.cos(ta), ty = c + R * Math.sin(ta);
      ctx.fillStyle = color; ctx.globalAlpha = 0.25;
      ctx.beginPath(); ctx.arc(tx, ty, w * 1.6, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(tx, ty, w * 0.7, 0, Math.PI * 2); ctx.fill();
    }
    // needle: tapered, from 0.10 behind the hub to 0.40
    const a = angle(v);
    ctx.save();
    ctx.translate(c, c); ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(-S * 0.10, -2); ctx.lineTo(S * 0.40, -0.75); ctx.lineTo(S * 0.40, 0.75); ctx.lineTo(-S * 0.10, 2); ctx.closePath();
    ctx.fillStyle = pal.t1; ctx.fill();
    ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();
    ctx.beginPath(); ctx.arc(c, c, 5, 0, Math.PI * 2);
    ctx.fillStyle = pal.s3; ctx.fill(); ctx.strokeStyle = pal.hair; ctx.lineWidth = 1; ctx.stroke();
  }

  function loop(now) {
    const dt = Math.min(1 / 30, (now - last) / 1000 || 1 / 60);
    last = now;
    const acc = k * (target - x) - 18 * vel;
    vel += acc * dt; x += vel * dt;
    if (Math.abs(target - x) < 0.05 && Math.abs(vel) < 0.05) { x = target; vel = 0; draw(); raf = 0; return; }
    draw();
    raf = requestAnimationFrame(loop);
  }
  function kick() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); } }

  resize();
  addEventListener('resize', resize);

  return {
    // score: number 0-100, or null to park the needle with no arc
    set(score, levelColor) {
      if (levelColor) color = levelColor;
      shown = score != null;
      const v = score == null ? 0 : Math.max(0, Math.min(100, score));
      k = levelOf(v) === 'alarm' && levelOf(target) !== 'alarm' ? 200 : 120;
      target = v;
      if (reducedMotion) { x = v; vel = 0; draw(); return; }
      kick();
    },
    // once per session: 0 -> 100 -> value, about 1.1 s
    wake() {
      if (reducedMotion) return;
      try { if (sessionStorage.getItem('jr.wake')) return; sessionStorage.setItem('jr.wake', '1'); } catch { /* fine */ }
      const keep = { target, shown };
      shown = true; color = pal.ok; target = 100; k = 120; kick();
      setTimeout(() => { target = keep.target; shown = keep.shown; kick(); }, 550);
    },
    refreshTheme() { resize(); },
    setReducedMotion(r) { reducedMotion = r; },
    get value() { return x; },
  };
}

function shade(hex, f) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => Math.round(x * f));
  return `rgb(${c.join(',')})`;
}
