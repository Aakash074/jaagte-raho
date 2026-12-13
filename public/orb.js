// Tara: a golden 3D sphere with two calm eyes, driven by the real mic RMS and the TTS state.
// Same API as before: createOrb(canvas, { level, reducedMotion, onEdge, palette, glyph }) -> { setState, setPaused, ... }.
// Presentation only: it reads the level accessor it is given and the states app.js / tara.js set. It never
// touches voice, timers or app state.
// Motion grammar:
//   idle = slow breathing; in the steady "all good" state the eyes smile (closed arcs),
//   listening = the sphere swells and ripples with his real voice level, eyes glance aside as if listening,
//   thinking = eyes look up, the inner shimmer speeds up, speaking = pulse on her speech envelope,
//   amber = orange tint and wider eyes, alarm = red glow pulse and wide alert eyes.
// Cheap by design: every gradient is pre-rendered into a few sprites on resize/theme change; a frame is
// only drawImage calls, a few arcs and two eye paths (no per-frame allocation). ~30 fps, ~15 fps idle,
// no work when hidden. Reduced motion: one still sphere with open eyes, drawn only when something changes.

const TAU = Math.PI * 2;

// small value noise (1D/2D), deterministic, allocation-free
const P = new Uint8Array(512);
{ let s = 1337; for (let i = 0; i < 256; i++) { s = (s * 16807) % 2147483647; P[i] = P[i + 256] = s & 255; } }
const fade = (x) => x * x * (3 - 2 * x);
function noise2(x, y) {
  const xi = Math.floor(x) & 255, yi = Math.floor(y) & 255;
  const xf = x - Math.floor(x), yf = y - Math.floor(y);
  const u = fade(xf), v = fade(yf);
  const a = P[P[xi] + yi] / 255, b = P[P[xi + 1] + yi] / 255, c = P[P[xi] + yi + 1] / 255, d = P[P[xi + 1] + yi + 1] / 255;
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v - 0.5;
}

// ---------------------------------------------------------------- pure model (tested in node)

// sphere body stops, light (top-left) to deep (edge), plus the rim light colour
export const SPHERES = Object.freeze({
  gold: Object.freeze({ stops: ['#FFF3CC', '#FFD766', '#EDAE2A', '#BC7C0E', '#6E4405'], rim: 'rgba(255,222,140,0.75)' }),
  amber: Object.freeze({ stops: ['#FFE2B8', '#FFB24A', '#EE8A12', '#B65A06', '#5E2C03'], rim: 'rgba(255,196,120,0.8)' }),
  alarm: Object.freeze({ stops: ['#FFF0D6', '#FFC260', '#F08A2E', '#C2401E', '#6A1608'], rim: 'rgba(255,160,130,0.85)' }),
});
export const HALOS = Object.freeze({ gold: '#F2B43A', amber: '#F08A1C', red: '#FF5A48' });
export const EYE_INK = '#1F1406'; // deep ink on gold: > 7:1 against the body in both themes

const vis = (o) => Object.freeze(o);
// state x tint -> visual parameters. Precomputed and frozen, so the frame loop never allocates.
// eyeW/eyeH are fractions of the sphere radius; happy = smiling closed eyes; glance = eyes drift aside.
const VIS = {
  idle: vis({ sphere: 'gold', halo: 'gold', eyeW: 0.17, eyeH: 0.36, happy: 0, glance: 0, look: 0, breathe: 1, halo0: 0.18 }),
  idleOk: vis({ sphere: 'gold', halo: 'gold', eyeW: 0.17, eyeH: 0.36, happy: 1, glance: 0, look: 0, breathe: 1, halo0: 0.18 }),
  listening: vis({ sphere: 'gold', halo: 'gold', eyeW: 0.17, eyeH: 0.38, happy: 0, glance: 0, look: 0, breathe: 0, halo0: 0.24 }),
  thinking: vis({ sphere: 'gold', halo: 'gold', eyeW: 0.17, eyeH: 0.34, happy: 0, glance: 0.4, look: -1, breathe: 0, halo0: 0.2 }),
  speaking: vis({ sphere: 'gold', halo: 'gold', eyeW: 0.17, eyeH: 0.36, happy: 0, glance: 0, look: 0, breathe: 0, halo0: 0.26 }),
  warn: vis({ sphere: 'amber', halo: 'amber', eyeW: 0.19, eyeH: 0.44, happy: 0, glance: 0.5, look: 0, breathe: 0, halo0: 0.26 }),
  alarm: vis({ sphere: 'alarm', halo: 'red', eyeW: 0.2, eyeH: 0.5, happy: 0, glance: 0, look: 0, breathe: 0, halo0: 0.34 }),
};
export const STATES = Object.freeze(['idle', 'listening', 'thinking', 'speaking', 'alarm']);

// palette 'tara' is Tara on the start screen; the live orb ('calm') smiles in the steady all-good state
export function visualFor(state, tint = 'ok', palette = 'calm') {
  if (state === 'alarm') return VIS.alarm;
  if (tint === 'warn') return VIS.warn;
  if (state === 'idle') return palette === 'tara' ? VIS.idle : VIS.idleOk;
  return VIS[state] || VIS.idle;
}

// blink scheduler: next blink 3-6 s away (rand in [0,1)); a blink lasts BLINK_S
export const BLINK_S = 0.16;
export function nextBlinkDelay(rand) { return 3 + 3 * Math.min(0.999999, Math.max(0, rand)); }
// eye openness 0..1 at `since` seconds after a blink started (fast close, slightly slower open)
export function blinkOpenness(since) {
  if (!(since >= 0) || since >= BLINK_S) return 1;
  const p = since / BLINK_S;
  return p < 0.4 ? 1 - p / 0.4 : (p - 0.4) / 0.6;
}

// what moves under each motion setting
const MOTION_FULL = Object.freeze({ animate: true, blink: true, shimmer: true, breathe: true, ripples: true, glance: true });
const MOTION_STILL = Object.freeze({ animate: false, blink: false, shimmer: false, breathe: false, ripples: false, glance: false });
export function motionFor(reducedMotion) { return reducedMotion ? MOTION_STILL : MOTION_FULL; }

// pointer look-at: offset (px from the orb centre) -> a gaze in the unit circle, eased toward the edge
// (d / (d + reach)), so far pointers saturate softly and the eyes never leave their sockets.
// Writes into `out` (a 2-slot array) so the caller allocates nothing.
export function lookAt(dx, dy, reach, out) {
  const d = Math.hypot(dx, dy);
  if (!(d > 2) || !(reach > 0)) { out[0] = 0; out[1] = 0; return out; } // dead zone: no jitter at the centre
  const k = d / (d + reach) / d;
  out[0] = dx * k; out[1] = dy * k;
  return out;
}
// gaze (unit circle) -> where the face sits, as fractions of the sphere radius, written into `out` (6 slots):
// [eye pair dx, eye pair dy, gloss dx, gloss dy, left eye width scale, right eye width scale].
// The eyes travel up to EYE_TRAVEL toward the cursor; a faux head turn of HEAD_TURN_DEG slides the gloss the
// same way and foreshortens the far eye, so the sphere reads as rotating. The gaze is clamped to the unit
// circle, which keeps the whole face inside FACE_LIMIT of the radius (never off the sphere).
export const EYE_TRAVEL = Object.freeze([0.24, 0.16]);
export const HEAD_TURN_DEG = 8;
export const FACE_LIMIT = 0.85;
const HEAD = Math.sin(HEAD_TURN_DEG * Math.PI / 180);
export function faceLook(gx, gy, out) {
  const m = Math.hypot(gx, gy), k = m > 1 ? 1 / m : 1;
  const x = (gx * k) || 0, y = (gy * k) || 0;
  out[0] = x * EYE_TRAVEL[0]; out[1] = y * EYE_TRAVEL[1];
  out[2] = x * HEAD * 0.6; out[3] = y * HEAD * 0.45;
  out[4] = 1 - Math.max(0, x) * HEAD * 1.2; // looking right: the left eye turns away and narrows
  out[5] = 1 - Math.max(0, -x) * HEAD * 1.2;
  return out;
}
export const TAP_LOOK_MS = 1500; // on touch the eyes glance at the last tap, then drift back to centre
// tracking applies only when Tara is idle (start screen / between check-ins) and motion is allowed
export function tracksPointer(state, reducedMotion) { return !reducedMotion && state === 'idle'; }

// mic RMS -> 0..1 (-60 dBFS .. -15 dBFS)
export function levelFromRms(rms) { return Math.max(0, Math.min(1, (20 * Math.log10(Math.max(rms, 1e-5)) + 60) / 45)); }

// ---------------------------------------------------------------- the canvas component

export function createOrb(canvas, { level = () => 0, reducedMotion = false, onEdge = null, palette = 'calm', glyph = null } = {}) {
  void glyph; // kept for API compatibility: Tara's eyes now carry the state, so no glyph is drawn
  const ctx = canvas.getContext('2d');
  let size = 160, dpr = 1, spriteR = 0;
  let state = 'idle', paused = false, tint = 'ok', dark = false, dirty = true;
  let tracking = false, t = 0, last = performance.now(), smooth = 0, lv = 0, env = 0, envKick = 0, swell = 0, catchA = 0, raf = 0;
  // smoothed visual params
  let wGoldA = 0, wAlarm = 0, wHaloAmber = 0, wHaloRed = 0;
  let eyeW = 0.15, eyeH = 0.32, happy = 0, glance = 0, look = 0, haloA = 0.18, gx = 0, gy = 0;
  let nextBlink = 2 + Math.random() * 2, blinkAt = -1;
  // pointer look-at target (unit circle), set by pointer events; eased in the frame loop
  const look2 = new Float64Array(2), face = new Float64Array(6);
  let lookX = 0, lookY = 0, tapAt = -1e9, lookFromTouch = false;
  // ripple pool (fixed, reused)
  const RN = 6, rB = new Float64Array(RN), rDur = new Float64Array(RN), rW = new Float64Array(RN);
  let lastRing = 0, prevEnv = 0;
  // sprites, rebuilt on resize / theme only
  const mk = () => document.createElement('canvas');
  const spr = { gold: mk(), amber: mk(), alarm: mk(), hGold: mk(), hAmber: mk(), hRed: mk(), shimmer: mk(), spec: mk(), shadow: mk() };
  const RING = { gold: '#D99A18', amber: '#E07A10', alarm: '#FFFFFF' };

  function sphereSprite(c, def, r) {
    const d = Math.ceil(r * 2) + 2; c.width = d; c.height = d;
    const g = c.getContext('2d'), o = d / 2;
    g.clearRect(0, 0, d, d);
    // core: light source top-left, deep at the far edge
    const core = g.createRadialGradient(o - r * 0.38, o - r * 0.42, r * 0.04, o - r * 0.1, o - r * 0.1, r * 1.12);
    core.addColorStop(0, def.stops[0]); core.addColorStop(0.22, def.stops[1]); core.addColorStop(0.55, def.stops[2]);
    core.addColorStop(0.82, def.stops[3]); core.addColorStop(1, def.stops[4]);
    g.fillStyle = core; g.beginPath(); g.arc(o, o, r, 0, TAU); g.fill();
    // rim light: a warm bounce along the lower-right edge
    g.save(); g.beginPath(); g.arc(o, o, r, 0, TAU); g.clip();
    const rim = g.createRadialGradient(o - r * 0.25, o - r * 0.3, r * 0.9, o - r * 0.08, o - r * 0.1, r * 1.2);
    rim.addColorStop(0, 'rgba(255,255,255,0)'); rim.addColorStop(0.55, def.rim); rim.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rim; g.fillRect(0, 0, d, d);
    // a thin dark terminator so the edge reads on the cream background
    g.lineWidth = Math.max(1, r * 0.025); g.strokeStyle = 'rgba(70,40,0,0.35)'; g.beginPath(); g.arc(o, o, r - g.lineWidth / 2, 0, TAU); g.stroke();
    g.restore();
  }
  function haloSprite(c, color, r) {
    const d = Math.ceil(r * 2); c.width = d; c.height = d;
    const g = c.getContext('2d'), o = d / 2;
    const h = g.createRadialGradient(o, o, r * 0.3, o, o, r);
    h.addColorStop(0, color); h.addColorStop(0.45, color + '66'); h.addColorStop(1, color + '00');
    g.clearRect(0, 0, d, d); g.fillStyle = h; g.fillRect(0, 0, d, d);
  }
  function buildSprites() {
    const R = 0.3 * size * dpr * 1.12; // drawn at <= 1x, so breathing never upscales
    spriteR = R;
    sphereSprite(spr.gold, SPHERES.gold, R); sphereSprite(spr.amber, SPHERES.amber, R); sphereSprite(spr.alarm, SPHERES.alarm, R);
    haloSprite(spr.hGold, HALOS.gold, R * 1.7); haloSprite(spr.hAmber, HALOS.amber, R * 1.7); haloSprite(spr.hRed, HALOS.red, R * 1.7);
    // inner shimmer: a soft warm light that drifts slowly inside the body
    let d = Math.ceil(R * 1.2); spr.shimmer.width = d; spr.shimmer.height = d;
    let g = spr.shimmer.getContext('2d'), o = d / 2;
    let gr = g.createRadialGradient(o, o, 0, o, o, o);
    gr.addColorStop(0, 'rgba(255,250,225,0.9)'); gr.addColorStop(0.5, 'rgba(255,236,170,0.35)'); gr.addColorStop(1, 'rgba(255,230,160,0)');
    g.fillStyle = gr; g.fillRect(0, 0, d, d);
    // specular highlight: a glossy ellipse top-left
    d = Math.ceil(R * 0.8); spr.spec.width = d; spr.spec.height = d;
    g = spr.spec.getContext('2d'); o = d / 2;
    g.save(); g.translate(o, o); g.rotate(-0.6); g.scale(1, 0.62);
    gr = g.createRadialGradient(0, 0, 0, 0, 0, o);
    gr.addColorStop(0, 'rgba(255,255,255,0.92)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(0, 0, o, 0, TAU); g.fill(); g.restore();
    // contact shadow under the sphere
    d = Math.ceil(R * 1.6); spr.shadow.width = d; spr.shadow.height = Math.ceil(d * 0.3);
    g = spr.shadow.getContext('2d');
    g.save(); g.translate(d / 2, d * 0.15); g.scale(1, 0.3 * 0.5);
    gr = g.createRadialGradient(0, 0, 0, 0, 0, d / 2);
    gr.addColorStop(0, dark ? 'rgba(0,0,0,0.55)' : 'rgba(60,36,0,0.34)'); gr.addColorStop(1, 'rgba(60,36,0,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(0, 0, d / 2, 0, TAU); g.fill(); g.restore();
  }

  function resize() {
    size = canvas.clientWidth || 160;
    dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    buildSprites();
    dirty = true;
  }

  function settle(k, v) {
    wGoldA += ((v.sphere === 'amber' ? 1 : 0) - wGoldA) * k;
    wAlarm += ((v.sphere === 'alarm' ? 1 : 0) - wAlarm) * k;
    wHaloAmber += ((v.halo === 'amber' ? 1 : 0) - wHaloAmber) * k;
    wHaloRed += ((v.halo === 'red' ? 1 : 0) - wHaloRed) * k;
    eyeW += (v.eyeW - eyeW) * k; eyeH += (v.eyeH - eyeH) * k; happy += (v.happy - happy) * k;
    glance += (v.glance - glance) * k; look += (v.look - look) * k; haloA += (v.halo0 - haloA) * k;
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (paused || !canvas.offsetParent) return; // hidden canvas: no work
    if ((canvas.clientWidth || 0) !== size) resize();
    const m = motionFor(reducedMotion);
    const v = visualFor(state, tint, palette);
    if (!m.animate) { // still sphere, drawn only when something changed
      if (!dirty) return;
      settle(1, v); gx = 0; gy = v.look ? -0.5 : 0; swell = 0; catchA = 0;
      dirty = false; last = now;
      if (onEdge) onEdge(0);
      draw(now, m, 1);
      return;
    }
    const blinking = blinkAt >= 0 && t - blinkAt < BLINK_S;
    if (now - last < (state === 'idle' && !blinking && !tracking && catchA < 0.05 ? 66 : 31)) return; // ~30 fps, ~15 fps idle
    const dt = Math.min(1 / 10, (now - last) / 1000);
    last = now;
    t += dt;
    const rms = canvas.__fakeLevel != null ? canvas.__fakeLevel(t) : level();
    smooth += (rms - smooth) * (rms > smooth ? 0.35 : 0.08);
    lv = state === 'listening' ? levelFromRms(smooth) : lv * 0.85;
    // speech envelope: a syllable-rate wobble plus the word-boundary kicks
    const se = state === 'speaking' ? Math.min(1, 0.45 + 0.35 * Math.sin(t * TAU * 3.2) * (0.6 + 0.4 * (noise2(t * 1.7, 3.1) + 0.5)) + envKick) : 0;
    env += (se - env) * Math.min(1, dt / 0.06);
    envKick *= 0.88;
    settle(Math.min(1, dt / 0.35), v);
    // swell: his voice while listening, her voice while speaking
    const sw = state === 'speaking' ? 0.05 * env : state === 'listening' ? 0.08 * lv : 0;
    swell += (sw - swell) * Math.min(1, dt / 0.08);
    // glance: a slow gentle drift while listening / speaking, otherwise back to centre
    let tx = glance * (0.75 * noise2(t * 0.35, 7.3) * 2 + (state === 'listening' ? 0.35 : 0));
    let ty = glance * 0.5 * noise2(t * 0.3, 19.1) * 2 + look * 0.6;
    // pointer look-at (idle only): mouse follows, a tap is a glance that drifts back after TAP_LOOK_MS
    if (tracksPointer(state, reducedMotion) && !(lookFromTouch && now - tapAt > TAP_LOOK_MS)) { tx = lookX; ty = lookY; }
    const ease = Math.min(1, dt / 0.3);
    gx += (tx - gx) * ease; gy += (ty - gy) * ease;
    tracking = Math.abs(tx - gx) + Math.abs(ty - gy) > 0.01;
    // blink every 3-6 s (not while smiling)
    if (t >= nextBlink) { blinkAt = t; nextBlink = t + nextBlinkDelay(Math.random()); }
    const open = happy > 0.6 ? 1 : blinkOpenness(t - blinkAt);
    // ripples
    if (state === 'listening' && lv > 0.25 && now - lastRing > 520) ring(now, 1500, 0.5 + lv);
    if (state === 'speaking' && env > 0.62 && prevEnv <= 0.62 && now - lastRing > 380) ring(now, 1700, 0.6);
    if (state === 'alarm' && now - lastRing > 1000) ring(now, 1000, 1.2);
    prevEnv = env;
    catchA *= 0.92;
    if (onEdge) onEdge(state === 'listening' ? 0.10 + 0.25 * lv : 0);
    draw(now, m, open);
  }
  function ring(now, dur, w) {
    let j = 0;
    for (let i = 1; i < RN; i++) if (rB[i] < rB[j]) j = i; // reuse the oldest slot
    rB[j] = now; rDur[j] = dur; rW[j] = w; lastRing = now;
  }

  function draw(now, m, open) {
    const S = size * dpr, cx = S / 2, cy = S * 0.48;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, S, S);
    let R = 0.3 * S;
    const breath = m.breathe && state === 'idle' ? 0.025 * Math.sin(t * TAU / 5) : 0;
    const pulse = m.animate && state === 'alarm' ? Math.pow(0.5 + 0.5 * Math.sin(t * TAU - Math.PI / 2), 2) : 0;
    R *= 1 + breath + swell + 0.06 * pulse + 0.04 * catchA;
    const sc = R / spriteR;

    // contact shadow (shrinks a touch as the sphere swells, like it lifts)
    const sh = spr.shadow, shW = sh.width * sc * (1 - 0.6 * swell), shH = sh.height * sc;
    ctx.globalAlpha = dark ? 0.7 : 1;
    ctx.drawImage(sh, cx - shW / 2, cy + R * 1.06 - shH / 2, shW, shH);

    // halo: gold, crossfading to amber / red; the alarm glow pulses
    const hA = (dark ? 0.7 : 1) * (haloA + (m.breathe && state === 'idle' ? 0.04 * Math.sin(t * TAU / 5) : 0) + 0.3 * pulse + 0.25 * swell);
    const hd = spr.hGold.width * sc * (1 + 0.15 * pulse);
    const hx = cx - hd / 2, hy = cy - hd / 2;
    ctx.globalAlpha = Math.max(0, hA * (1 - Math.max(wHaloAmber, wHaloRed))); ctx.drawImage(spr.hGold, hx, hy, hd, hd);
    if (wHaloAmber > 0.01) { ctx.globalAlpha = hA * wHaloAmber; ctx.drawImage(spr.hAmber, hx, hy, hd, hd); }
    if (wHaloRed > 0.01) { ctx.globalAlpha = Math.min(1, hA * wHaloRed * 1.6); ctx.drawImage(spr.hRed, hx, hy, hd, hd); }

    // ripples
    if (m.ripples) {
      ctx.strokeStyle = wAlarm > 0.5 ? RING.alarm : wGoldA > 0.5 ? RING.amber : RING.gold;
      for (let i = 0; i < RN; i++) {
        if (!rDur[i]) continue;
        const p = (now - rB[i]) / rDur[i];
        if (p < 0 || p >= 1) continue;
        const e = 1 - Math.pow(1 - p, 3);
        ctx.globalAlpha = (wAlarm > 0.5 ? 0.6 : dark ? 0.35 : 0.5) * (1 - p);
        ctx.lineWidth = (2 * rW[i] * (1 - p) + 0.6) * dpr;
        ctx.beginPath(); ctx.arc(cx, cy, R * (1.04 + 0.55 * e), 0, TAU); ctx.stroke();
      }
    }

    // body: gold, crossfading to amber / alarm
    const bd = spr.gold.width * sc, bx = cx - bd / 2, by = cy - bd / 2;
    ctx.globalAlpha = dark ? 0.92 : 1; ctx.drawImage(spr.gold, bx, by, bd, bd);
    if (wGoldA > 0.01) { ctx.globalAlpha = wGoldA * (dark ? 0.92 : 1); ctx.drawImage(spr.amber, bx, by, bd, bd); }
    if (wAlarm > 0.01) { ctx.globalAlpha = wAlarm * (dark ? 0.92 : 1); ctx.drawImage(spr.alarm, bx, by, bd, bd); }

    // inner shimmer: drifts slowly inside the sphere (faster while thinking / speaking)
    if (m.shimmer) {
      const sp = state === 'thinking' || state === 'speaking' ? 0.5 : 0.18;
      const sx = cx + R * 0.38 * Math.sin(t * sp * 1.3), sy = cy + R * 0.3 * Math.cos(t * sp);
      const sd = spr.shimmer.width * sc;
      ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R * 0.97, 0, TAU); ctx.clip();
      ctx.globalCompositeOperation = 'soft-light';
      ctx.globalAlpha = 0.55 + 0.25 * Math.sin(t * 0.7);
      ctx.drawImage(spr.shimmer, sx - sd / 2, sy - sd / 2, sd, sd);
      ctx.restore();
    }

    // eyes: two soft capsules in deep ink, shifted with the glance (and a little parallax for depth)
    faceLook(gx, gy, face);
    const ex = cx + face[0] * R, ey = cy - R * 0.04 + face[1] * R;
    const sep = R * 0.27, w = R * eyeW, hOpen = R * eyeH * (1 - happy), wl = w * face[4], wr = w * face[5];
    const h = Math.max(w * 0.22, hOpen * open);
    ctx.globalAlpha = 1; ctx.fillStyle = EYE_INK;
    if (happy < 0.98) {
      ctx.globalAlpha = 1 - happy;
      eye(ex - sep, ey, wl, h); eye(ex + sep, ey, wr, h);
      // a small catchlight keeps them alive
      if (open > 0.6 && h > w) {
        ctx.globalAlpha = 0.55 * (1 - happy) * (open - 0.6) / 0.4; ctx.fillStyle = '#FFF6DE';
        const cr = w * 0.2, cyy = ey - h / 2 + w * 0.42;
        ctx.beginPath(); ctx.arc(ex - sep - w * 0.12, cyy, cr, 0, TAU); ctx.arc(ex + sep - w * 0.12, cyy, cr, 0, TAU); ctx.fill();
        ctx.fillStyle = EYE_INK;
      }
    }
    if (happy > 0.02) { // smiling closed eyes: gentle upward arcs
      ctx.globalAlpha = happy; ctx.strokeStyle = EYE_INK; ctx.lineCap = 'round'; ctx.lineWidth = w * 0.62;
      const ar = w * 1.05;
      ctx.beginPath(); ctx.arc(ex - sep, ey + ar * 0.45, ar, Math.PI * 1.18, Math.PI * 1.82); ctx.stroke();
      ctx.beginPath(); ctx.arc(ex + sep, ey + ar * 0.45, ar, Math.PI * 1.18, Math.PI * 1.82); ctx.stroke();
    }

    // specular gloss on top
    const pd = spr.spec.width * sc;
    ctx.globalAlpha = dark ? 0.75 : 0.95;
    ctx.drawImage(spr.spec, cx + (face[2] - 0.42) * R - pd / 2, cy + (face[3] - 0.46) * R - pd / 2, pd, pd);
    ctx.globalAlpha = 1;
  }
  function eye(x, y, w, h) {
    const r = w / 2;
    ctx.beginPath();
    if (h <= w) ctx.ellipse(x, y, r, h / 2, 0, 0, TAU);
    else { ctx.arc(x, y - h / 2 + r, r, Math.PI, 0); ctx.arc(x, y + h / 2 - r, r, 0, Math.PI); ctx.closePath(); }
    ctx.fill();
  }

  resize();
  addEventListener('resize', resize);
  // pointer look-at: one rect read per pointer event (never per frame); ignored when hidden, paused or still
  function onPointer(e) {
    if (document.hidden || paused || reducedMotion || !canvas.offsetParent) return;
    const touch = e.pointerType !== 'mouse';
    if (touch && e.type === 'pointermove') return; // touch: only taps steer the eyes
    const r = canvas.getBoundingClientRect();
    lookAt(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height * 0.48), r.width * 0.9, look2);
    lookX = look2[0]; lookY = look2[1] * 0.8;
    lookFromTouch = touch; if (touch) tapAt = performance.now();
  }
  addEventListener('pointermove', onPointer, { passive: true });
  addEventListener('pointerdown', onPointer, { passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancelAnimationFrame(raf); else { cancelAnimationFrame(raf); last = performance.now(); dirty = true; raf = requestAnimationFrame(frame); } });
  raf = requestAnimationFrame(frame);

  const api = {
    setState(s) { if (STATES.includes(s) && s !== state) { state = s; dirty = true; } },
    setPaused(p) { paused = p; dirty = true; },
    setTheme(th) { const d = th === 'dark' || th === 'night'; if (d !== dark) { dark = d; buildSprites(); dirty = true; } },
    setTint(lvl) { tint = lvl === 'warn' ? 'warn' : 'ok'; dirty = true; },
    kick() { envKick = Math.min(0.5, envKick + 0.3); },
    press() { catchA = 0.6; navigator.vibrate?.(8); },
    setReducedMotion(r) { reducedMotion = r; dirty = true; },
    get state() { return state; },
  };
  canvas.__orb = api;
  return api;
}
