// "Tara's ears": a live canvas of what the mic hears, for judges. Visualisation only.
// It reads the meter frames through voice.js frameRing() (read-only), the cab-noise floor through
// noiseState(), the answer bar's live onset, and the scorer's outputs; it never writes or decides.
// Lives in the check-in panel (#checkPanel): the right column at >= 1100 px, the Details sheet on a
// phone. Never on the driver's main screen. Draws at <= 30 fps, only while visible; reduced motion
// gets one static picture per reply. The per-frame path allocates nothing.
import { EARS, dbToY, timeToX, plotPoints, mutedRuns, replyMarkers, stopwatch, replySummary } from './lib/ears.js';
import { trackFloor, segments, VAD } from './lib/vad.js';

const CSS = `
.ears{--ears-bg:var(--surface,#FFFFFF);--ears-ink:var(--ink,#16140F);--ears-ink-2:var(--ink-2,#3B3830);--ears-ink-3:var(--ink-3,#57524A);
  --ears-line:var(--line-strong,#8A8274);--ears-voice:var(--nh-green,#0A6B3B);--ears-tara:var(--marigold,#F2A900);--ears-firm:var(--firm,#B93C0A);
  --ears-grid:color-mix(in srgb,var(--ears-line) 30%,transparent);
  display:flex;flex-direction:column;gap:var(--s2,8px);flex-shrink:0;background:var(--ears-bg);color:var(--ears-ink);
  border:1px solid var(--line-strong,var(--hairline,#C9C4B8));border-radius:16px;padding:var(--s3,12px) var(--s4,16px);box-shadow:0 1px 2px rgba(0,0,0,.08)}
:root:not([data-theme="day"]) .ears{--ears-bg:var(--surface,var(--surface-1,#141B17));--ears-ink:var(--ink,var(--text-1,#F3EFE4));--ears-ink-2:var(--ink-2,var(--text-2,#CFC9BA));
  --ears-ink-3:var(--ink-3,var(--text-3,#A8A293));--ears-line:var(--line-strong,#66736B);--ears-voice:var(--nh-green-line,#3FBF7F);--ears-tara:var(--marigold,var(--lvl-warn,#F2A900));--ears-firm:var(--firm-line,#FFB27A)}
.ears-head{display:flex;align-items:baseline;justify-content:space-between;gap:var(--s2,8px);flex-wrap:wrap}
.ears-title{margin:0;font-family:var(--font-ui,Barlow,sans-serif);font-size: var(--fs-lg);font-weight:700;letter-spacing:0;text-transform:none;color:var(--ears-ink)}
.ears-unit{font-size: var(--fs-sm);color:var(--ears-ink-3);font-variant-numeric:tabular-nums}
.ears-sub{margin:0;font-size: var(--fs-sm);color:var(--ears-ink-2)}
.ears-plot{position:relative;height:170px}
.ears-plot canvas{display:block;width:100%;height:100%}
.ears-legend{display:flex;flex-wrap:wrap;gap:4px var(--s3,12px);margin:0;padding:0;list-style:none;font-size: var(--fs-sm);color:var(--ears-ink-2)}
.ears-legend li{display:inline-flex;align-items:center;gap:6px}
.ears-legend i{display:inline-block;width:14px;height:3px;border-radius:2px;background:var(--ears-voice)}
.ears-legend .lg-out{background:var(--ears-ink-3);height:2px}
.ears-legend .lg-floor{height:0;border-radius:0;background:none;border-top:2.5px dashed var(--ears-ink)}
.ears-legend .lg-q{width:2px;height:12px;background:var(--ears-ink)}
.ears-legend .lg-on{width:0;height:0;border-radius:0;background:none;border:5px solid transparent;border-top:7px solid var(--ears-voice);border-bottom:0}
.ears-legend .lg-x{width:auto;height:auto;background:none;color:var(--ears-firm);font-style:normal;font-weight:700;line-height:1}
.ears-legend .lg-tara{height:10px;background:color-mix(in srgb,var(--ears-tara) 35%,transparent);border-left:2px solid var(--ears-tara)}
.ears-stats{display:grid;grid-template-columns:1fr 1fr;gap:var(--s2,8px) var(--s3,12px);margin:0}
.ears-watch{grid-column:1 / -1}
.ears-stat{display:flex;flex-direction:column;gap:2px;min-width:0;margin:0}
.ears-k{font-size: var(--fs-sm);color:var(--ears-ink-3)}
.ears-v{font-size: var(--fs-lg);font-weight:700;font-variant-numeric:tabular-nums;color:var(--ears-ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ears-v[data-tone="amber"]{color:var(--firm-ink,var(--ears-firm))}
.ears-v[data-tone="red"]{color:var(--chilli,var(--lvl-alarm-text,#C8102E))}
.ears-watch .ears-v{font-size: var(--fs-xl)}
.ears-watch .ears-v[data-running="true"]{color:var(--ears-ink-2)}
.ears-off{margin:0;font-size: var(--fs-sm);color:var(--ears-ink-2)}
`;

const SPAN = EARS.spanMs;
const EMPTY = Object.freeze([]);
const FONT = '12px Barlow, system-ui, sans-serif';
const DASH_FLOOR = [6, 4], DASH_THR = [2, 3], DASH_NONE = []; // shared: setLineDash never gets a fresh array per frame

export function mountEars(host, { frames, noiseState, speaking = () => false, liveOnset = () => null, strings, english, wide, reduced } = {}) {
  if (!host || typeof frames !== 'function') return null;
  if (!document.getElementById('earsCss')) {
    const st = document.createElement('style'); st.id = 'earsCss'; st.textContent = CSS; document.head.append(st);
  }
  const el = document.createElement('section');
  el.className = 'ears';
  el.id = 'ears';
  el.setAttribute('aria-labelledby', 'earsTitle');
  el.innerHTML = `<div class="ears-head"><h2 id="earsTitle" class="ears-title"></h2><span class="ears-unit" lang="en">dBFS · relative to the mic</span></div>
<p class="ears-sub"></p>
<div class="ears-plot"><canvas aria-hidden="true"></canvas></div>
<ul class="ears-legend" aria-hidden="true"><li><i></i><span data-k="voice"></span></li><li><i class="lg-out"></i><span data-k="out"></span></li><li><i class="lg-floor"></i><span data-k="floor"></span></li><li><i class="lg-tara"></i><span data-k="tara"></span></li><li><i class="lg-q"></i><span data-k="qend"></span></li><li><i class="lg-on"></i><span data-k="onset"></span></li><li><i class="lg-x">×</i><span data-k="reject"></span></li></ul>
<div class="ears-stats"><p class="ears-stat ears-watch"><span class="ears-k" data-k="watch"></span><b class="ears-v" id="earsWatch">—</b></p>
<p class="ears-stat"><span class="ears-k" data-k="pace"></span><b class="ears-v" id="earsPace">—</b></p>
<p class="ears-stat"><span class="ears-k" data-k="loud"></span><b class="ears-v" id="earsLoud">—</b></p></div>
<p class="ears-off" hidden></p>
<p class="sr-only" aria-live="polite"></p>`;
  host.append(el);
  const canvas = el.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const watchEl = el.querySelector('#earsWatch');
  const paceEl = el.querySelector('#earsPace');
  const loudEl = el.querySelector('#earsLoud');
  const offEl = el.querySelector('.ears-off');
  const srEl = el.querySelector('.sr-only');

  // preallocated buffers: the draw loop only writes into these
  const VOICE = new Float32Array(2 * 1200), OUT = new Float32Array(2 * 1200), MUTED = new Float32Array(2 * 32);
  const FL_T = new Float64Array(64), FL_DB = new Float32Array(64); let flN = 0, flI = 0; // floor history ring (4 Hz)
  const Q_T = new Float64Array(4); let qN = 0, qI = 0;                                    // recent question ends
  // Tara speaking as the panel saw it (voice.js isSpeaking: device TTS or a cloud / recorded clip).
  // Muted meter frames are shaded too; this also covers clip playback, which does not mark frames muted.
  const SP0 = new Float64Array(8), SP1 = new Float64Array(8); let spN = 0, spI = 0, spOpen = -1;
  let rejects = [];                                                                       // refreshed ~2.5x / s
  let floorDb = null, floorLabel = '', floorLabelW = 0, off = null;
  let reply = null, base = null, summary = null; // reply: { questionEnd, onset, latencyMs, missed }
  let watchMs = null, watchRunning = false;
  let W = 0, H = 0, dpr = 1, raf = 0, lastDraw = 0, lastSlow = 0, lastWatch = 0, watchText = '';
  let visible = true, inView = true, colors = null;

  const S = () => (wide?.() ? english() : strings()) || english() || {};
  function label() {
    const s = S();
    el.querySelector('.ears-title').textContent = s.title || "Tara's ears";
    el.querySelector('.ears-sub').textContent = s.sub || '';
    el.querySelectorAll('[data-k]').forEach((n) => { n.textContent = s[n.dataset.k] || ''; });
    el.lang = wide?.() ? 'en' : document.documentElement.lang || 'en';
  }
  function readColors() {
    const cs = getComputedStyle(el);
    const v = (k, d) => cs.getPropertyValue(k).trim() || d;
    colors = { bg: v('--ears-bg', '#fff'), ink: v('--ears-ink', '#16140F'), ink3: v('--ears-ink-3', '#57524A'), line: v('--ears-line', '#8A8274'),
      voice: v('--ears-voice', '#0A6B3B'), tara: v('--ears-tara', '#F2A900'), firm: v('--ears-firm', '#B93C0A') };
  }
  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = canvas.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    canvas.width = W * dpr; canvas.height = H * dpr;
    draw(performance.now());
  }

  // ~4 Hz: floor sample (rising / falling line), off state, rejected-transient markers
  function slow(now) {
    let st = null;
    try { st = noiseState?.(); } catch { st = null; }
    off = !st ? 'no-mic' : st.off || null;
    offEl.hidden = !off;
    if (off) offEl.textContent = S().off || 'Mic meter off';
    floorDb = st?.floorDb ?? null;
    if (floorDb != null) {
      FL_T[flI] = now; FL_DB[flI] = floorDb; flI = (flI + 1) % FL_T.length; flN = Math.min(flN + 1, FL_T.length);
      const fl = `cab noise ${String(Math.round(floorDb)).replace('-', '−')} dBFS`;
      if (fl !== floorLabel) { floorLabel = fl; ctx.font = FONT; floorLabelW = ctx.measureText(fl).width; } // 4 Hz, only on change
    } else floorLabel = '';
    const fr = frames() || EMPTY;
    const floor = fr.length ? trackFloor(fr, now) : null;
    const m = replyMarkers(floor ? segments(fr, floor, { from: now - SPAN }) : [], { questionEnd: reply?.questionEnd ?? null, now });
    rejects = m.rejects;
  }

  function updateWatch(now) {
    if (reply && reply.onset == null && reply.latencyMs == null) {
      const o = liveOnset?.();
      if (o != null && o >= reply.questionEnd) reply.onset = o;
    }
    const w = stopwatch(reply, now, base, S().usual || 'usual {v}');
    watchMs = w.ms; watchRunning = w.running;
    if (w.text !== watchText) { watchText = w.text; watchEl.textContent = w.text; watchEl.dataset.running = String(w.running); }
    return w;
  }

  function draw(now) {
    if (!colors) readColors();
    const c = colors;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = c.bg; ctx.fillRect(0, 0, W, H);
    ctx.font = FONT; ctx.textBaseline = 'middle';
    // grid: dBFS levels
    ctx.strokeStyle = c.line; ctx.globalAlpha = 0.35; ctx.lineWidth = 1;
    for (let g = 0; g < EARS.gridDb.length; g++) {
      const y = Math.round(dbToY(EARS.gridDb[g], H)) + 0.5;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    ctx.globalAlpha = 1; ctx.fillStyle = c.ink3; ctx.textAlign = 'left';
    ctx.fillText('−20', 2, dbToY(-20, H) - 7); ctx.fillText('−40', 2, dbToY(-40, H) - 7); ctx.fillText('−60', 2, dbToY(-60, H) - 7);
    const fr = frames() || EMPTY;
    // Tara speaking: muted frames (and the speaking spans the panel saw), shaded marigold
    let sp = false;
    try { sp = Boolean(speaking()); } catch { sp = false; }
    if (sp && spOpen < 0) spOpen = now;
    if (!sp && spOpen >= 0) { SP0[spI] = spOpen; SP1[spI] = now; spI = (spI + 1) % SP0.length; spN = Math.min(spN + 1, SP0.length); spOpen = -1; }
    const nm = mutedRuns(fr, now, W, MUTED);
    for (let i = 0; i < nm; i++) shadeTara(MUTED[2 * i], MUTED[2 * i + 1]);
    for (let k = 0; k < spN; k++) shadeTara(timeToX(SP0[k], now, W), timeToX(SP1[k], now, W));
    if (spOpen >= 0) shadeTara(timeToX(spOpen, now, W), W);
    ctx.globalAlpha = 1;
    // out-of-band level: thin, quiet
    const no = plotPoints(fr, now, W, H, 'out', OUT);
    if (no > 1) {
      ctx.strokeStyle = c.ink3; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(OUT[0], OUT[1]);
      for (let i = 1; i < no; i++) ctx.lineTo(OUT[2 * i], OUT[2 * i + 1]);
      ctx.stroke();
    }
    // voice-band level: ink-3 below the detection line, NH green above it (clip)
    const nv = plotPoints(fr, now, W, H, 'voice', VOICE);
    const thrY = floorDb == null ? -1 : dbToY(floorDb + VAD.onDb, H);
    if (nv > 1) {
      for (let pass = 0; pass < 2; pass++) {
        ctx.save();
        ctx.beginPath();
        if (pass === 0) ctx.rect(0, thrY < 0 ? 0 : thrY, W, H); else ctx.rect(0, 0, W, thrY < 0 ? 0 : thrY);
        ctx.clip();
        ctx.strokeStyle = pass === 0 ? c.ink : c.voice; ctx.lineWidth = pass === 0 ? 1.25 : 2.5; ctx.lineJoin = 'round';
        ctx.globalAlpha = pass === 0 ? 0.4 : 1;
        ctx.beginPath(); ctx.moveTo(VOICE[0], VOICE[1]);
        for (let i = 1; i < nv; i++) ctx.lineTo(VOICE[2 * i], VOICE[2 * i + 1]);
        ctx.stroke();
        ctx.restore();
      }
    }
    // adaptive cab-noise floor: history as a step line, the current value carried to the edge
    if (flN > 0) {
      let started = false, lastY = 0;
      for (let pass = 0; pass < 2; pass++) { // a paper halo, then the ink line, so it reads over a busy trace
        ctx.strokeStyle = pass ? c.ink : c.bg; ctx.lineWidth = pass ? 2.5 : 6; ctx.setLineDash(pass ? DASH_FLOOR : DASH_NONE); ctx.beginPath();
        started = false;
        for (let k = 0; k < flN; k++) {
          const j = (flI - flN + k + FL_T.length) % FL_T.length;
          if (FL_T[j] < now - SPAN - 500) continue;
          const x = Math.max(0, timeToX(FL_T[j], now, W)), y = dbToY(FL_DB[j], H);
          if (!started) { ctx.moveTo(x, y); started = true; } else { ctx.lineTo(x, lastY); ctx.lineTo(x, y); }
          lastY = y;
        }
        if (started) ctx.lineTo(W, lastY);
        ctx.stroke();
      }
      ctx.setLineDash(DASH_NONE);
      if (thrY >= 0) { ctx.globalAlpha = 0.5; ctx.lineWidth = 1; ctx.strokeStyle = c.voice; ctx.setLineDash(DASH_THR); ctx.beginPath(); ctx.moveTo(0, thrY); ctx.lineTo(W, thrY); ctx.stroke(); ctx.setLineDash(DASH_NONE); ctx.globalAlpha = 1; }
      if (floorLabel && started) {
        const ly = Math.min(H - 8, lastY + 12), lw = floorLabelW;
        ctx.fillStyle = c.bg; ctx.fillRect(W - lw - 8, ly - 8, lw + 6, 16);
        ctx.fillStyle = c.ink; ctx.textAlign = 'right'; ctx.fillText(floorLabel, W - 4, ly); ctx.textAlign = 'left';
      }
    }
    // question ends: a solid ink line
    for (let k = 0; k < qN; k++) {
      const x = timeToX(Q_T[k], now, W);
      if (x < 0 || x > W) continue;
      ctx.strokeStyle = c.ink; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); ctx.stroke();
      ctx.fillStyle = c.ink; ctx.fillText('?', x + 4, H - 10);
    }
    // rejected transients (a horn, a bump): a small x at the top
    ctx.strokeStyle = c.firm; ctx.lineWidth = 2;
    for (let k = 0; k < rejects.length; k++) {
      const x = timeToX(rejects[k].t, now, W);
      if (x < 0) continue;
      ctx.beginPath(); ctx.moveTo(x - 4, 18); ctx.lineTo(x + 4, 26); ctx.moveTo(x + 4, 18); ctx.lineTo(x - 4, 26); ctx.stroke();
      if (wide?.()) { ctx.fillStyle = c.firm; const right = x > W - 70; ctx.textAlign = right ? 'right' : 'left'; ctx.fillText(rejects[k].word, right ? x - 7 : x + 7, 22); ctx.textAlign = 'left'; }
    }
    // reply: latency bracket from the question end to the voice onset, and the onset tick
    if (reply && reply.questionEnd != null) {
      const x0 = timeToX(reply.questionEnd, now, W);
      const on = reply.latencyMs != null ? reply.questionEnd + reply.latencyMs : reply.onset;
      const x1 = on != null ? timeToX(on, now, W) : watchRunning ? W : timeToX(reply.questionEnd + (watchMs || 0), now, W);
      if (x1 > 0 && x0 < W) {
        const y = H - 22;
        ctx.strokeStyle = c.ink; ctx.lineWidth = 2; ctx.beginPath();
        ctx.moveTo(Math.max(0, x0), y); ctx.lineTo(Math.min(W, x1), y); ctx.stroke();
      }
      if (on != null) {
        const x = timeToX(on, now, W);
        if (x >= 0 && x <= W) {
          ctx.strokeStyle = c.voice; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x, H - 34); ctx.lineTo(x, H - 10); ctx.stroke();
          ctx.fillStyle = c.voice; ctx.beginPath(); ctx.moveTo(x - 5, H - 34); ctx.lineTo(x + 5, H - 34); ctx.lineTo(x, H - 28); ctx.fill();
        }
      }
    }
    if (off && !fr.length) { ctx.fillStyle = c.ink3; ctx.textAlign = 'center'; ctx.fillText('meter off', W / 2, H / 2); ctx.textAlign = 'left'; }
  }

  function shadeTara(a, b) {
    const x0 = a < 0 ? 0 : a, x1 = b > W ? W : b;
    if (x1 <= x0) return;
    const c = colors;
    ctx.globalAlpha = 0.22; ctx.fillStyle = c.tara; ctx.fillRect(x0, 0, x1 - x0, H);
    ctx.globalAlpha = 1; ctx.fillRect(x0, 0, x1 - x0, 3);
    if (x1 - x0 > 44) { ctx.fillStyle = c.ink; ctx.fillText('Tara', x0 + 4, 12); }
  }
  const running = () => !reduced?.matches && visible && inView && el.isConnected;
  function loop(now) {
    raf = 0;
    if (!running()) return;
    raf = requestAnimationFrame(loop);
    if (now - lastDraw < EARS.frameMs - 1) return; // <= 30 fps
    lastDraw = now;
    try {
      if (now - lastSlow > 250) { lastSlow = now; slow(now); }
      if (now - lastWatch > 100) { lastWatch = now; updateWatch(now); }
      draw(now);
    } catch { /* a drawing glitch must never reach the check-in */ }
  }
  function wake() { if (!raf && running()) raf = requestAnimationFrame(loop); }
  function still() { try { const now = performance.now(); slow(now); updateWatch(now); draw(now); } catch { /* display only */ } } // reduced motion: one static picture

  const onVis = () => { visible = document.visibilityState !== 'hidden'; wake(); };
  document.addEventListener('visibilitychange', onVis);
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((es) => { inView = es[es.length - 1].isIntersecting; wake(); }) : null;
  io?.observe(canvas);
  const ro = 'ResizeObserver' in window ? new ResizeObserver(() => resize()) : null;
  ro?.observe(canvas);
  const mo = new MutationObserver(() => { colors = null; label(); if (reduced?.matches) still(); });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'lang'] });
  reduced?.addEventListener?.('change', () => { if (reduced.matches) still(); else wake(); });
  wide?.mq?.addEventListener?.('change', label);

  label(); resize(); still(); wake();

  function setStat(node, r) { node.textContent = r ? r.value : '—'; node.dataset.tone = r?.tone || ''; }

  return {
    el,
    // t0: performance.now() at the end of Tara's question; b: his baseline (null while calibrating)
    question(t0, b) {
      reply = { questionEnd: t0, onset: null, latencyMs: null, missed: false }; base = b || null;
      summary = null; setStat(paceEl, null); setStat(loudEl, null);
      Q_T[qI] = t0; qI = (qI + 1) % Q_T.length; qN = Math.min(qN + 1, Q_T.length);
      if (reduced?.matches) still(); else wake();
    },
    // a scored reply (trip-log entry): freeze the stopwatch on its measured latency, show pace / loudness
    result(entry, b) {
      base = b || base;
      if (!reply) reply = { questionEnd: performance.now() - (entry?.latencyMs || 0), onset: null, latencyMs: null, missed: false };
      if (entry?.missed) reply.missed = true;
      else if (entry?.latencyMs != null) reply.latencyMs = entry.latencyMs;
      summary = replySummary(entry, base);
      setStat(paceEl, summary?.pace); setStat(loudEl, summary?.loud);
      const w = updateWatch(performance.now());
      srEl.textContent = `${S().watch || 'Reply time'}: ${w.text}${summary?.pace ? ` · ${S().pace || 'Pace'} ${summary.pace.value}` : ''}${summary?.loud ? ` · ${S().loud || 'Loudness'} ${summary.loud.value}` : ''}`;
      if (reduced?.matches) still(); else wake();
    },
    cancel() { if (reply && reply.latencyMs == null && reply.onset == null) reply.missed = true; updateWatch(performance.now()); },
    relabel: label,
    running,
    destroy() { cancelAnimationFrame(raf); raf = 0; io?.disconnect(); ro?.disconnect(); mo.disconnect(); document.removeEventListener('visibilitychange', onVis); el.remove(); },
  };
}
