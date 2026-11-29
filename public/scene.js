// Ambient night highway, canvas 2D. Peripheral vision through a windscreen: never the subject.
// Seven layers: horizon haze, stars, far bokeh, road, lane dashes, lamp posts (+ pools); the sky
// gradient and the cab vignette are CSS. Fixed object pools, pre-rendered glow sprites,
// 30 fps by default, DPR capped, paused when hidden, degrades itself on slow frames.

const HORIZON = 0.42;
const ZFAR = 60;

function sprite(rgb, core = 0.9) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, `rgba(${rgb},${core})`);
  grad.addColorStop(0.25, `rgba(${rgb},${core * 0.45})`);
  grad.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return c;
}

export function createScene(canvas, { reducedMotion = false } = {}) {
  const ctx = canvas.getContext('2d', { alpha: true });
  const head = sprite('255,236,200');
  const tail = sprite('255,60,50');
  const lamp = sprite('255,170,70', 0.55);
  const pool = sprite('255,160,60', 0.05);
  // horizon haze: a soft vertical gradient (distant town sodium glow), not a hard band
  const haze = document.createElement('canvas');
  haze.width = 4; haze.height = 80;
  { const g = haze.getContext('2d'); const gr = g.createLinearGradient(0, 0, 0, 80);
    gr.addColorStop(0, 'rgba(255,170,70,0)'); gr.addColorStop(0.6, 'rgba(255,170,70,0.06)'); gr.addColorStop(1, 'rgba(255,170,70,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 4, 80); }
  let W = 0, H = 0, dpr = 1, phone = true, roadFill = '#0A0D11', edgeFill = 'rgba(220,213,200,0.1)';
  let stars = [], bokeh = [];
  let dist = 0, v = 9, vTarget = 9, t = 0;
  let mode = 'idle', setting = 'on', running = false, last = 0, raf = 0;
  let interval = 33, degraded = false;
  const frameMs = [];
  let slowSince = 0;
  const stats = { fps: 0, avgMs: 0, degraded: false, frames: 0 };
  let fpsCount = 0, fpsT = 0;

  function resize() {
    const w = innerWidth, h = innerHeight;
    phone = w < 700;
    dpr = Math.min(devicePixelRatio || 1, 1.5);
    if (w * h > 1.5e6) dpr = Math.min(dpr, 1.25);
    W = w; H = h;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    const hy = H * HORIZON;
    roadFill = ctx.createLinearGradient(0, hy, 0, H);
    roadFill.addColorStop(0, '#0B0E13'); roadFill.addColorStop(0.5, '#141A22'); roadFill.addColorStop(1, '#1D242E');
    edgeFill = ctx.createLinearGradient(0, hy, 0, H);
    edgeFill.addColorStop(0, 'rgba(220,213,200,0)'); edgeFill.addColorStop(0.35, 'rgba(220,213,200,0.04)'); edgeFill.addColorStop(1, 'rgba(220,213,200,0.08)');
    seed();
    if (!running) frame(performance.now(), true);
  }

  function seed() {
    const n = (phone ? 40 : 70) >> (degraded ? 1 : 0);
    stars = Array.from({ length: n }, () => ({
      x: Math.random(), y: Math.random() * (HORIZON - 0.03), r: 0.4 + Math.random() * 0.7,
      a: 0.15 + Math.random() * 0.3, ph: Math.random() * 6.28, per: 6 + Math.random() * 5,
    }));
    const nb = (phone ? 6 : 9) >> (degraded ? 1 : 0);
    bokeh = Array.from({ length: nb + 5 }, (_, i) => ({ tail: i >= nb, z: 25 + Math.random() * 35 }));
  }

  const proj = (worldX, z) => {
    const s = 1 / z;
    const vx = W * 0.5 + Math.sin(t * 0.05) * W * 0.01;
    return [vx + worldX * s * W * 0.5, H * HORIZON + (H - H * HORIZON) * s, s];
  };

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const hy = H * HORIZON;
    const driving = mode === 'drive' || mode === 'dim';
    // horizon haze (distant town sodium glow)
    // stars
    ctx.fillStyle = '#DCD5C8';
    for (const s of stars) {
      ctx.globalAlpha = (s.a + 0.1 * Math.sin(t * 6.283 / s.per + s.ph)) * (driving ? 0.5 : 1);
      const x = ((s.x * W + t * 0.5) % W);
      ctx.beginPath(); ctx.arc(x, s.y * H, s.r, 0, 6.283); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // road surface
    const [l1, y1] = proj(-1.6, 1), [r1] = proj(1.6, 1), [l2, y2] = proj(-1.6, ZFAR), [r2] = proj(1.6, ZFAR);
    // asphalt: a trapezoid that lightens toward the driver, so it reads as a road at a glance
    ctx.fillStyle = roadFill;
    ctx.beginPath(); ctx.moveTo(l2, y2); ctx.lineTo(r2, y2); ctx.lineTo(r1, y1); ctx.lineTo(l1, y1); ctx.closePath(); ctx.fill();
    // soft shoulder edges: fade in from the vanishing point, never a hard stray line
    ctx.strokeStyle = edgeFill; ctx.lineWidth = 2;
    for (const side of [-1.75, 1.75]) { const [xa, ya] = proj(side, ZFAR), [xb, yb] = proj(side, 1); ctx.beginPath(); ctx.moveTo(xa, ya); ctx.lineTo(xb, yb); ctx.stroke(); }
    // lane dashes (length 1.2, gap 1.8) on two lane dividers; none behind the centre text column / orb
    ctx.fillStyle = '#C9C2B4';
    const vxNow = W * 0.5 + Math.sin(t * 0.05) * W * 0.01;
    for (const lx of [-0.62, 0.62]) for (let z0 = 3 - (dist % 3) + 0.2; z0 < 40; z0 += 3) {
      const z1 = z0 + 1.2;
      const [ax, ay, s] = proj(lx - 0.03, z0), [bx] = proj(lx + 0.03, z0), [cx, cy] = proj(lx + 0.03, z1), [dx] = proj(lx - 0.03, z1);
      if (Math.abs((ax + bx) / 2 - vxNow) < W * 0.08 && ay > H * HORIZON + 20) continue;
      // fade the nearest dashes so none draws through the orb at the bottom
      const near = ay > H * 0.8 ? Math.max(0, 1 - (ay - H * 0.8) / (H * 0.2)) : 1;
      ctx.globalAlpha = Math.min(0.42, 0.08 + 0.3 * s * 8) * near;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, ay); ctx.lineTo(cx, cy); ctx.lineTo(dx, cy); ctx.closePath(); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // lamp posts on the left shoulder, every 14 units
    ctx.globalCompositeOperation = 'lighter';
    for (let z = 14 - (dist % 14); z < ZFAR; z += 14) {
      if (z < 0.9) continue;
      const [x, y, s] = proj(-1.95, z);
      const top = y - 1.3 * s * (H - hy) * 0.9;
      const a = Math.min(0.5, 0.1 + 0.4 * s * 8) * (z < 1.6 ? (z - 0.9) / 0.7 : 1);
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = '#1A2129'; ctx.lineWidth = Math.max(1, 3 * s);
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, top); ctx.stroke();
      ctx.globalCompositeOperation = 'lighter';
      const r = Math.min(160, 90 * s * 10);
      ctx.globalAlpha = a;
      ctx.drawImage(lamp, x - r, top - r, r * 2, r * 2);
      if (!driving) {
        const pw = 1.4 * s * W * 0.5;
        ctx.globalAlpha = 1;
        ctx.drawImage(pool, x + pw * 0.2 - pw, y - pw * 0.25, pw * 2, pw * 0.5);
      }
    }
    // far bokeh: oncoming headlight pairs (left lane), tail lights ahead (right lane)
    for (const b of bokeh) {
      const lane = b.tail ? 0.8 : -0.8;
      const img = b.tail ? tail : head;
      for (const off of [-0.09, 0.09]) {
        const [x, y, s] = proj(lane + off, b.z);
        const r = Math.max(1.5, Math.min(14, 6 * s * 40));
        ctx.globalAlpha = Math.max(0.1, Math.min(0.5, 0.1 + 0.35 * s * 10));
        ctx.drawImage(img, x - r, y - r * 1.3, r * 2, r * 2);
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  function step(dt) {
    v += (vTarget - v) * Math.min(1, dt / (mode === 'alarm' ? 0.6 : 1.2));
    dist += v * dt;
    t += dt;
    for (const b of bokeh) {
      b.z -= (b.tail ? 1.2 : 6) * (v / 9) * dt + (b.tail ? 0 : 0);
      if (b.z < 0.8) b.z = ZFAR + Math.random() * 10;
    }
  }

  let lastRaf = 0, slowRafSince = 0;
  const rafDeltas = [];
  function frame(now, once = false) {
    if (!once) {
      raf = requestAnimationFrame(frame);
      // whole-frame budget: if the page's own frames run slower than 45 ms for 1 s, drop detail and go to 24 fps
      if (lastRaf) { rafDeltas.push(now - lastRaf); if (rafDeltas.length > 30) rafDeltas.shift(); }
      lastRaf = now;
      const avgRaf = rafDeltas.length ? rafDeltas.reduce((a, b) => a + b, 0) / rafDeltas.length : 0;
      if (!degraded && avgRaf > 45) { if (!slowRafSince) slowRafSince = now; else if (now - slowRafSince > 1000) { degraded = true; stats.degraded = true; interval = 41; seed(); } }
      else if (avgRaf <= 45) slowRafSince = 0;
      if (now - last < interval) return;
    }
    const dt = Math.min(1 / 15, (now - last) / 1000 || 0);
    last = now;
    const t0 = performance.now();
    if (!once) step(dt);
    draw();
    const ms = performance.now() - t0;
    frameMs.push(ms); if (frameMs.length > 60) frameMs.shift();
    const avg = frameMs.reduce((a, b) => a + b, 0) / frameMs.length;
    stats.avgMs = Math.round(avg * 100) / 100;
    stats.frames++;
    fpsCount++;
    if (now - fpsT > 1000) { stats.fps = Math.round((fpsCount * 1000) / (now - fpsT)); fpsCount = 0; fpsT = now; }
    // self-degrade: average over 12 ms for 2 s -> halve stars/bokeh, 24 fps
    if (!degraded && avg > 12) { if (!slowSince) slowSince = now; else if (now - slowSince > 2000) { degraded = true; stats.degraded = true; interval = 41; seed(); } }
    else slowSince = 0;
    // desktop may run at 60 fps when frames are cheap
    if (!degraded && !phone && frameMs.length === 60) interval = avg < 6 ? 16 : 33;
  }

  function start() {
    if (running || setting !== 'on' || reducedMotion || document.hidden) return;
    running = true;
    last = performance.now(); fpsT = last;
    raf = requestAnimationFrame(frame);
  }
  function stop() { running = false; cancelAnimationFrame(raf); }

  function apply() {
    canvas.hidden = setting === 'off';
    // start screen and setup/calibration: clearly visible; driving: dimmed for low peripheral contrast
    const op = { idle: 0.55, drive: 0.28, alarm: 0.28, dim: 0.15 }[mode] ?? 0.55;
    canvas.style.opacity = String(op);
    if (setting === 'on' && !reducedMotion && mode !== 'alarm') start(); // under the alarm: one still frame, no loop
    else { stop(); if (setting !== 'off') { last = performance.now(); frame(last, true); } }
  }

  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else apply(); });
  addEventListener('pagehide', stop);
  addEventListener('resize', resize);
  resize();

  return {
    stats,
    setMode(m) {
      mode = m;
      vTarget = m === 'alarm' ? 0 : m === 'idle' ? 9 : 6;
      apply();
    },
    setSetting(s) { setting = s; apply(); },
    setReducedMotion(r) { reducedMotion = r; apply(); },
  };
}
