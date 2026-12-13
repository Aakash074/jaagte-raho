// Live answer gauge under the caption: "How you answered vs your usual".
// While he answers, the response-time bar runs from the end of the question until his voice starts
// (mic loudness, lib/offline.js voiceSegments), against a marker at his baseline; it turns amber/red by
// the same latency rule the scorer uses. After scoring it shows the measured time, pace and loudness.
import { timeRow, answerRows } from './lib/answerbar.js';
import { offlineThreshold, voiceSegments, VOICE_RUN_MS } from './lib/offline.js';

export function createAnswerBar(anchor, { framesBetween, strings }) {
  const box = document.createElement('div');
  box.className = 'answer-bar';
  box.hidden = true;
  box.setAttribute('aria-hidden', 'true'); // the score card and log carry the same numbers for screen readers
  const title = document.createElement('p');
  title.className = 'ab-title';
  const list = document.createElement('div');
  list.className = 'ab-rows';
  box.append(title, list);
  anchor.after(box);
  let live = null, raf = 0, S = strings();

  function row(r) {
    const el = document.createElement('div');
    el.className = 'ab-row';
    el.dataset.tone = r.tone || '';
    const label = document.createElement('span'); label.className = 'ab-label';
    label.textContent = { time: S.liveTime, pace: S.livePace, loud: S.liveLoud }[r.key];
    const track = document.createElement('span'); track.className = 'ab-track';
    const fill = document.createElement('b'); fill.style.transform = `scaleX(${r.frac.toFixed(3)})`;
    track.append(fill);
    if (r.usualFrac != null) { const mk = document.createElement('i'); mk.style.left = `${(r.usualFrac * 100).toFixed(1)}%`; track.append(mk); }
    const val = document.createElement('span'); val.className = 'ab-val';
    val.textContent = r.value;
    const usual = document.createElement('small'); usual.textContent = r.usual ? S.liveUsual.replace('{v}', r.usual) : '';
    val.append(usual);
    el.append(label, track, val);
    return el;
  }
  function draw(rows) { S = strings(); title.textContent = S.liveTitle; list.replaceChildren(...rows.map(row)); box.hidden = false; }

  function tick() {
    if (!live) return;
    const now = performance.now();
    if (live.onset == null && now > live.t0) {
      const ambient = framesBetween(live.t0 - 3000, live.t0);
      const seg = voiceSegments(framesBetween(live.t0, now), offlineThreshold(ambient), { from: live.t0 }).find((s) => s.end - s.start >= VOICE_RUN_MS);
      if (seg) live.onset = seg.start;
    }
    const ms = Math.max(0, Math.min((live.onset ?? now) - live.t0, 8000));
    draw([timeRow(ms, live.base)]);
    raf = live.onset == null && ms < 8000 ? requestAnimationFrame(tick) : 0;
  }

  return {
    // t0: performance.now() at the end of the question; base: his baseline (null while calibrating)
    start(t0, base) { cancelAnimationFrame(raf); live = { t0, base, onset: null }; raf = requestAnimationFrame(tick); },
    stop() { cancelAnimationFrame(raf); raf = 0; live = null; },
    result(entry, base) { this.stop(); if (entry && !entry.missed) draw(answerRows(entry, base)); else box.hidden = true; },
    hide() { this.stop(); box.hidden = true; },
  };
}
