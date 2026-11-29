// Voice orb: a noise-deformed blob plus rings, driven by the real mic RMS and the TTS state.
// State grammar told by motion, not only colour:
//   idle = slow breathing, listening = directional arc toward the mic (bottom) that follows his
//   voice, thinking = three orbiting arcs, speaking = rings emitted on syllable peaks,
//   alarm = steady 1 Hz rings. A text label always sits under the orb.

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

const NIGHT = { ok: [143, 176, 200], warn: [240, 165, 60], alarm: [232, 86, 74], warmIdle: [160, 165, 170] };
const DAY = { ok: [44, 86, 119], warn: [154, 91, 0], alarm: [179, 22, 12], warmIdle: [96, 100, 106] };
let COLORS = NIGHT;
const STATE = {
  idle: { c: 'tint', alpha: 0.8, amp: 0.025, speed: 0.15 },
  listening: { c: 'ok', alpha: 1, amp: 0.03, speed: 0.4 },
  thinking: { c: 'mix', alpha: 0.95, amp: 0.04, speed: 0.3 },
  speaking: { c: 'warn', alpha: 1, amp: 0.04, speed: 0.8 },
  alarm: { c: 'alarm', alpha: 1, amp: 0.08, speed: 0.5 },
};

export function createOrb(canvas, { level = () => 0, reducedMotion = false, onEdge = null } = {}) {
  const ctx = canvas.getContext('2d');
  let size = 160, dpr = 1;
  let state = 'idle';
  let paused = false;
  let tint = 'ok';
  const col = [...COLORS.ok];
  let alpha = 0.5, amp = 0.02, speed = 0.15;
  let t = 0, last = performance.now(), lv = 0, smooth = 0, env = 0.5, envKick = 0;
  let rings = [], lastRing = 0, prevEnv = 0, catchA = 0, raf = 0;

  function resize() {
    size = canvas.clientWidth || 160;
    dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
  }

  function target() {
    const s = STATE[state] || STATE.idle;
    let c = s.c === 'tint' ? (tint === 'warn' ? COLORS.warn : COLORS.warmIdle) : COLORS[s.c];
    if (s.c === 'mix') { const k = 0.5 + 0.5 * Math.sin(t * 1.2); c = COLORS.ok.map((x, i) => x + (COLORS.warn[i] - x) * k * 0.6); }
    let a = s.amp, sp = s.speed;
    if (state === 'listening') { a = 0.03 + 0.18 * lv; sp = 0.4 + 1.2 * lv; }
    if (state === 'speaking') a = 0.04 + 0.14 * env;
    return { c, alpha: s.alpha, amp: a, speed: sp };
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(1 / 20, (now - last) / 1000);
    if (paused) return;
    if (now - last < (state === 'idle' ? 66 : 31)) return; // ~30 fps, ~15 fps when idle
    last = now;
    t += dt;
    // mic level: asymmetric smoothing, -60..-15 dB -> 0..1
    const rms = level();
    smooth += (rms - smooth) * (rms > smooth ? 0.35 : 0.08);
    lv = Math.max(0, Math.min(1, (20 * Math.log10(Math.max(smooth, 1e-5)) + 60) / 45));
    // synthetic TTS envelope
    env = Math.min(1, 0.5 + 0.35 * Math.sin(t * TAU * 3.2) * (0.6 + 0.4 * (noise2(t * 1.7, 3.1) + 0.5)) + envKick);
    envKick *= 0.9;
    // cross-fade toward the state (240 ms)
    const k = Math.min(1, dt / 0.24);
    const tg = target();
    for (let i = 0; i < 3; i++) col[i] += (tg.c[i] - col[i]) * k;
    alpha += (tg.alpha - alpha) * k; amp += (tg.amp - amp) * k; speed += (tg.speed - speed) * k;
    // rings
    if (state === 'speaking' && env > 0.6 && prevEnv <= 0.6 && now - lastRing > 280) { rings.push({ b: now, from: 1.1, to: 1.8, dur: 1400 }); lastRing = now; }
    if (state === 'alarm' && now - lastRing > 1000) { rings.push({ b: now, from: 1.1, to: 1.9, dur: 1000 }); lastRing = now; }
    prevEnv = env;
    rings = rings.filter((r) => now - r.b < r.dur);
    catchA *= 0.92;
    if (onEdge) onEdge(state === 'listening' ? 0.10 + 0.25 * lv : 0);
    draw(now);
  }

  function draw(now) {
    const S = size;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, S, S);
    const cx = S / 2, cy = S / 2;
    const scale = state === 'alarm' ? 1.3 : 1;
    let R = 0.24 * S * (state === 'thinking' ? 0.9 : 1) * (state === 'alarm' ? 1.15 : 1);
    if (state === 'idle' && !reducedMotion) R *= 1 + 0.015 * Math.sin(t * TAU / 5);
    const rgb = col.map((x) => Math.round(x)).join(',');
    if (reducedMotion) {
      // no breathing, no deformation: a static disc and a static ring; the label carries the state
      ctx.fillStyle = `rgba(${rgb},${0.85 * alpha})`;
      ctx.beginPath(); ctx.arc(cx, cy, 0.24 * S, 0, TAU); ctx.fill();
      ctx.strokeStyle = `rgba(${rgb},${state === 'listening' ? 0.9 : 0.4})`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, cy, 0.34 * S, 0, TAU); ctx.stroke();
      return;
    }
    // halo
    const halo = ctx.createRadialGradient(cx, cy, R * 0.6, cx, cy, Math.min(R * 2.2 * scale, S / 2)); // stays inside the canvas
    // idle: a slow breathing glow (4 s) so the orb reads as present, still low-key
    const haloA = state === 'idle' ? 0.12 + 0.16 * (0.5 + 0.5 * Math.sin(t * TAU / 4)) : 0.18;
    halo.addColorStop(0, `rgba(${rgb},${haloA * alpha})`); halo.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = halo; ctx.fillRect(0, 0, S, S);
    // blob
    ctx.beginPath();
    for (let i = 0; i <= 96; i++) {
      const th = (i / 96) * TAU;
      // smooth 2-octave noise, deformation capped at 0.06 so the outline stays round and convex
      const n = 0.75 * noise2(Math.cos(th) * 0.9 + 10, Math.sin(th) * 0.9 + t * speed) + 0.25 * noise2(Math.cos(th) * 1.8 + 30, Math.sin(th) * 1.8 + t * speed * 1.3);
      const r = R * (1 + Math.min(0.06, amp * 1.5) * 2 * n);
      const x = cx + r * Math.cos(th), y = cy + r * Math.sin(th);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.25);
    if (state === 'idle') {
      // at rest: a dim sodium pilot lamp with a thin inner ring (amber is kept for speaking)
      const lamp = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.1);
      lamp.addColorStop(0, COLORS === DAY ? 'rgba(154,91,0,0.30)' : 'rgba(255,170,70,0.30)');
      lamp.addColorStop(0.6, COLORS === DAY ? 'rgba(154,91,0,0.14)' : 'rgba(255,170,70,0.12)');
      lamp.addColorStop(1, 'rgba(255,170,70,0)');
      ctx.fillStyle = lamp; ctx.fill();
      ctx.beginPath(); ctx.arc(cx, cy, R * 0.82, 0, TAU);
      ctx.strokeStyle = COLORS === DAY ? 'rgba(90,86,77,0.75)' : 'rgba(147,143,133,0.7)'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, R * 0.16, 0, TAU);
      ctx.fillStyle = COLORS === DAY ? 'rgba(154,91,0,0.8)' : 'rgba(255,190,110,0.75)'; ctx.fill();
    } else if (COLORS === DAY) {
      // day: a lighter core and a darker rim, so it reads as a lit glass ball, not a smudge
      const lite = rgb.split(',').map((v) => Math.round(+v + (255 - v) * 0.55)).join(',');
      core.addColorStop(0, `rgba(${lite},${0.95 * alpha})`);
      core.addColorStop(0.75, `rgba(${rgb},${0.8 * alpha})`);
      core.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = core; ctx.fill();
      const dark = rgb.split(',').map((v) => Math.round(+v * 0.6)).join(',');
      ctx.strokeStyle = `rgba(${dark},${0.85 * alpha})`; ctx.lineWidth = 2; ctx.stroke();
    } else {
      core.addColorStop(0, `rgba(${rgb},${0.9 * alpha})`);
      core.addColorStop(0.7, `rgba(${rgb},${0.55 * alpha})`);
      core.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = core; ctx.fill();
    }
    const hl = ctx.createRadialGradient(cx - 0.25 * R, cy - 0.3 * R, 0, cx - 0.25 * R, cy - 0.3 * R, R * 0.7);
    hl.addColorStop(0, 'rgba(220,213,200,0.10)'); hl.addColorStop(1, 'rgba(220,213,200,0)');
    ctx.fillStyle = hl; ctx.fill();
    // bezel: 48 ticks and a sodium dot at the top, matching the cluster
    const rb = S * 0.47;
    ctx.strokeStyle = 'rgba(169,163,150,0.35)'; ctx.lineWidth = 1;
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * TAU, l = i % 4 === 0 ? 5 : 3;
      ctx.beginPath(); ctx.moveTo(cx + (rb - l) * Math.cos(a), cy + (rb - l) * Math.sin(a)); ctx.lineTo(cx + rb * Math.cos(a), cy + rb * Math.sin(a)); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(240,165,60,0.9)';
    ctx.beginPath(); ctx.arc(cx, cy - rb + 7, 2.2, 0, TAU); ctx.fill();
    // state rings
    const ring = R * 1.35;
    ctx.lineCap = 'round';
    if (state === 'listening' || catchA > 0.02) {
      ctx.strokeStyle = `rgba(${rgb},${Math.max(catchA, 0.45 + 0.5 * lv)})`; ctx.lineWidth = 4.5;
      const mid = Math.PI / 2; // toward the mic button below; widens with his voice
      const span = 0.45 + 0.35 * lv;
      ctx.beginPath(); ctx.arc(cx, cy, ring, mid - span, mid + span); ctx.stroke();
      ctx.strokeStyle = `rgba(${rgb},0.12)`; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(cx, cy, ring, 0, TAU); ctx.stroke();
    }
    if (state === 'thinking') {
      ctx.strokeStyle = `rgba(${rgb},0.5)`; ctx.lineWidth = 3;
      for (let i = 0; i < 3; i++) {
        const a0 = t * Math.PI + (i * TAU) / 3;
        ctx.beginPath(); ctx.arc(cx, cy, ring, a0, a0 + 0.42); ctx.stroke();
      }
    }
    for (const r of rings) {
      const p = (now - r.b) / r.dur;
      ctx.strokeStyle = `rgba(${rgb},${0.35 * (1 - p)})`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, cy, R * (r.from + (r.to - r.from) * p), 0, TAU); ctx.stroke();
    }
  }

  resize();
  addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancelAnimationFrame(raf); else { last = performance.now(); raf = requestAnimationFrame(frame); } });
  raf = requestAnimationFrame(frame);

  return {
    setState(s) { if (STATE[s]) state = s; },
    setPaused(p) { paused = p; },
    setTheme(t) { COLORS = t === 'day' ? DAY : NIGHT; },
    setTint(level) { tint = level === 'warn' ? 'warn' : 'ok'; },
    kick() { envKick = Math.min(0.5, envKick + 0.3); },
    press() { catchA = 0.6; navigator.vibrate?.(8); },
    setReducedMotion(r) { reducedMotion = r; },
    get state() { return state; },
  };
}
