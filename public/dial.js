// Alertness meter: a 180° ring of 20 segments with the three zones named in words along the arc
// ("Take a break" / "Slower" / "No change"). Deliberately not a speedometer: no numbered scale,
// no centre needle. The current value lights the segments (three-pass glow) and a marker rides
// the outside of the arc on a spring (k 120, c 18; k 200 when dropping into the red zone).
// Zones follow the real score bands in lib/scoring.js: under 40 / 40-74 / 75+.

export const ZONES = [[0, 40, 'alarm'], [40, 75, 'warn'], [75, 100, 'ok']];
const SEGMENTS = 20;
const GAP = 0.03; // radians between segments
const angle = (v) => Math.PI + (Math.PI * v) / 100; // 0 = left, 100 = right, through the top
const zoneOf = (v) => (v < 40 ? 'alarm' : v < 75 ? 'warn' : 'ok');
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export function createDial(canvas, { reducedMotion = false } = {}) {
  const ctx = canvas.getContext('2d');
  let size = 300, dpr = 1, base = null;
  let x = 0, vel = 0, target = 0, k = 120, raf = 0, last = 0, color = '#8FB0C8', shown = false;
  let fromColor = null, toColor = null, colorT0 = 0; // ~400 ms colour cross-fade
  let revealT0 = 0, revealing = false;            // segments light one by one (25 ms stagger)
  let labels = ['Take a break', 'Slower', 'No change'];
  let active = -1; // the zone word that names the current level is bright and bold
  let font = 'system-ui, sans-serif';
  let pal = {};

  const geo = () => ({ c: size / 2, cy: size * 0.6, R: size * 0.405, w: size * 0.055 });

  function readPalette() {
    pal = { ok: css('--lvl-ok'), warn: css('--lvl-warn'), alarm: css('--lvl-alarm'), t1: css('--text-1'), t2: css('--text-2'), t3: css('--text-3'), s3: css('--surface-3') };
    font = getComputedStyle(canvas).fontFamily || font;
  }

  function segPath(g, i, R, w) {
    const a0 = angle((i * 100) / SEGMENTS) + GAP / 2, a1 = angle(((i + 1) * 100) / SEGMENTS) - GAP / 2;
    g.beginPath();
    g.arc(0, 0, R + w / 2, a0, a1);
    g.arc(0, 0, R - w / 2, a1, a0, true);
    g.closePath();
  }

  // static layer: unlit segments tinted by zone + zone words
  function baseLayer() {
    const off = document.createElement('canvas');
    off.width = off.height = Math.round(size * dpr);
    const g = off.getContext('2d');
    const { c, cy, R, w } = geo();
    g.setTransform(dpr, 0, 0, dpr, c * dpr, cy * dpr);
    for (let i = 0; i < SEGMENTS; i++) {
      const z = zoneOf((i + 0.5) * (100 / SEGMENTS));
      g.fillStyle = pal[z]; g.globalAlpha = 0.16;
      segPath(g, i, R, w); g.fill();
    }
    g.globalAlpha = 1;
    // zone words inside the arc: "Take a break" hugs the left end, "No change" the right end,
    // "Slower" sits under the top. Side labels grow toward the centre so they never cross the segments.
    const fs = Math.max(14, Math.round(size * 0.05));
    g.font = `600 ${fs}px ${font}`;
    g.textBaseline = 'middle';
    const side = size * 0.28;
    const place = [
      { i: 0, ang: Math.PI * 1.1, r: size * 0.335, align: 'left' },
      { i: 1, ang: Math.PI * 1.5, r: size * 0.25, align: 'center' },
      { i: 2, ang: Math.PI * 1.9, r: size * 0.335, align: 'right' },
    ];
    for (const p of place) {
      const z = ZONES[p.i][2];
      g.fillStyle = pal[z]; g.globalAlpha = active < 0 || active === p.i ? 0.95 : 0.7;
      g.font = `${active === p.i ? 700 : 600} ${fs}px ${font}`;
      g.textAlign = p.align;
      g.fillText(labels[p.i], p.r * Math.cos(p.ang), p.r * Math.sin(p.ang), p.align === 'center' ? size * 0.4 : side);
    }
    g.globalAlpha = 1;
    return off;
  }

  function resize() {
    size = canvas.clientWidth || 300;
    dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = canvas.height = Math.round(size * dpr);
    readPalette();
    base = baseLayer();
    draw();
  }

  function draw() {
    const { c, cy, R, w } = geo();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(base, 0, 0, size, size);
    if (!shown) return;
    const v = Math.max(0, Math.min(100, x));
    ctx.save();
    ctx.translate(c, cy);
    // lit segments up to the value; the last one partially
    const per = 100 / SEGMENTS;
    const now = performance.now();
    if (toColor) { const k2 = Math.min(1, (now - colorT0) / 400); color = mix(fromColor, toColor, k2); if (k2 >= 1) { color = toColor; toColor = null; } }
    const revealCap = revealing ? ((now - revealT0) / 25) * per : 100;
    if (revealing && revealCap >= v) revealing = false;
    for (let i = 0; i < SEGMENTS; i++) {
      const lit = Math.max(0, Math.min(1, (Math.min(v, revealCap) - i * per) / per));
      if (lit <= 0) break;
      const segColor = color; // lit segments wear the current level colour: a healthy 100 never shows red
      for (const [grow, a] of [[1.9, 0.10], [1.35, 0.22], [1, 0.95]]) {
        ctx.globalAlpha = a * lit;
        ctx.fillStyle = segColor;
        segPath(ctx, i, R, w * grow);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    // marker riding outside the arc, pointing in
    const a = angle(v);
    const ro = R + w * 0.5 + size * 0.025;
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(ro, 0); ctx.lineTo(ro + size * 0.045, -size * 0.022); ctx.lineTo(ro + size * 0.045, size * 0.022); ctx.closePath();
    ctx.fillStyle = pal.t1; ctx.fill();
    ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();
  }

  function loop(now) {
    const dt = Math.min(1 / 30, (now - last) / 1000 || 1 / 60);
    last = now;
    const acc = k * (target - x) - 18 * vel;
    vel += acc * dt; x += vel * dt;
    if (Math.abs(target - x) < 0.05 && Math.abs(vel) < 0.05 && !revealing && !toColor) { x = target; vel = 0; draw(); raf = 0; return; }
    draw();
    raf = requestAnimationFrame(loop);
  }
  function kick() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); } }

  resize();
  addEventListener('resize', resize);

  return {
    // score 0-100, or null to show the unlit meter
    set(score, levelColor, { reveal = false } = {}) {
      if (levelColor && levelColor !== color && shown && !reducedMotion) { fromColor = color; toColor = levelColor; colorT0 = performance.now(); }
      else if (levelColor) color = levelColor;
      if (reveal && !reducedMotion) { revealing = true; revealT0 = performance.now(); }
      // NaN or junk clamps to a parked meter instead of an endless redraw
      const ok = score != null && Number.isFinite(Number(score));
      shown = ok;
      const v = ok ? Math.max(0, Math.min(100, Number(score))) : 0;
      if (!Number.isFinite(x)) { x = 0; vel = 0; }
      k = zoneOf(v) === 'alarm' && zoneOf(target) !== 'alarm' ? 200 : 120;
      target = v;
      if (reducedMotion) { x = v; vel = 0; draw(); return; }
      kick();
    },
    setLabels(words) { labels = words; resize(); },
    setActiveZone(i) { if (i !== active) { active = i; resize(); } },
    // once per session: sweep up and back, about 1.1 s
    wake() {
      if (reducedMotion) return;
      try { if (sessionStorage.getItem('jr.wake')) return; sessionStorage.setItem('jr.wake', '1'); } catch { /* fine */ }
      const keep = { target, shown };
      shown = true; color = pal.ok; target = 100; k = 120; kick();
      setTimeout(() => { target = keep.target; shown = keep.shown; k = 200; kick(); setTimeout(() => { k = 120; }, 600); }, 420); // back within ~1.1 s
    },
    refreshTheme() { resize(); },
    recolor(c) { if (!c || c === color) return; if (reducedMotion) { color = c; draw(); return; } fromColor = color; toColor = c; colorT0 = performance.now(); kick(); },
    setReducedMotion(r) { reducedMotion = r; },
    get value() { return x; },
  };
}

// colour cross-fade between two CSS colours (#hex or rgb())
function rgbOf(c) {
  const h = /^#?([0-9a-f]{6})$/i.exec(c);
  if (h) { const n = parseInt(h[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  const m = /rgba?\(([^)]+)\)/.exec(c);
  return m ? m[1].split(',').slice(0, 3).map(Number) : [143, 176, 200];
}
function mix(a, b, k) {
  const A = rgbOf(a), B = rgbOf(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * k)).join(',')})`;
}
