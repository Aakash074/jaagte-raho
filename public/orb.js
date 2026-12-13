// Tara: a living marigold star driven by the real mic RMS and the TTS state (mix of directions C and D).
// Same API as before: createOrb(canvas, { level, reducedMotion, onEdge }) -> { setState, setPaused, ... }.
// Motion grammar, told by shape and not only colour:
//   idle = slow breathing (5 s), listening = the outline and ripples follow his voice level,
//   thinking = colour lobes orbit, speaking = lobes flow fast and the aura swells on syllables,
//   alarm = a hard 1 Hz pulse. Amber/red tint the palette. Canvas only; pauses when hidden.

const TAU = Math.PI * 2;

// small value noise (2D), deterministic
const P = new Uint8Array(512);
{ let s = 1337; for (let i = 0; i < 256; i++) { s = (s * 16807) % 2147483647; P[i] = P[i + 256] = s & 255; } }
const fade = (x) => x * x * (3 - 2 * x);
function noise2(x, y) {
  const xi = Math.floor(x) & 255, yi = Math.floor(y) & 255;
  const xf = x - Math.floor(x), yf = y - Math.floor(y);
  const h = (i, j) => P[P[xi + i] + yi + j] / 255;
  const u = fade(xf), v = fade(yf);
  return (h(0, 0) * (1 - u) + h(1, 0) * u) * (1 - v) + (h(0, 1) * (1 - u) + h(1, 1) * u) * v - 0.5;
}
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
// palette: [deep, body, warm lobe, orchid lobe, light lobe, halo]
const PAL = {
  calm: ['#B86E00', '#F2A900', '#FFD45C', '#E8890C', '#FFF0B3', '#F2A900'].map(hex), // marigold: Tara's own colour
  warn: ['#6E2304', '#B93C0A', '#E8650F', '#8A2A06', '#F08A4B', '#C2410C'].map(hex), // burnt orange: firmer
  alarm: ['#FFFFFF', '#FFFFFF', '#FFE4E0', '#FFD6D1', '#FFFFFF', '#FFFFFF'].map(hex),
};
const STATE = {
  idle: { amp: 0.035, speed: 0.12, flow: 0.15 },
  listening: { amp: 0.05, speed: 0.35, flow: 0.3 },
  thinking: { amp: 0.04, speed: 0.3, flow: 0.9 },
  speaking: { amp: 0.06, speed: 0.7, flow: 1.4 },
  alarm: { amp: 0.05, speed: 0.5, flow: 0.6 },
};

export function createOrb(canvas, { level = () => 0, reducedMotion = false, onEdge = null } = {}) {
  const ctx = canvas.getContext('2d');
  let size = 160, dpr = 1;
  let state = 'idle', paused = false, tint = 'ok', dark = false;
  const pal = PAL.calm.map((c) => [...c]);
  let amp = 0.03, speed = 0.12, flow = 0.15;
  let t = 0, ph = 0, last = performance.now(), lv = 0, smooth = 0, env = 0.5, envKick = 0, swell = 0;
  let rings = [], lastRing = 0, prevEnv = 0, catchA = 0, raf = 0;

  function resize() {
    size = canvas.clientWidth || 160;
    dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (paused || !canvas.offsetParent) return; // hidden canvas: no work
    if (now - last < (state === 'idle' ? 66 : 31)) return; // ~30 fps, ~15 fps when idle (battery in a cab)
    const dt = Math.min(1 / 10, (now - last) / 1000);
    last = now;
    if ((canvas.clientWidth || 0) !== size) resize();
    t += dt;
    const rms = canvas.__fakeLevel != null ? canvas.__fakeLevel(t) : level();
    smooth += (rms - smooth) * (rms > smooth ? 0.35 : 0.08);
    lv = Math.max(0, Math.min(1, (20 * Math.log10(Math.max(smooth, 1e-5)) + 60) / 45));
    env = Math.min(1, 0.5 + 0.35 * Math.sin(t * TAU * 3.2) * (0.6 + 0.4 * (noise2(t * 1.7, 3.1) + 0.5)) + envKick);
    envKick *= 0.9;
    const k = Math.min(1, dt / 0.35);
    const target = state === 'alarm' ? PAL.alarm : tint === 'warn' ? PAL.warn : PAL.calm;
    for (let i = 0; i < pal.length; i++) for (let j = 0; j < 3; j++) pal[i][j] += (target[i][j] - pal[i][j]) * k;
    const s = STATE[state] || STATE.idle;
    let a = s.amp, sp = s.speed;
    if (state === 'listening') { a = 0.04 + 0.16 * lv; sp = 0.35 + 1.1 * lv; }
    if (state === 'speaking') a = 0.05 + 0.08 * env;
    amp += (a - amp) * k; speed += (sp - speed) * k; flow += (s.flow - flow) * k;
    ph += dt * flow;
    const sw = state === 'speaking' ? 0.04 * env : state === 'listening' ? 0.07 * lv : 0;
    swell += (sw - swell) * Math.min(1, dt / 0.08);
    if (state === 'listening' && lv > 0.25 && now - lastRing > 520) { rings.push({ b: now, dur: 1500, w: 0.5 + lv }); lastRing = now; }
    if (state === 'speaking' && env > 0.6 && prevEnv <= 0.6 && now - lastRing > 380) { rings.push({ b: now, dur: 1700, w: 0.6 }); lastRing = now; }
    if (state === 'alarm' && now - lastRing > 1000) { rings.push({ b: now, dur: 1000, w: 1.2 }); lastRing = now; }
    prevEnv = env;
    rings = rings.filter((r) => now - r.b < r.dur);
    catchA *= 0.92;
    if (onEdge) onEdge(state === 'listening' ? 0.10 + 0.25 * lv : 0);
    draw(now);
  }

  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

  function draw(now) {
    const S = size, cx = S / 2, cy = S / 2;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, S, S);
    let R = 0.28 * S;
    if (reducedMotion) {
      const g = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
      g.addColorStop(0, rgba(pal[0], 1)); g.addColorStop(1, rgba(pal[1], 1));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.fill();
      ctx.strokeStyle = rgba(pal[5], state === 'listening' ? 0.6 : 0.25); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, cy, R * 1.25, 0, TAU); ctx.stroke();
      return;
    }
    const breath = state === 'idle' ? 0.035 * Math.sin(t * TAU / 5) : 0;
    const pulse = state === 'alarm' ? 0.09 * Math.pow(0.5 + 0.5 * Math.sin(t * TAU - Math.PI / 2), 2) : 0;
    R *= 1 + breath + swell + pulse + 0.04 * catchA;

    // halo: soft aura behind the body
    const haloA = (dark ? 0.45 : 0.28) * (state === 'idle' ? 0.75 + 0.25 * Math.sin(t * TAU / 5) : 1);
    const halo = ctx.createRadialGradient(cx, cy, R * 0.5, cx, cy, Math.min(R * 1.7, S / 2));
    halo.addColorStop(0, rgba(pal[5], haloA)); halo.addColorStop(0.55, rgba(pal[5], haloA * 0.3)); halo.addColorStop(1, rgba(pal[5], 0));
    ctx.fillStyle = halo; ctx.fillRect(0, 0, S, S);

    // ripples
    for (const r of rings) {
      const p = (now - r.b) / r.dur, e = 1 - Math.pow(1 - p, 3);
      ctx.strokeStyle = rgba(pal[state === 'alarm' ? 1 : 1], (dark || state === 'alarm' ? 0.55 : 0.4) * (1 - p));
      ctx.lineWidth = 2 * r.w * (1 - p) + 0.5;
      ctx.beginPath(); ctx.arc(cx, cy, R * (1.04 + 0.6 * e), 0, TAU); ctx.stroke();
    }

    // body outline: smooth noise, stays convex
    ctx.save();
    ctx.beginPath();
    const A = Math.min(0.11, amp);
    for (let i = 0; i <= 120; i++) {
      const th = (i / 120) * TAU;
      const n = 0.7 * noise2(Math.cos(th) * 0.9 + 10, Math.sin(th) * 0.9 + t * speed) + 0.3 * noise2(Math.cos(th) * 1.9 + 30, Math.sin(th) * 1.9 + t * speed * 1.4);
      const r = R * (1 + A * 2 * n);
      const x = cx + r * Math.cos(th), y = cy + r * Math.sin(th);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath();
    ctx.clip();
    // base: deep indigo -> violet, rotating slowly
    const ang = ph * 0.35;
    const base = ctx.createLinearGradient(cx + R * Math.cos(ang), cy + R * Math.sin(ang), cx - R * Math.cos(ang), cy - R * Math.sin(ang));
    base.addColorStop(0, rgba(pal[0], 1)); base.addColorStop(1, rgba(pal[1], 1));
    ctx.fillStyle = base; ctx.fillRect(cx - R * 1.3, cy - R * 1.3, R * 2.6, R * 2.6);
    // colour lobes flowing inside
    const lobes = [
      [pal[2], 0.55, 1.0, 0.0, 0.95], // warm amber
      [pal[3], 0.6, -0.8, 2.1, 0.85], // orchid
      [pal[4], 0.5, 0.6, 4.2, 0.8], // light
    ];
    for (const [c, rad, dir, off, a] of lobes) {
      const q = ph * dir + off;
      const lx = cx + R * 0.48 * Math.cos(q) + R * 0.12 * noise2(q, 1.3);
      const ly = cy + R * 0.48 * Math.sin(q * 0.9);
      const g = ctx.createRadialGradient(lx, ly, 0, lx, ly, R * rad * 1.4);
      g.addColorStop(0, rgba(c, a)); g.addColorStop(1, rgba(c, 0));
      ctx.fillStyle = g; ctx.fillRect(cx - R * 1.3, cy - R * 1.3, R * 2.6, R * 2.6);
    }
    // glass highlight + inner rim shade
    const hl = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.38, 0, cx - R * 0.3, cy - R * 0.38, R * 0.75);
    hl.addColorStop(0, 'rgba(255,255,255,0.22)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hl; ctx.fillRect(cx - R * 1.3, cy - R * 1.3, R * 2.6, R * 2.6);
    const rim = ctx.createRadialGradient(cx, cy, R * 0.7, cx, cy, R * 1.12);
    rim.addColorStop(0, 'rgba(90,45,0,0)'); rim.addColorStop(1, state === 'alarm' ? 'rgba(120,0,20,0.04)' : 'rgba(90,45,0,0.16)');
    ctx.fillStyle = rim; ctx.fillRect(cx - R * 1.3, cy - R * 1.3, R * 2.6, R * 2.6);
    ctx.restore();
  }

  resize();
  addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancelAnimationFrame(raf); else { last = performance.now(); raf = requestAnimationFrame(frame); } });
  raf = requestAnimationFrame(frame);

  const api = {
    setState(s) { if (STATE[s]) state = s; },
    setPaused(p) { paused = p; },
    setTheme(th) { dark = th === 'dark' || th === 'night'; },
    setTint(lvl) { tint = lvl === 'warn' ? 'warn' : 'ok'; },
    kick() { envKick = Math.min(0.5, envKick + 0.3); },
    press() { catchA = 0.6; navigator.vibrate?.(8); },
    setReducedMotion(r) { reducedMotion = r; },
    get state() { return state; },
  };
  canvas.__orb = api;
  return api;
}
