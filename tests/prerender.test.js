// Tara's pre-rendered clips: hash parity (script <-> browser), manifest lookup, fallbacks, no pauses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fnv1a, clipKey, normText, planClips, sentences } from '../public/lib/voiceclip.js';
import { collect, loadData, LANGS, demoFills, VOICE, TARA, SAMPLE_TEXT } from '../scripts/prerender.mjs';
import { createCloudVoice, VOICES, DEFAULT_VOICE } from '../public/cloud-voice.js';
import { TARA_SPEAKER, TARA_VOICES, ttsSpeaker, createSarvam } from '../lib/sarvam.js';
import { fill } from '../public/lib/intent.js';

const PUB = new URL('../public/', import.meta.url).pathname;
const M = JSON.parse(readFileSync(join(PUB, 'voice/manifest.json'), 'utf8'));
const { lines: D, stops: S } = loadData();
const has = (lang) => (k) => M.clips[lang]?.[k];
// A language added to lines.json before its clips are rendered (Kannada, until node --env-file=.env.local
// scripts/prerender.mjs runs) is spoken live by /api/tts; the clip checks cover the rendered languages.
const RENDERED = LANGS.filter((l) => M.clips?.[l]);
test('only a newly added language may be waiting for its pre-render', () => {
  assert.ok(LANGS.filter((l) => !RENDERED.includes(l)).every((l) => l === 'kn'), LANGS.filter((l) => !RENDERED.includes(l)).join());
  assert.ok(RENDERED.length >= 4);
});
// questions: a flat list or typed banks ({ route: [...], chai: [...] }); the first plain one
const firstQ = (lang) => [D.questions[lang]].flat(Infinity).flatMap((q) => (typeof q === 'string' ? [q] : Object.values(q).flat(Infinity))).find((q) => !/\{\w+\}/.test(q));

// an independent FNV-1a (Buffer UTF-8), to pin the shared one
const ref = (s) => { let h = 0x811c9dc5; for (const b of Buffer.from(s, 'utf8')) h = Math.imul(h ^ b, 0x01000193) >>> 0; return h.toString(16).padStart(8, '0'); };

test('hash: FNV-1a 32 over UTF-8, known vectors, same in script and browser module', () => {
  assert.equal(fnv1a(''), '811c9dc5');
  assert.equal(fnv1a('a'), 'e40c292c');
  assert.equal(fnv1a('foobar'), 'bf9cf968');
  for (const lang of LANGS) for (const t of collect(D, S, lang).slice(0, 40)) assert.equal(clipKey(t), ref(t), t);
  assert.equal(clipKey('  Okay.\n bhai  '), clipKey('Okay. bhai'), 'whitespace is normalised before hashing');
  // the script imports the browser's module: one implementation, so they cannot drift
  const script = readFileSync(new URL('../scripts/prerender.mjs', import.meta.url), 'utf8');
  assert.match(script, /from '\.\.\/public\/lib\/voiceclip\.js'/);
  const client = readFileSync(join(PUB, 'cloud-voice.js'), 'utf8');
  assert.match(client, /from '\.\/lib\/voiceclip\.js'/);
});

test('manifest: one Tara voice for every language, every listed clip exists, no orphan files', () => {
  assert.equal(TARA.speaker, TARA_SPEAKER, 'pre-rendered and live /api/tts use the same speaker');
  assert.equal(ttsSpeaker({}), TARA_SPEAKER);
  assert.equal(M.speaker, TARA_SPEAKER);
  for (const lang of LANGS) assert.equal(VOICE[lang], TARA, lang);
  for (const lang of RENDERED) {
    const files = Object.values(M.clips[lang]);
    assert.ok(files.length > 100, `${lang}: ${files.length} clips`);
    for (const [k, f] of Object.entries(M.clips[lang])) {
      assert.equal(f, `${lang}/${k}.mp3`);
      assert.ok(existsSync(join(PUB, 'voice', f)), f);
    }
    const listed = new Set(files);
    for (const f of readdirSync(join(PUB, 'voice', lang))) assert.ok(listed.has(`${lang}/${f}`), `orphan ${lang}/${f}`);
    // lines.json may move ahead of the clips (re-render: node --env-file=.env.local scripts/prerender.mjs);
    // the app then says the new lines live, so this only checks the clips are for this app at all
    const want = collect(D, S, lang).map(clipKey);
    const hit = want.filter((k) => M.clips[lang][k]).length;
    assert.ok(hit / want.length > 0.5, `${lang}: only ${hit}/${want.length} lines have a clip`);
  }
});

test('lookup: the demo driver\'s lines resolve to clips (check-in, dhaba line, alarm, red warning)', () => {
  for (const lang of RENDERED) {
    const L = D.lines[lang];
    const f = demoFills(D, S, lang);
    const hon = D.langs[lang].honorific;
    const q = firstQ(lang);
    const stop = f.stops[0];
    const dhaba = fill(L.amberDhaba, { stop: stop.stop, km: stop.km });
    const alarm = `${f.name} ${hon}! ${D.ui[lang].sayOk}`;
    const warn = fill(L.redWarning, { name: f.name }) + ' ' + fill(L.redDhaba, { stop: stop.stop, km: stop.km });
    const reask = `${f.name} ${hon}! ${L.reask[0]}`;
    for (const t of [q, dhaba, alarm, warn, reask, L.ack[0]]) {
      if (!M.clips[lang][clipKey(sentences(t)[0])] && !M.clips[lang][clipKey(t)]) continue; // line changed since the last render
      const plan = planClips(t, has(lang));
      assert.ok(plan && plan.length >= 1, `${lang}: ${t}`);
    }
    assert.equal(planClips(q, has(lang))?.length, M.clips[lang][clipKey(q)] ? 1 : undefined, 'a whole line is one clip');
    // a fill outside the demo (another name) has no clip: the app says it live
    assert.equal(planClips(fill(L.tripStart, { name: 'Zorawar' }), has(lang)), null);
  }
});

test('planClips: whole line first, else the fewest sentence runs, else null', () => {
  const map = { [clipKey('A b. C d?')]: 'x/1', [clipKey('E.')]: 'x/2', [clipKey('A b.')]: 'x/3', [clipKey('C d?')]: 'x/4' };
  const h = (k) => map[k];
  assert.deepEqual(planClips('A b. C d? E.', h), ['x/1', 'x/2']);
  assert.deepEqual(planClips(' A b.  C d? ', h), ['x/1']);
  assert.equal(planClips('A b. Z.', h), null);
  assert.equal(planClips('', h), null);
  assert.equal(normText(' a \n b '), 'a b');
});

// ---------------------------------------------------------------- client
class FakeAudio {
  constructor() { this.paused = true; this.ended = false; this.duration = 1; this.src = ''; FakeAudio.last = this; }
  play() { this.paused = false; this.ended = false; if (!String(this.src).startsWith('data:')) FakeAudio.plays.push({ src: this.src, t: Date.now() }); return Promise.resolve(); } // the unlock's silent WAV is not counted
  pause() { this.paused = true; }
  end() { this.paused = true; this.ended = true; this.onended?.(); }
}
FakeAudio.plays = [];
const res = ({ ok = true, status = 200, type = 'application/json', json, blob } = {}) => ({
  ok, status, headers: { get: (k) => (k.toLowerCase() === 'content-type' ? type : null) }, json: async () => json, blob: async () => blob,
});
const mp3 = () => res({ type: 'audio/mpeg', blob: new Blob([Buffer.alloc(400)], { type: 'audio/mpeg' }) });
const wav = () => res({ type: 'audio/wav', blob: new Blob([Buffer.alloc(400)], { type: 'audio/wav' }) });

// the fake clip files are 400 bytes: a manifest without byte sizes (the size check has its own test)
const MS = { ...M, sizes: undefined };
function client({ sarvam = true, manifest = MS, missing = () => false, storage = null, clip = mp3 } = {}) {
  const calls = [];
  const bodies = [];
  const fetchImpl = async (url, opts) => {
    url = String(url); calls.push(url);
    if (url === '/api/tts') bodies.push(JSON.parse(opts.body));
    if (url === '/api/voice-config') return res({ json: { sarvam } });
    if (url === '/lines.json') return res({ json: D });
    if (url === '/voice/manifest.json') return manifest ? res({ json: manifest }) : res({ ok: false, status: 404 });
    if (url.startsWith('/voice/')) return missing(url) ? res({ ok: false, status: 404 }) : clip(url, opts);
    if (url === '/api/tts') return sarvam ? wav() : res({ ok: false, status: 503 });
    return res({ ok: false, status: 404 });
  };
  FakeAudio.plays = [];
  return { cv: createCloudVoice({ fetchImpl, makeAudio: () => new FakeAudio(), startBudgetMs: 300, storage }), calls, bodies };
}
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const q0 = firstQ('en');

test('client: a listed line plays the static clip, never calls /api/tts, badge says Sarvam', async () => {
  if (!M.clips.en[clipKey(q0)]) return;
  const { cv, calls } = client();
  await cv.manifest();
  let r = null;
  cv.speak(q0, 'en-IN').then((x) => { r = x; });
  await tick(30);
  assert.equal(r, null, 'resolves only after the audio ends (mic stays closed while speaking)');
  assert.ok(calls.includes(`/voice/${M.clips.en[clipKey(q0)]}`));
  assert.ok(!calls.includes('/api/tts'));
  FakeAudio.last.end();
  await tick(0);
  assert.equal(r.source, 'clip');
  assert.equal(r.mode, 'sarvam');
  assert.equal(cv.lastPath(), 'cloud', 'the badge reads "Sarvam · Indic" for clips too');
  cv.stop();
});

test('client: static clips play even with no server key', async () => {
  if (!M.clips.en[clipKey(q0)]) return;
  const { cv, calls } = client({ sarvam: false });
  const p = cv.speak(q0, 'en-IN');
  await tick(30);
  FakeAudio.last.end();
  assert.equal((await p).source, 'clip');
  assert.ok(!calls.includes('/api/tts'));
});

test('client: clip file missing -> live /api/tts; no key as well -> browser voice (null)', async () => {
  if (!M.clips.en[clipKey(q0)]) return;
  const a = client({ missing: () => true });
  const p = a.cv.speak(q0, 'en-IN');
  await tick(40);
  FakeAudio.last.end();
  assert.equal((await p).source, 'live');
  assert.ok(a.calls.includes('/api/tts'));
  const b = client({ sarvam: false, missing: () => true });
  assert.equal(await b.cv.speak(q0, 'en-IN'), null);
  const c = client({ manifest: null, sarvam: false });
  assert.equal(await c.cv.speak(q0, 'en-IN'), null, 'no manifest, no key: browser voice');
});

test('client: a line made of several clips plays them back to back, no pause, resolves after the last', async () => {
  const f = demoFills(D, S, 'en');
  const text = `${f.name} ${D.langs.en.honorific}! ${D.lines.en.reask[0]}`;
  const plan = planClips(text, has('en'));
  if (!plan || plan.length < 2) return;
  const { cv } = client();
  await cv.manifest();
  let r = null;
  cv.speak(text, 'en-IN').then((x) => { r = x; });
  await tick(30);
  assert.equal(FakeAudio.plays.length, 1);
  const el = FakeAudio.last;
  el.end(); // the next clip must start in the same tick: no setTimeout gap
  assert.equal(FakeAudio.plays.length, 2, 'second clip started synchronously on ended');
  assert.equal(r, null, 'not done until the last clip ends');
  el.end();
  await tick(0);
  assert.equal(r.source, 'clip');
  assert.equal(FakeAudio.plays.length, plan.length);
});

test('client: ?voice=device never loads the manifest or a clip', async () => {
  const calls = [];
  const cv = createCloudVoice({ fetchImpl: async (u) => { calls.push(String(u)); return res({ ok: false, status: 404 }); }, search: '?voice=device', makeAudio: () => new FakeAudio() });
  assert.equal(await cv.speak(q0, 'en-IN'), null);
  assert.ok(!calls.some((u) => u.startsWith('/voice/')));
});

test('voice.js: the browser fallback keeps its chunk pauses; the clip path has none', () => {
  const v = readFileSync(join(PUB, 'voice.js'), 'utf8');
  assert.match(v, /c\.pause && i < chunks\.length - 1/, 'browser voice still pauses between chunks');
  const cv = readFileSync(join(PUB, 'cloud-voice.js'), 'utf8');
  assert.ok(!/chunkText|setTimeout\(next/.test(cv), 'no chunk pauses in the Sarvam / clip path');
});

test('sw.js: manifest precached, clips cache-first on use (not precached)', () => {
  const sw = readFileSync(join(PUB, 'sw.js'), 'utf8');
  const shell = JSON.parse(sw.match(/const SHELL = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"').replace(/,\s*\]/, ']'));
  assert.ok(shell.includes('/voice/manifest.json'));
  assert.ok(!shell.some((u) => /^\/voice\/.+\.(mp3|wav)$/.test(u)));
  assert.match(sw, /url\.pathname\.startsWith\('\/voice\/'\)[^\n]*voiceClip\(req\)/);
});

// ---------------------------------------------------------------- Tara's voices
test('voices: client VOICES = server TARA_VOICES, default = the pre-rendered speaker, a sample per voice and language', () => {
  assert.deepEqual(VOICES.map((v) => v.id), TARA_VOICES.map((v) => v.id));
  assert.equal(DEFAULT_VOICE, TARA_SPEAKER);
  assert.ok(VOICES.length >= 2 && VOICES.length <= 3);
  for (const v of VOICES) for (const lang of RENDERED.filter((l) => SAMPLE_TEXT[l])) {
    const rel = M.samples?.[v.id]?.[lang];
    assert.ok(rel && existsSync(join(PUB, 'voice', rel)), `${v.id} ${lang}`);
  }
});

test('server: /api/tts takes a speaker from Tara\'s list only', async () => {
  const sent = [];
  const okTts = { ok: true, status: 200, json: async () => ({ audios: [Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(60)]).toString('base64')] }) };
  const s = createSarvam({ env: { SARVAM_API_KEY: 'k-test' }, fetchImpl: async (u, o) => { sent.push(JSON.parse(o.body)); return okTts; } });
  const line = D.lines.en.ack[0];
  assert.equal((await s.tts({ text: line, lang: 'en-IN', speaker: 'shubh' })).status, 400);
  assert.equal((await s.tts({ text: line, lang: 'en-IN', speaker: '../x' })).status, 400);
  assert.equal(sent.length, 0, 'a refused speaker never reaches Sarvam');
  assert.equal((await s.tts({ text: line, lang: 'en-IN', speaker: VOICES[1].id })).status, 200);
  assert.equal(sent[0].speaker, VOICES[1].id);
  assert.equal((await s.tts({ text: line, lang: 'en-IN' })).status, 200);
  assert.equal(sent[1].speaker, TARA_SPEAKER, 'same text, default voice: its own render, not the cached Kavya one');
});

test('client: setVoice -> another voice speaks live with { speaker }, skips the clips, is remembered', async () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const { cv, calls, bodies } = client({ storage });
  await cv.manifest();
  assert.equal(cv.setVoice('not-a-voice'), false);
  assert.equal(cv.setVoice(VOICES[1].id), true);
  const p = cv.speak(q0, 'en-IN');
  await tick(40);
  FakeAudio.last.end();
  assert.equal((await p).source, 'live');
  assert.equal(bodies[0].speaker, VOICES[1].id);
  assert.ok(!calls.some((u) => u.startsWith('/voice/') && u !== '/voice/manifest.json'));
  assert.equal(client({ storage }).cv.voice(), VOICES[1].id, 'remembered on this device');
  cv.setVoice(DEFAULT_VOICE);
  const p2 = cv.speak(q0, 'en-IN');
  await tick(40);
  FakeAudio.last.end();
  assert.equal((await p2).source, M.clips.en[clipKey(q0)] ? 'clip' : 'live');
});

test('client: playSample plays that voice\'s sample line', async () => {
  const { cv, calls } = client({ sarvam: false });
  const p = cv.playSample(VOICES[2].id, 'hi-IN');
  await tick(40);
  assert.ok(calls.includes(`/voice/${M.samples[VOICES[2].id].hi}`));
  FakeAudio.last.end();
  assert.equal(await p, true);
  assert.equal(await cv.playSample('nope', 'hi-IN'), false);
});

// ---------------------------------------------------------------- Sarvam circuit breaker (bug-bash 3 P1-2)
test('breaker: 2 TTS timeouts -> Sarvam skipped for 60 s (no 2.5 s wait), clips still play, then retried', async () => {
  let t = 0;
  let ttsCalls = 0;
  let hang = true;
  const fetchImpl = async (url, opts) => {
    url = String(url);
    if (url === '/api/voice-config') return res({ json: { sarvam: true } });
    if (url === '/lines.json') return res({ json: D });
    if (url === '/voice/manifest.json') return res({ json: MS });
    if (url.startsWith('/voice/')) return mp3();
    if (url === '/api/tts') { ttsCalls++; return hang ? new Promise(() => {}) : wav(); }
    return res({ ok: false, status: 404 });
  };
  const cv = createCloudVoice({ fetchImpl, makeAudio: () => new FakeAudio(), startBudgetMs: 600, now: () => t });
  await cv.config; await cv.manifest();
  const live = (n) => fill(D.lines.en.tripStart, { name: `Zorawar${n}` }); // no clip: live only
  // the fake clock only moves when we move it, so make the budget timer real: advance t past it
  const say = async (text) => { const p = cv.speak(text, 'en-IN'); const tick2 = setInterval(() => { t += 20; }, 5); const r = await p; clearInterval(tick2); return r; };
  assert.equal(await say(live(1)), null);
  assert.equal(await say(live(2)), null);
  assert.equal(cv.breakerOpen('tts'), true, 'open after 2 timeouts');
  const before = ttsCalls;
  const t0 = Date.now();
  assert.equal(await cv.speak(live(3), 'en-IN'), null);
  assert.ok(Date.now() - t0 < 300, 'no budget wait (600 ms) while open');
  assert.equal(ttsCalls, before, 'open: /api/tts not called');
  if (M.clips.en[clipKey(q0)]) { // a pre-rendered clip plays regardless
    const p = cv.speak(q0, 'en-IN');
    await tick(30); FakeAudio.last.end();
    assert.equal((await p).source, 'clip');
  }
  t += 61_000; hang = false;
  assert.equal(cv.breakerOpen('tts'), false, 'half-open after 60 s');
  const p = cv.speak(live(4), 'en-IN');
  await tick(30); FakeAudio.last.end();
  assert.equal((await p).source, 'live');
  assert.equal(ttsCalls, before + 1);
});

test('breaker: 2 STT failures -> replies use the browser transcript for 60 s, nothing recorded or sent', async () => {
  let t = 0, sent = 0;
  class Rec { static isTypeSupported() { return true; } constructor() { this.state = 'inactive'; } start() { this.state = 'recording'; } stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob([Buffer.alloc(4000)], { type: 'audio/webm' }) }); this.onstop?.(); } }
  const fetchImpl = async (url) => {
    url = String(url);
    if (url === '/api/voice-config') return res({ json: { sarvam: true } });
    if (url.startsWith('/api/stt')) { sent++; return res({ ok: false, status: 502 }); }
    return res({ ok: false, status: 404 });
  };
  const cv = createCloudVoice({ fetchImpl, makeAudio: () => new FakeAudio(), Recorder: Rec, sttWaitMs: 50, now: () => t });
  await cv.config;
  const dev = async () => ({ status: 'speech', transcript: 'haan', startedAt: 0, speechAt: 100, lastAt: 900 });
  for (let i = 0; i < 2; i++) assert.equal((await cv.listen(dev, { lang: 'hi-IN' }, { stream: () => ({}) })).transcript, 'haan');
  assert.equal(sent, 2);
  assert.equal(cv.breakerOpen('stt'), true);
  assert.equal(cv.breakerOpen('tts'), false, 'TTS and STT trip apart');
  assert.equal((await cv.listen(dev, { lang: 'hi-IN' }, { stream: () => ({}) })).transcript, 'haan');
  assert.equal(sent, 2, 'open: no clip sent to Sarvam');
  t += 61_000;
  await cv.listen(dev, { lang: 'hi-IN' }, { stream: () => ({}) });
  assert.equal(sent, 3, 'retried after 60 s');
});

test('breaker: an empty Sarvam transcript (no words heard) is not a failure', async () => {
  class Rec { static isTypeSupported() { return true; } constructor() { this.state = 'inactive'; } start() { this.state = 'recording'; } stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob([Buffer.alloc(4000)], { type: 'audio/webm' }) }); this.onstop?.(); } }
  const fetchImpl = async (url) => (String(url) === '/api/voice-config' ? res({ json: { sarvam: true } }) : String(url).startsWith('/api/stt') ? res({ json: { transcript: '  ' } }) : res({ ok: false, status: 404 }));
  const cv = createCloudVoice({ fetchImpl, makeAudio: () => new FakeAudio(), Recorder: Rec, sttWaitMs: 50 });
  await cv.config;
  const dev = async () => ({ status: 'speech', transcript: 'haan', startedAt: 0, speechAt: 100, lastAt: 900 });
  for (let i = 0; i < 3; i++) await cv.listen(dev, { lang: 'hi-IN' }, { stream: () => ({}) });
  assert.equal(cv.breakerOpen('stt'), false);
});
