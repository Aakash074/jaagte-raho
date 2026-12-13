// Tara finishes her sentence: one speech queue, alarm-only pre-empt with a fade, the SW never
// stores a partial clip, clip byte check, system pause resumes, echo tail after a clip.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSpeechQueue } from '../public/lib/voicequeue.js';
import { createCloudVoice } from '../public/cloud-voice.js';

const PUB = new URL('../public/', import.meta.url).pathname;
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// a fake player: each line plays until end() / stop()
function player() {
  const log = [];
  let cur = null;
  const play = (item) => new Promise((resolve) => { log.push(`start ${item}`); cur = { item, resolve }; });
  const end = () => { const c = cur; cur = null; log.push(`end ${c.item}`); c.resolve({ spoken: true, mode: 'sarvam', item: c.item }); };
  const stop = (why) => { if (!cur) return; const c = cur; cur = null; log.push(`${why} ${c.item}`); c.resolve({ spoken: true, mode: 'sarvam', item: c.item }); };
  return { log, play, end, stop, current: () => cur?.item };
}

test('queue: a line asked for while Tara speaks waits; lines never overlap or cut each other', async () => {
  const p = player();
  const q = createSpeechQueue({ play: p.play, fade: async () => p.stop('fade'), stopNow: () => p.stop('stop') });
  const a = q.say('A');
  const b = q.say('B'); // a check-in timer / language switch / state change mid-line
  const c = q.say('C');
  await tick();
  assert.equal(p.current(), 'A');
  p.end(); await tick();
  assert.equal(p.current(), 'B');
  p.end(); await tick();
  p.end();
  assert.deepEqual((await Promise.all([a, b, c])).map((r) => r.item), ['A', 'B', 'C']);
  assert.deepEqual(p.log, ['start A', 'end A', 'start B', 'end B', 'start C', 'end C']);
  assert.equal(q.stats.waited, 2);
});

test('queue: only the alarm pre-empts: the current line fades, waiting lines are dropped', async () => {
  const p = player();
  const q = createSpeechQueue({ play: p.play, fade: async () => p.stop('fade'), stopNow: () => p.stop('stop') });
  q.say('A');
  const b = q.say('B');
  await tick();
  const alarm = q.say('ALARM', { urgent: true });
  await tick(5);
  assert.equal(p.current(), 'ALARM');
  assert.deepEqual(p.log, ['start A', 'fade A', 'start ALARM']);
  const rb = await b;
  assert.equal(rb.skipped, true, 'a stale line is dropped, not played after the alarm');
  assert.equal(rb.spoken, true, 'the caller moves on (no "no voice" banner)');
  p.end();
  assert.equal((await alarm).item, 'ALARM');
  assert.equal(q.stats.preempted, 1);
  // after the alarm the queue works as before
  const d = q.say('D'); await tick(); p.end();
  assert.equal((await d).item, 'D');
});

test('queue: cancel() (tap "I\'m awake", end trip) stops now and drops waiting lines', async () => {
  const p = player();
  const q = createSpeechQueue({ play: p.play, stopNow: () => p.stop('stop') });
  const a = q.say('A');
  const b = q.say('B');
  await tick();
  q.cancel();
  await a;
  assert.equal((await b).skipped, true);
  assert.deepEqual(p.log, ['start A', 'stop A']);
  const c = q.say('C'); await tick(); p.end();
  assert.equal((await c).item, 'C', 'new lines after a cancel play normally');
});

test('queue: an alarm with nothing playing starts at once (no fade, escalation timing unchanged)', async () => {
  const p = player();
  let faded = 0;
  const q = createSpeechQueue({ play: p.play, fade: async () => { faded++; } });
  const t0 = Date.now();
  q.say('ALARM', { urgent: true });
  await tick();
  assert.equal(p.current(), 'ALARM');
  assert.equal(faded, 0);
  assert.ok(Date.now() - t0 < 30);
});

test('voice.js: every speak goes through the queue; the alarm passes urgent; clip lines arm the echo tail', () => {
  const v = readFileSync(`${PUB}voice.js`, 'utf8');
  assert.match(v, /export function speak\(text, langCode, opts = \{\}\) \{\n\s*return queue\.say\(/);
  assert.match(v, /if \(viaCloud\) \{ markOutput\(0, true\); return viaCloud; \}/, 'listen waits ECHO_TAIL_MS after a clip too');
  assert.match(v, /export const ECHO_TAIL_MS = 250;/);
  // the echo guard covers Tara's clips: speaking (VAD frames muted, outputMuted) for the whole clip
  // playback, then markOutput -> ECHO_TAIL_MS before the recogniser and while frames stay muted
  assert.match(v, /speaking = true;[^\n]*\n\s*const viaCloud = await cloud\.speak\(text, langCode, \{ volume, rate \}\);\n\s*speaking = false;/);
  assert.match(v, /export const outputMuted = \(now = performance\.now\(\)\) => speaking \|\| now < outputUntil \+ ECHO_TAIL_MS;/);
  assert.match(v, /const tail = speechEndAt \+ ECHO_TAIL_MS - performance\.now\(\);/);
  assert.match(v, /fade: \(\) => fadeOut\(150\)/);
  const app = readFileSync(`${PUB}app.js`, 'utf8');
  assert.equal((app.match(/urgent: true/g) || []).length, 3, 'urgent only on the three alarm lines (warning, cab call-out, nag)');
  assert.match(app, /await say\(warn\(\), \{ loud: true, re: warn, urgent: true \}\)/);
});

// ---------------------------------------------------------------- service worker rule
const sw = readFileSync(`${PUB}sw.js`, 'utf8');
const storableClip = new Function(`${sw.match(/function storableClip[\s\S]*?\n\}/)[0]}; return storableClip;`)();
const hdr = (o) => ({ get: (k) => o[k.toLowerCase()] ?? null });
const req = (h = {}) => ({ headers: hdr(h) });
const resp = (status, h = {}, type = 'basic') => ({ status, type, headers: hdr(h) });

test('sw.js: a clip is stored only whole (200, no Range, no Content-Range, full length)', () => {
  assert.equal(storableClip(req(), resp(200, { 'content-length': '1000' }), 1000), true);
  assert.equal(storableClip(req(), resp(200), 1000), true, 'no Content-Length: stored if non-empty');
  assert.equal(storableClip(req(), resp(206, { 'content-range': 'bytes 0-499/1000', 'content-length': '500' }), 500), false, 'never a 206');
  assert.equal(storableClip(req({ range: 'bytes=0-' }), resp(200, { 'content-length': '1000' }), 1000), false, 'never for a Range request');
  assert.equal(storableClip(req(), resp(200, { 'content-length': '1000' }), 640), false, 'a dropped connection (short body) is not stored');
  assert.equal(storableClip(req(), resp(200, { 'content-range': 'bytes 0-999/1000' }), 1000), false);
  assert.equal(storableClip(req(), resp(200, {}, 'opaque'), 1000), false);
  assert.equal(storableClip(req(), resp(200), 0), false);
  assert.match(sw, /if \(req\.headers\.get\('range'\)\) return fetch\(req\);/, 'Range requests bypass the cache');
  assert.match(sw, /req\.cache !== 'reload'/, 'a reload re-fetch replaces the stored copy');
});

// ---------------------------------------------------------------- client: byte check, system pause, fade
class FakeAudio {
  constructor() { this.paused = true; this.ended = false; this.duration = 1; this.src = ''; this.volume = 1; FakeAudio.last = this; }
  play() { this.paused = false; FakeAudio.plays++; return Promise.resolve(); }
  pause() { this.paused = true; }
  end() { this.paused = true; this.ended = true; this.onended?.(); }
}
FakeAudio.plays = 0;
const res = ({ ok = true, status = 200, type = 'application/json', json, blob } = {}) => ({ ok, status, headers: { get: (k) => (k.toLowerCase() === 'content-type' ? type : null) }, json: async () => json, blob: async () => blob });
const mp3 = (n) => res({ type: 'audio/mpeg', blob: new Blob([Buffer.alloc(n)], { type: 'audio/mpeg' }) });
const MAN = { pace: 1.1, clips: { en: {} }, sizes: { 'en/x.mp3': [900, 1000, 1] } };
import { clipKey } from '../public/lib/voiceclip.js';
MAN.clips.en[clipKey('Okay, bhai.')] = 'en/x.mp3';

function cv({ sizes = [900], sarvam = false, doc = null } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    url = String(url); calls.push({ url, opts });
    if (url === '/api/voice-config') return res({ json: { sarvam } });
    if (url === '/voice/manifest.json') return res({ json: MAN });
    if (url === '/voice/en/x.mp3') return mp3(sizes[Math.min(sizes.length - 1, calls.filter((c) => c.url === url).length - 1)]);
    return res({ ok: false, status: 404 });
  };
  return { v: createCloudVoice({ fetchImpl, makeAudio: () => new FakeAudio(), startBudgetMs: 200, doc }), calls };
}

test('client: a clip shorter than the manifest says is re-fetched past the cache, then used', async () => {
  const { v, calls } = cv({ sizes: [640, 900] }); // first copy truncated (a partial cache entry)
  const p = v.speak('Okay, bhai.', 'en-IN');
  await tick(30); FakeAudio.last.end();
  assert.equal((await p).source, 'clip');
  const clipCalls = calls.filter((c) => c.url === '/voice/en/x.mp3');
  assert.equal(clipCalls.length, 2);
  assert.deepEqual(clipCalls[1].opts, { cache: 'reload' });
});

test('client: a clip that stays truncated is never played (browser voice instead)', async () => {
  const { v } = cv({ sizes: [640, 640] });
  assert.equal(await v.speak('Okay, bhai.', 'en-IN'), null);
});

test('client: paused by the system (audio focus / a call) is resumed, not taken as the end of the line', async () => {
  const { v } = cv();
  let done = null;
  v.speak('Okay, bhai.', 'en-IN').then((r) => { done = r; });
  await tick(30);
  const el = FakeAudio.last;
  const plays = FakeAudio.plays;
  el.pause(); el.onpause?.(); // the system pauses it mid-line
  await tick(1300); // past the 1 s guard check
  assert.equal(done, null, 'the line is not over');
  assert.ok(FakeAudio.plays > plays, 'play() was called again');
  el.end();
  await tick();
  assert.equal(done.source, 'clip');
});

test('client: fadeOut ramps the volume down, then stops the line', async () => {
  const { v } = cv();
  let done = null;
  v.speak('Okay, bhai.', 'en-IN').then((r) => { done = r; });
  await tick(30);
  const el = FakeAudio.last;
  const vols = [];
  const f = v.fadeOut(100);
  for (let i = 0; i < 4; i++) { await tick(25); vols.push(el.volume); }
  await f;
  await tick();
  assert.ok(vols[0] < 1 && vols.some((x) => x < 0.6), `volume ramped: ${vols}`);
  assert.ok(done, 'line resolved after the fade');
  assert.equal(el.volume, 1, 'volume restored for the next line');
});
