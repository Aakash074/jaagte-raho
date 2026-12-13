// Tara's golden orb: pure state -> visual model, blink scheduler, reduced motion, and a source check that the
// orb is presentation only (never touches voice, timers or app state).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { faceLook, EYE_TRAVEL, HEAD_TURN_DEG, FACE_LIMIT, lookAt, TAP_LOOK_MS, tracksPointer, visualFor, nextBlinkDelay, blinkOpenness, BLINK_S, motionFor, levelFromRms, SPHERES, EYE_INK, STATES } from '../public/orb.js';

const src = readFileSync(new URL('../public/orb.js', import.meta.url), 'utf8');

test('orb: state and tint drive the look (gold, amber, alarm; smiling when all is well)', () => {
  assert.equal(visualFor('idle', 'ok', 'calm').sphere, 'gold');
  assert.equal(visualFor('idle', 'ok', 'calm').happy, 1, 'steady all-good: smiling closed eyes');
  assert.equal(visualFor('idle', 'ok', 'tara').happy, 0, 'start screen: eyes open');
  assert.equal(visualFor('listening', 'ok').glance, 0, 'listening: gaze centres');
  assert.equal(visualFor('speaking', 'ok').glance, 0, 'speaking: gaze centres');
  const warn = visualFor('listening', 'warn');
  assert.equal(warn.sphere, 'amber'); assert.equal(warn.halo, 'amber');
  assert.ok(warn.eyeH > visualFor('listening', 'ok').eyeH, 'amber: eyes widen');
  const al = visualFor('alarm', 'ok');
  assert.equal(al.sphere, 'alarm'); assert.equal(al.halo, 'red');
  assert.ok(al.eyeH >= warn.eyeH && al.eyeW >= warn.eyeW, 'alarm: widest, alert eyes');
  assert.equal(visualFor('alarm', 'warn'), al, 'alarm wins over amber');
  for (const s of STATES) for (const t of ['ok', 'warn']) assert.ok(Object.isFrozen(visualFor(s, t)), 'precomputed: no per-frame allocation');
  assert.equal(visualFor('nonsense', 'ok', 'tara'), visualFor('idle', 'ok', 'tara'));
});

test('orb: golden, not flat yellow; eyes in deep ink', () => {
  assert.equal(SPHERES.gold.stops.length, 5, 'core is a multi-stop gradient');
  assert.match(EYE_INK, /^#1|^#2/);
  assert.match(src, /createRadialGradient/); assert.match(src, /specular/i); assert.match(src, /rim light/i); assert.match(src, /contact shadow/i); assert.match(src, /shimmer/i);
});

test('orb: blinks every 3-6 s, quick close and open', () => {
  assert.equal(nextBlinkDelay(0), 3);
  assert.ok(nextBlinkDelay(0.9999999) <= 6 && nextBlinkDelay(0.9999999) > 5.9);
  assert.equal(nextBlinkDelay(-1), 3); assert.ok(nextBlinkDelay(2) <= 6);
  for (let i = 0; i < 200; i++) { const d = nextBlinkDelay(Math.random()); assert.ok(d >= 3 && d <= 6); }
  assert.equal(blinkOpenness(-0.1), 1); assert.equal(blinkOpenness(BLINK_S), 1); assert.equal(blinkOpenness(5), 1);
  assert.equal(blinkOpenness(0), 1);
  assert.ok(blinkOpenness(BLINK_S * 0.4) < 0.01, 'fully closed mid-blink');
  assert.ok(blinkOpenness(BLINK_S * 0.2) > 0 && blinkOpenness(BLINK_S * 0.2) < 1);
  assert.ok(BLINK_S <= 0.25);
});

test('orb: reduced motion is a still sphere with blinking off', () => {
  const still = motionFor(true), full = motionFor(false);
  for (const k of ['animate', 'blink', 'shimmer', 'breathe', 'ripples', 'glance']) { assert.equal(still[k], false, k); assert.equal(full[k], true, k); }
  // the frame loop honours it: still mode draws once per change and returns before any timing or blink work
  const frame = src.slice(src.indexOf('function frame('), src.indexOf('function ring('));
  assert.ok(frame.indexOf('if (!m.animate)') < frame.indexOf('nextBlink'), 'still branch runs before the blink scheduler');
  assert.match(frame, /if \(!dirty\) return;/);
});

test('orb: real mic level maps to 0..1', () => {
  assert.equal(levelFromRms(0), 0); assert.equal(levelFromRms(1), 1);
  assert.ok(levelFromRms(0.01) > 0 && levelFromRms(0.01) < 1);
});

test('orb: presentation only (no voice, timers, storage, network or app state)', () => {
  assert.doesNotMatch(src, /^\s*import /m, 'no imports');
  assert.doesNotMatch(src, /speechSynthesis|SpeechRecognition|getUserMedia|setTimeout|setInterval|localStorage|sessionStorage|fetch\(|XMLHttpRequest|\bS\.(trip|voice)|dispatchEvent|\.click\(\)/);
  assert.doesNotMatch(src, /getElementById|querySelector/, 'never reaches into the page');
  assert.match(src, /visibilitychange/, 'pauses when the tab is hidden');
  assert.match(src, /devicePixelRatio/, 'DPR aware');
  // API kept for app.js and tara.js
  for (const k of ['setState', 'setPaused', 'setTheme', 'setTint', 'kick', 'press', 'setReducedMotion']) assert.match(src, new RegExp(`${k}\\(`));
  assert.match(src, /export function createOrb\(canvas, \{ level = \(\) => 0, reducedMotion = false, onEdge = null, palette = 'calm', glyph = null \} = \{\}\)/);
  // no allocation in the per-frame draw: gradients and canvases only in the sprite builders
  const draw = src.slice(src.indexOf('function draw('), src.indexOf('function eye('));
  assert.doesNotMatch(draw, /createRadialGradient|createLinearGradient|createElement|new |\[\]|rgba\(\$\{/);
});

test('orb: eyes look at the pointer (eased, clamped, dead zone), only at idle and never under reduced motion', () => {
  const out = [9, 9];
  assert.equal(lookAt(0, 0, 100, out), out, 'writes into the given array (no allocation)');
  assert.deepEqual(out, [0, 0]);
  lookAt(1, 1, 100, out); assert.deepEqual(out, [0, 0], 'dead zone: no jitter at the centre');
  for (const [dx, dy] of [[5000, 0], [-3000, 4000], [0, -1e6], [30, 40]]) { lookAt(dx, dy, 100, out); assert.ok(Math.hypot(out[0], out[1]) < 1, 'clamped inside the socket'); }
  lookAt(100, 0, 100, out); assert.ok(Math.abs(out[0] - 0.5) < 1e-9 && out[1] === 0);
  lookAt(50, 0, 100, out); const near = out[0]; lookAt(500, 0, 100, out); assert.ok(out[0] > near, 'monotonic toward the pointer');
  lookAt(-200, 0, 100, out); assert.ok(out[0] < 0);
  assert.equal(tracksPointer('idle', false), true);
  for (const s of ['listening', 'speaking', 'thinking', 'alarm']) assert.equal(tracksPointer(s, false), false, s);
  assert.equal(tracksPointer('idle', true), false, 'reduced motion: no tracking');
  assert.ok(TAP_LOOK_MS >= 1200 && TAP_LOOK_MS <= 2000, 'a tap glance drifts back after ~1.5 s');
  const h = src.slice(src.indexOf('function onPointer('), src.indexOf("addEventListener('pointerdown'"));
  assert.match(h, /document\.hidden \|\| paused \|\| reducedMotion/, 'ignored when hidden, paused or still');
  assert.match(src, /passive: true/);
});

test('orb: eyes travel ~2x toward the cursor with a faux head turn, and never leave the sphere', () => {
  const f = new Float64Array(6);
  assert.ok(EYE_TRAVEL[0] >= 0.24 && EYE_TRAVEL[1] >= 0.16, 'about twice the old 0.12 / 0.08 travel');
  assert.ok(HEAD_TURN_DEG >= 6 && HEAD_TURN_DEG <= 10);
  faceLook(0, 0, f); assert.deepEqual([...f], [0, 0, 0, 0, 1, 1], 'centred gaze: no turn');
  faceLook(1, 0, f); assert.ok(f[0] > 0 && f[2] > 0, 'eyes and gloss move toward the cursor'); assert.ok(f[4] < 1 && f[5] === 1, 'far eye foreshortens');
  faceLook(-1, 0, f); assert.ok(f[0] < 0 && f[2] < 0 && f[5] < 1 && f[4] === 1);
  faceLook(0, -1, f); assert.ok(f[1] < 0 && f[3] < 0);
  faceLook(NaN, NaN, f); assert.ok(f.every(Number.isFinite));
  // worst case: the widest eye (alarm) at the far edge stays inside the face area of the sphere
  const sep = 0.27, w = 0.2, h = 0.5;
  for (let a = 0; a < Math.PI * 2; a += Math.PI / 36) for (const mag of [1, 5, 1e6]) {
    faceLook(Math.cos(a) * mag, Math.sin(a) * mag, f);
    for (const side of [-1, 1]) for (const [ox, oy] of [[w / 2, 0], [-w / 2, 0], [w / 2, h / 2 - w / 2], [w / 2, -(h / 2 - w / 2)]]) {
      const x = f[0] + side * sep + ox + Math.sign(ox) * 0, y = -0.04 + f[1] + oy + Math.sign(oy) * (w / 2);
      assert.ok(Math.hypot(x, y) < FACE_LIMIT, `eye edge at ${x.toFixed(2)},${y.toFixed(2)}`);
    }
    assert.ok(Math.hypot(f[2] - 0.42, f[3] - 0.46) < 0.9, 'gloss stays on the sphere');
  }
  const draw = src.slice(src.indexOf('function draw('), src.indexOf('function eye('));
  assert.match(draw, /faceLook\(gx, gy, face\)/, 'drawn through the pure model, into a preallocated array');
});
