// "Tara's ears": the pure mapping (frames -> plot points, markers, stopwatch), where the panel may
// mount, and the meter-off fallback. Display only: nothing here feeds a decision.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EARS, dbToY, timeToX, plotPoints, mutedRuns, replyMarkers, stopwatch, replySummary, earsParam } from '../public/lib/ears.js';
import { fromDb } from '../public/lib/vad.js';

const read = (p) => readFileSync(new URL(`../public/${p}`, import.meta.url), 'utf8');
const frame = (t, vDb, oDb = vDb - 6, muted = false) => ({ t, rms: fromDb(vDb), voiceBand: fromDb(vDb), outBand: fromDb(oDb), muted });

test('dBFS -> y: top is hiDb, bottom is loDb, clamped inside the plot', () => {
  assert.equal(dbToY(EARS.hiDb, 100), 0);
  assert.equal(dbToY(EARS.loDb, 100), 100);
  assert.equal(dbToY(-40, 140), 70);
  assert.equal(dbToY(+10, 100), 0);
  assert.equal(dbToY(-200, 100), 100);
});

test('time -> x: now is the right edge, 10 s ago the left edge', () => {
  assert.equal(timeToX(20_000, 20_000, 400), 400);
  assert.equal(timeToX(10_000, 20_000, 400), 0);
  assert.equal(timeToX(15_000, 20_000, 400), 200);
});

test('frames -> plot points: oldest first, only the last ~10 s, written into the caller buffer', () => {
  const frames = [];
  for (let t = 0; t <= 30_000; t += 30) frames.push(frame(t, -40));
  const buf = new Float32Array(2 * 1200);
  const n = plotPoints(frames, 30_000, 300, 140, 'voice', buf);
  assert.ok(n >= 333 && n <= 336, `~10 s of 30 ms frames, got ${n}`);
  assert.ok(buf[0] <= 0 && buf[0] > -2, 'the line starts at (or just past) the left edge');
  assert.equal(buf[2 * (n - 1)], 300, 'the newest point is the right edge');
  for (let i = 1; i < n; i++) assert.ok(buf[2 * i] >= buf[2 * (i - 1)], 'x never goes backwards');
  assert.equal(Math.round(buf[1]), 70, '-40 dBFS is mid-plot');
  const o = plotPoints(frames, 30_000, 300, 140, 'out', new Float32Array(2 * 1200));
  assert.equal(o, n);
  // a tiny buffer is never overrun
  assert.equal(plotPoints(frames, 30_000, 300, 140, 'voice', new Float32Array(10)), 5);
  // no out-of-band data (an older chain): no out points, voice still plotted
  const noOut = frames.map((f) => ({ ...f, outBand: undefined }));
  assert.equal(plotPoints(noOut, 30_000, 300, 140, 'out', buf), 0);
  assert.equal(plotPoints([], 30_000, 300, 140, 'voice', buf), 0);
});

test('muted runs (Tara speaking) become x0,x1 pairs; a run still open reaches the right edge', () => {
  const frames = [];
  for (let t = 0; t <= 10_000; t += 100) frames.push(frame(t, -50, -56, (t >= 2000 && t < 4000) || t >= 9000));
  const buf = new Float32Array(16);
  const n = mutedRuns(frames, 10_000, 1000, buf);
  assert.equal(n, 2);
  assert.deepEqual([buf[0], buf[1]], [200, 400]);
  assert.deepEqual([buf[2], buf[3]], [900, 1000]);
});

test('markers: the first accepted voice after the question end is the onset; rejected segments are x marks', () => {
  const segs = [
    { start: 1000, end: 1300, reject: null },      // before the question ended: not the reply onset
    { start: 4200, end: 4290, reject: 'transient' },
    { start: 5000, end: 5600, reject: 'tonal' },   // a horn
    { start: 6100, end: 7000, reject: null },      // his reply
    { start: 7500, end: 8000, reject: null },
  ];
  const m = replyMarkers(segs, { questionEnd: 4000, now: 9000 });
  assert.equal(m.onset, 6100);
  assert.deepEqual(m.rejects.map((r) => [r.t, r.word]), [[4200, 'too short'], [5000, 'horn']]);
  assert.equal(replyMarkers(segs, { questionEnd: null, now: 9000 }).onset, null);
  assert.deepEqual(replyMarkers(null, { now: 1 }), { onset: null, rejects: [] });
});

test('stopwatch: runs from the question end, freezes on the onset, shows his usual', () => {
  const base = { latencyMs: 1600 };
  assert.deepEqual(stopwatch(null, 0), { ms: null, running: false, text: '—' });
  const live = stopwatch({ questionEnd: 1000, onset: null }, 2300, base);
  assert.equal(live.running, true);
  assert.equal(live.text, '1.3 s');
  const frozen = stopwatch({ questionEnd: 1000, onset: 3100 }, 9000, base);
  assert.equal(frozen.running, false);
  assert.equal(frozen.text, '2.1 s · usual 1.6 s');
  // the scorer's measured latency wins over the live onset
  assert.equal(stopwatch({ questionEnd: 1000, onset: 3100, latencyMs: 1900 }, 9000, base).text, '1.9 s · usual 1.6 s');
  // calibrating: no baseline yet, no "usual"
  assert.equal(stopwatch({ questionEnd: 0, onset: 1200 }, 5000, null).text, '1.2 s');
  // caps at the re-ask (8 s) and stops running there
  const cap = stopwatch({ questionEnd: 0, onset: null }, 20_000, base);
  assert.equal(cap.ms, 8000); assert.equal(cap.running, false);
  assert.equal(stopwatch({ questionEnd: 0, missed: true }, 9000, base).text, '— · usual 1.6 s');
  assert.equal(stopwatch({ questionEnd: 0, onset: 2000 }, 9000, base, 'रोज़ {v}').text, '2.0 s · रोज़ 1.6 s');
});

test('pace and loudness come from the scorer outputs (answerRows), only with a baseline', () => {
  const entry = { latencyMs: 2100, paceRatio: 0.82, loudnessRatio: 1.1 };
  const s = replySummary(entry, { latencyMs: 1600 });
  assert.equal(s.pace.value, '82%');
  assert.equal(s.loud.value, '110%');
  assert.equal(replySummary(entry, null), null);
  assert.equal(replySummary({ missed: true }, { latencyMs: 1 }), null);
  assert.equal(replySummary({ latencyMs: 1000, paceRatio: null, loudnessRatio: null }, { latencyMs: 1 }).pace, null);
});

test('?ears=1 opens the panel for the demo', () => {
  assert.equal(earsParam('?demo=1&ears=1'), true);
  assert.equal(earsParam('?ears=0'), false);
  assert.equal(earsParam(''), false);
});

test('the panel never mounts on the driver main path: only inside #checkPanel (column / Details sheet)', () => {
  const app = read('app.js');
  const html = read('index.html');
  const fn = app.slice(app.indexOf('function mountEarsPanel'), app.indexOf('function mountDepth'));
  assert.match(fn, /const panel = \$\('checkPanel'\);/);
  assert.match(fn, /\$\('scoreCard'\)\.after\(ears\.el\)/);
  assert.equal((app.match(/mountEars\(/g) || []).length, 1, 'one mount site');
  assert.doesNotMatch(fn, /col-main|orbBtn|caption|heard|whyPhoneSlot/);
  // scoreCard lives in the check-in panel, not in the main column
  const panel = html.slice(html.indexOf('id="checkPanel"'), html.indexOf('id="scrim"'));
  assert.match(panel, /id="scoreCard"/);
  const main = html.slice(html.indexOf('class="col-main"'), html.indexOf('id="checkPanel"'));
  assert.doesNotMatch(main, /ears/);
  assert.doesNotMatch(read('ears.js'), /col-main|getElementById\('(orbBtn|caption|heard)'\)/);
});

test('visualisation only: ears never writes frames or calls the scorer / VAD decisions', () => {
  const src = read('ears.js') + read('lib/ears.js');
  assert.doesNotMatch(src, /\bframes(\(\))?\.(push|shift|splice|length\s*=)|setReplySnr|scoreReply|applyBand|noisePolicy/);
  assert.match(read('voice.js'), /export const frameRing = \(\) => frames;/);
  // new public files are in the PWA shell
  const sw = read('sw.js');
  assert.match(sw, /'\/ears\.js'/); assert.match(sw, /'\/lib\/ears\.js'/);
});

test('copy in five languages; the judge view label stays English', () => {
  const d = JSON.parse(read('lines.json'));
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) {
    const e = d.ui[l].ears;
    for (const k of ['title', 'sub', 'voice', 'out', 'floor', 'tara', 'watch', 'pace', 'loud', 'usual', 'off', 'qend', 'onset', 'reject']) assert.ok(e?.[k], `${l}.ears.${k}`);
    assert.match(e.usual, /\{v\}/);
  }
  assert.equal(d.ui.en.ears.title, "Tara's ears");
  assert.match(read('app.js'), /english: \(\) => S\.data\?\.ui\?\.en\?\.ears/);
});

// ---- meter off (audio-capture fallback): mount and drive the panel on a minimal DOM, no exceptions
function fakeDom() {
  const mk = (tag) => {
    const n = { tag, children: [], dataset: {}, style: {}, hidden: false, textContent: '', isConnected: true, attrs: {},
      setAttribute(k, v) { this.attrs[k] = v; }, append(...c) { this.children.push(...c); }, after() {}, remove() { this.isConnected = false; },
      querySelector: () => mk('x'), querySelectorAll: () => [], getBoundingClientRect: () => ({ width: 320, height: 150 }),
      addEventListener() {}, scrollIntoView() {},
    };
    if (tag === 'x') {
      const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => { o[k] = v; return true; } });
      n.getContext = () => ctx;
    }
    return n;
  };
  globalThis.document = { createElement: mk, getElementById: () => null, head: mk('head'), documentElement: { lang: 'en' }, visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
  globalThis.window = { devicePixelRatio: 2 };
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
}

test('meter off (audio-capture fallback): the panel mounts, takes a question and a result, never throws', async () => {
  fakeDom();
  const { mountEars } = await import('../public/ears.js');
  const host = document.createElement('section');
  const en = JSON.parse(read('lines.json')).ui.en.ears;
  const ears = mountEars(host, {
    frames: () => [], noiseState: () => ({ floorDb: null, voiceDb: null, snrDb: null, noisy: false, live: false, off: 'audio-capture' }),
    liveOnset: () => null, strings: () => en, english: () => en, wide: () => true, reduced: { matches: true },
  });
  assert.ok(ears);
  ears.question(performance.now() - 1500, { latencyMs: 1600 });
  ears.result({ latencyMs: 2100, paceRatio: 0.9, loudnessRatio: 1.2 }, { latencyMs: 1600 });
  ears.cancel();
  ears.question(performance.now(), null);
  ears.result({ missed: true }, null);
  // a noiseState that throws, frames that return null: still no exception
  const e2 = mountEars(host, { frames: () => null, noiseState: () => { throw new Error('x'); }, strings: () => undefined, english: () => undefined, reduced: { matches: true } });
  e2.question(1, null); e2.result({ latencyMs: 900 }, null); e2.destroy();
  assert.equal(mountEars(null, { frames: () => [] }), null);
  ears.destroy();
});
