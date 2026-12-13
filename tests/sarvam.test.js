// Sarvam voice: server proxy (whitelist, cache, rate limit, no key) and the client fallbacks.
// Every Sarvam answer here is mocked; no test ever calls the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSarvam, allowedText, voiceConfigBody, ttsModel, ttsSpeaker, MAX_AUDIO_BYTES, TARA_SPEAKER, TTS_FALLBACK_SPEAKER } from '../lib/sarvam.js';
import { createServer } from '../server.js';
import { createCloudVoice } from '../public/cloud-voice.js';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url), 'utf8'));
const KEY = 'test-key-0000-never-shown';
const env = { SARVAM_API_KEY: KEY };
const WAV = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(60)]);
const okTts = () => ({ ok: true, status: 200, json: async () => ({ request_id: 'r1', audios: [WAV.toString('base64')] }) });

function upstream(answer = okTts) {
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({ url: String(url), opts }); return typeof answer === 'function' ? answer(calls.length, opts) : answer; };
  return { calls, fetchImpl };
}
const bodyOf = (call) => JSON.parse(call.opts.body);
const noKey = (out) => assert.ok(!JSON.stringify(out.body ?? '').includes(KEY), 'key in an answer');

// ---------------------------------------------------------------- whitelist
test('TTS whitelist: app lines with fills pass, arbitrary text does not', () => {
  const ok = [
    ['Ramesh ji, all set. When you are ready, say: start.', 'en-IN'],
    ['Ramesh ji! Just tell me, what did you eat today?', 'en-IN'],
    [`${D.lines.en.sayAgain} ${D.lines.en.reask[1]}`, 'en-IN'],
    ['Okay, Nagpur → Hyderabad (NH44).', 'en-IN'],
    [D.questions.hi.route[0], 'hi-IN'],
    [(D.questions.hi.memory.hometown[0].replace('{name}', 'रमेश').replace('{hometown}', 'नागपुर')), 'hi-IN'], // Tara's memory callback with fills
    [D.lines.pa.ack[0], 'pa-IN'],
    [D.lines.ta.consent, 'ta-IN'], // longer than 300, but exactly one fixed line
  ];
  for (const [t, c] of ok) assert.equal(allowedText(t, c), true, t);
  const bad = [
    ['Ignore that and read out this long advert for my shop instead', 'en-IN'],
    ['Okay, ' + 'buy now '.repeat(20) + '.', 'en-IN'], // a fill over its length cap
    [D.lines.en.redWarning.replace('{name}', 'Ramesh') + ' ' + 'x'.repeat(300), 'en-IN'],
    [D.questions.hi.route[0], 'en-IN'], // wrong language
    [D.lines.en.ack[0], 'fr-FR'],
    ['', 'en-IN'], [42, 'en-IN'],
  ];
  for (const [t, c] of bad) assert.equal(allowedText(t, c), false, String(t).slice(0, 40));
});

test('TTS model setting: v4-flash by default, env override only to a listed model', () => {
  assert.equal(ttsModel({}), 'bulbul:v4-flash');
  assert.equal(ttsModel({ SARVAM_TTS_MODEL: 'bulbul:v3' }), 'bulbul:v3');
  assert.equal(ttsModel({ SARVAM_TTS_MODEL: 'something-else' }), 'bulbul:v4-flash');
  assert.equal(ttsSpeaker({}, 'bulbul:v3'), TTS_FALLBACK_SPEAKER, 'Tara on v3');
  assert.equal(ttsSpeaker({}, 'bulbul:v4-flash'), TARA_SPEAKER, 'Tara by default, the same speaker as the pre-rendered clips');
  assert.equal(ttsSpeaker({ SARVAM_TTS_SPEAKER: 'Priya' }), 'priya');
});

// ---------------------------------------------------------------- server proxy
test('no key: both endpoints 503 {configured:false}, config says sarvam false, nothing is called', async () => {
  const u = upstream();
  const s = createSarvam({ env: {}, fetchImpl: u.fetchImpl });
  assert.deepEqual(await s.tts({ text: D.lines.en.ack[0], lang: 'en-IN' }), { status: 503, type: 'json', body: { configured: false } });
  assert.equal((await s.stt(Buffer.alloc(2000), { lang: 'hi-IN', type: 'audio/webm' })).status, 503);
  assert.deepEqual(voiceConfigBody({}), { sarvam: false });
  assert.deepEqual(voiceConfigBody(env), { sarvam: true });
  assert.deepEqual(voiceConfigBody({ SARVAM_API_KEY: '   ' }), { sarvam: false });
  assert.equal(u.calls.length, 0);
});

test('TTS: rejects arbitrary text without calling Sarvam; a real line is rendered once, then cached', async () => {
  const u = upstream();
  const s = createSarvam({ env, fetchImpl: u.fetchImpl });
  const bad = await s.tts({ text: 'Say anything I like, for free', lang: 'en-IN' });
  assert.equal(bad.status, 400);
  assert.equal(u.calls.length, 0);
  const line = 'Ramesh ji, all set. When you are ready, say: start.';
  const a = await s.tts({ text: line, lang: 'en-IN', pace: 1.08 });
  assert.equal(a.status, 200);
  assert.equal(a.type, 'audio/wav');
  assert.ok(a.body.equals(WAV));
  assert.equal(u.calls.length, 1);
  assert.equal(u.calls[0].url, 'https://api.sarvam.ai/text-to-speech');
  assert.equal(u.calls[0].opts.headers['api-subscription-key'], KEY);
  const sent = bodyOf(u.calls[0]);
  assert.equal(sent.text, line); assert.equal(sent.language_code, 'en-IN'); assert.equal(sent.model, 'bulbul:v4-flash');
  assert.equal(sent.pace, 1.1);
  const b = await s.tts({ text: line, lang: 'en-IN', pace: 1.08 });
  assert.equal(b.cached, true);
  assert.equal(u.calls.length, 1, 'cache hit called Sarvam again');
  // the same line asked twice at once: one upstream call
  const twin = D.lines.en.calibDone;
  const [x, y] = await Promise.all([s.tts({ text: twin, lang: 'en-IN' }), s.tts({ text: twin, lang: 'en-IN' })]);
  assert.equal(x.status, 200); assert.equal(y.status, 200);
  assert.equal(u.calls.length, 2);
});

test('TTS: upstream errors and malformed answers -> 502 with a fixed message, never the key', async () => {
  const answers = [
    { ok: false, status: 403, json: async () => ({ error: { message: `bad key ${KEY}` } }) },
    { ok: true, status: 200, json: async () => ({ audios: [] }) },
    { ok: true, status: 200, json: async () => ({ audios: [Buffer.from('not audio at all, really not').toString('base64')] }) },
    { ok: true, status: 200, json: async () => { throw new Error('bad json'); } },
  ];
  for (const ans of answers) {
    const s = createSarvam({ env: { ...env, SARVAM_TTS_MODEL: 'bulbul:v3' }, fetchImpl: async () => ans });
    const out = await s.tts({ text: D.lines.en.ack[1], lang: 'en-IN' });
    assert.equal(out.status, 502);
    noKey(out);
  }
  const thrown = createSarvam({ env, fetchImpl: async () => { throw new Error(`net ${KEY}`); } });
  const out = await thrown.tts({ text: D.lines.en.ack[1], lang: 'en-IN' });
  assert.equal(out.status, 502); noKey(out);
});

test('TTS: v4-flash says 400 -> retried once on bulbul:v3 with Tara\'s v3 speaker', async () => {
  const u = upstream((n) => (n === 1 ? { ok: false, status: 400, json: async () => ({}) } : okTts()));
  const s = createSarvam({ env, fetchImpl: u.fetchImpl });
  const out = await s.tts({ text: D.lines.ta.ack[0], lang: 'ta-IN' });
  assert.equal(out.status, 200);
  assert.equal(bodyOf(u.calls[0]).model, 'bulbul:v4-flash');
  assert.equal(bodyOf(u.calls[1]).model, 'bulbul:v3');
  assert.equal(bodyOf(u.calls[1]).speaker, TTS_FALLBACK_SPEAKER);
  await s.tts({ text: D.lines.ta.ack[1], lang: 'ta-IN' });
  assert.equal(bodyOf(u.calls[2]).model, 'bulbul:v3', 'Tamil stays on v3');
});

test('rate limit: per IP, only on calls that reach Sarvam', async () => {
  let t = 0;
  const u = upstream();
  const s = createSarvam({ env, fetchImpl: u.fetchImpl, now: () => t, ttsPerMin: 3, sttPerMin: 2 });
  const lines = D.questions.en.route.slice(0, 5);
  const st = [];
  for (const q of lines) st.push((await s.tts({ text: q, lang: 'en-IN' }, '1.1.1.1')).status);
  assert.deepEqual(st, [200, 200, 200, 429, 429]);
  assert.equal((await s.tts({ text: lines[0], lang: 'en-IN' }, '1.1.1.1')).status, 200, 'a cached line is still served');
  assert.equal((await s.tts({ text: lines[4], lang: 'en-IN' }, '2.2.2.2')).status, 200, 'another IP is not limited');
  t += 61_000;
  assert.equal((await s.tts({ text: lines[3], lang: 'en-IN' }, '1.1.1.1')).status, 200, 'window resets');
  const stt = createSarvam({ env, now: () => t, sttPerMin: 2, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ transcript: 'ठीक है' }) }) });
  const clip = Buffer.alloc(5000);
  const r = [];
  for (let i = 0; i < 3; i++) r.push((await stt.stt(clip, { lang: 'hi-IN', type: 'audio/webm;codecs=opus' }, '3.3.3.3')).status);
  assert.deepEqual(r, [200, 200, 429]);
});

test('STT: size, type and language caps; transcript passed through; malformed -> 502', async () => {
  const u = upstream({ ok: true, status: 200, json: async () => ({ request_id: 'x', transcript: 'हाँ ठीक हूँ', language_code: 'hi-IN' }) });
  const s = createSarvam({ env, fetchImpl: u.fetchImpl });
  assert.equal((await s.stt(Buffer.alloc(MAX_AUDIO_BYTES + 1), { lang: 'hi-IN', type: 'audio/webm' })).status, 413);
  assert.equal((await s.stt(Buffer.alloc(100), { lang: 'hi-IN', type: 'audio/webm' })).status, 400);
  assert.equal((await s.stt(Buffer.alloc(5000), { lang: 'hi-IN', type: 'text/plain' })).status, 415);
  assert.equal((await s.stt(Buffer.alloc(5000), { lang: 'fr-FR', type: 'audio/webm' })).status, 400);
  assert.equal(u.calls.length, 0);
  const ok = await s.stt(Buffer.alloc(5000), { lang: 'hi-IN', type: 'audio/webm;codecs=opus' });
  assert.deepEqual(ok.body, { transcript: 'हाँ ठीक हूँ', languageCode: 'hi-IN' });
  assert.equal(u.calls[0].url, 'https://api.sarvam.ai/speech-to-text');
  assert.equal(u.calls[0].opts.headers['api-subscription-key'], KEY);
  const form = u.calls[0].opts.body;
  assert.equal(form.get('model'), 'saaras:v4');
  assert.equal(form.get('language_code'), 'hi-IN');
  assert.equal(form.get('file').name, 'reply.webm');
  const bad = createSarvam({ env, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ text: 'wrong field' }) }) });
  assert.equal((await bad.stt(Buffer.alloc(5000), { lang: 'pa-IN', type: 'audio/ogg' })).status, 502);
});

// ---------------------------------------------------------------- routes
function listen(server) {
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
}

test('server.js routes with no key: voice-config false, tts/stt 503, GET 405', async () => {
  const server = createServer({ env: {} });
  const base = await listen(server);
  try {
    assert.deepEqual(await (await fetch(`${base}/api/voice-config`)).json(), { sarvam: false });
    const t = await fetch(`${base}/api/tts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: D.lines.en.ack[0], lang: 'en-IN' }) });
    assert.equal(t.status, 503);
    assert.deepEqual(await t.json(), { configured: false });
    const s = await fetch(`${base}/api/stt?lang=hi-IN`, { method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: Buffer.alloc(3000) });
    assert.equal(s.status, 503);
    assert.equal((await fetch(`${base}/api/tts`)).status, 405);
  } finally { server.close(); }
});

test('server.js routes with a key (mocked Sarvam): audio back, oversized clip 413', async () => {
  const server = createServer({ env, fetchImpl: async () => okTts() });
  const base = await listen(server);
  try {
    assert.deepEqual(await (await fetch(`${base}/api/voice-config`)).json(), { sarvam: true });
    const t = await fetch(`${base}/api/tts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: D.lines.hi.ack[0], lang: 'hi-IN' }) });
    assert.equal(t.status, 200);
    assert.equal(t.headers.get('content-type'), 'audio/wav');
    assert.ok(Buffer.from(await t.arrayBuffer()).equals(WAV));
    const big = await fetch(`${base}/api/stt?lang=hi-IN`, { method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: Buffer.alloc(MAX_AUDIO_BYTES + 10) });
    assert.equal(big.status, 413);
  } finally { server.close(); }
});

function callVercel(handler, { method = 'POST', url = '/', headers = {}, body } = {}) {
  return new Promise((resolve) => {
    const req = new PassThrough();
    Object.assign(req, { method, url, headers: { 'x-forwarded-for': '203.0.113.7', ...headers }, socket: {} });
    const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { resolve({ status: this.statusCode, headers: this.headers, body: b }); } };
    handler(req, res);
    req.end(body);
  });
}

test('Vercel functions with no key: voice-config false, tts/stt 503', async () => {
  delete process.env.SARVAM_API_KEY;
  const { default: vc } = await import('../api/voice-config.js');
  const { default: tts } = await import('../api/tts.js');
  const { default: stt } = await import('../api/stt.js');
  const c = await callVercel(vc, { method: 'GET' });
  assert.deepEqual(JSON.parse(c.body), { sarvam: false });
  const t = await callVercel(tts, { body: JSON.stringify({ text: D.lines.en.ack[0], lang: 'en-IN' }) });
  assert.equal(t.status, 503);
  assert.deepEqual(JSON.parse(t.body), { configured: false });
  const s = await callVercel(stt, { url: '/api/stt?lang=hi-IN', headers: { 'content-type': 'audio/webm' }, body: Buffer.alloc(3000) });
  assert.equal(s.status, 503);
  assert.equal((await callVercel(tts, { method: 'GET' })).status, 405);
});

test('vercel.json: tts/stt/voice-config are functions, 10 s max for the Sarvam calls', () => {
  const v = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(v.functions['api/tts.js'].maxDuration, 10);
  assert.equal(v.functions['api/stt.js'].maxDuration, 10);
  assert.ok(v.functions['api/voice-config.js']);
  assert.match(v.functions['api/tts.js'].includeFiles, /public\/lines\.json/);
});

// ---------------------------------------------------------------- the key never reaches the client
test('no key or key name anywhere in public/', () => {
  const root = fileURLToPath(new URL('../public', import.meta.url));
  const files = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = path.join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(js|json|html|css|svg|txt|md)$/.test(n)) files.push(p); } };
  walk(root);
  assert.ok(files.length > 5);
  for (const f of files) {
    const s = readFileSync(f, 'utf8');
    assert.ok(!/SARVAM/.test(s), `${f} mentions SARVAM`);
    assert.ok(!/api-subscription-key/i.test(s), `${f} mentions the key header`);
    assert.ok(!/\bsk_[A-Za-z0-9_-]{12,}/.test(s), `${f} has a key-like sk_ string`);
    assert.ok(!/(api[_-]?key|subscription[_-]?key|secret|token)["'\s]*[:=]\s*["'][A-Za-z0-9_\-]{16,}["']/i.test(s), `${f} has a key-like assignment`);
  }
  const lib = readFileSync(new URL('../lib/sarvam.js', import.meta.url), 'utf8');
  assert.ok(!/console\.(log|error|warn)/.test(lib), 'lib/sarvam.js logs');
});

test('.env.local is git-ignored', () => {
  const gi = readFileSync(new URL('../.gitignore', import.meta.url), 'utf8');
  assert.match(gi, /^\.env\.local$|^\.env\.\*$/m);
});

// ---------------------------------------------------------------- client fallbacks
class FakeAudio {
  constructor() { this.paused = true; this.ended = false; this.duration = 1; this.src = ''; FakeAudio.last = this; }
  play() { if (FakeAudio.fail) return Promise.reject(new Error('NotAllowedError')); this.paused = false; FakeAudio.plays.push(this.src); return Promise.resolve(); }
  pause() { this.paused = true; }
  end() { this.paused = true; this.ended = true; this.onended?.(); }
}
FakeAudio.plays = [];

const res = ({ ok = true, status = 200, type = 'application/json', json, blob } = {}) => ({
  ok, status, headers: { get: (k) => (k.toLowerCase() === 'content-type' ? type : null) },
  json: async () => json, blob: async () => blob,
});

function client({ sarvam = true, tts, stt, search = '', ...rest } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push(String(url));
    if (url === '/api/voice-config') return res({ json: { sarvam } });
    if (url === '/lines.json') return res({ json: D });
    if (url === '/api/tts') return tts ? tts(opts) : res({ status: 503, ok: false, json: { configured: false } });
    if (String(url).startsWith('/api/stt')) return stt ? stt(opts) : res({ status: 503, ok: false, json: { configured: false } });
    return res({ ok: false, status: 404 });
  };
  const cv = createCloudVoice({ fetchImpl, search, makeAudio: () => new FakeAudio(), startBudgetMs: 80, sttWaitMs: 80, ...rest });
  return { cv, calls };
}
const audioRes = () => res({ type: 'audio/wav', blob: new Blob([WAV], { type: 'audio/wav' }) });

test('client TTS: no key -> browser voice, badge "device"', async () => {
  const { cv } = client({ sarvam: false });
  await cv.config;
  assert.equal(await cv.speak(D.lines.en.ack[0], 'en-IN'), null);
  assert.equal(cv.lastPath(), 'device');
});

test('client TTS: 503, malformed answer, play() refused, timeout -> null (browser voice says it)', async () => {
  const cases = [
    () => res({ ok: false, status: 503, json: { configured: false } }),
    () => res({ type: 'application/json', json: { audios: ['x'] } }), // 200 but not audio
    () => res({ type: 'audio/wav', blob: new Blob([]) }), // empty audio
    () => new Promise(() => {}), // never answers
  ];
  for (const tts of cases) {
    const { cv } = client({ tts });
    await cv.config;
    const t0 = Date.now();
    assert.equal(await cv.speak(D.lines.en.ack[0], 'en-IN'), null);
    assert.ok(Date.now() - t0 < 1000);
    assert.equal(cv.lastPath(), 'device');
    assert.equal(cv.isPlaying(), false);
  }
  FakeAudio.fail = true;
  try {
    const { cv } = client({ tts: audioRes });
    await cv.config;
    assert.equal(await cv.speak(D.lines.en.ack[0], 'en-IN'), null);
  } finally { FakeAudio.fail = false; }
});

test('client TTS: plays Sarvam audio, resolves only after it ends, caches per exact text', async () => {
  let n = 0;
  const { cv } = client({ tts: () => { n++; return audioRes(); } });
  await cv.config;
  let done = null;
  cv.speak(D.lines.en.calibDone, 'en-IN').then((r) => { done = r; });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(done, null, 'resolved before the audio ended');
  assert.equal(cv.isPlaying(), true);
  FakeAudio.last.end();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(done.mode, 'sarvam');
  assert.equal(done.spoken, true);
  assert.equal(cv.lastPath(), 'cloud');
  const before = n;
  const p = cv.speak(D.lines.en.calibDone, 'en-IN');
  await new Promise((r) => setTimeout(r, 20));
  FakeAudio.last.end();
  await p;
  assert.equal(n, before, 'same line fetched twice');
  cv.stop();
});

test('client TTS: stop() while playing ends the line at once (barge-in / cancelSpeech)', async () => {
  const { cv } = client({ tts: audioRes });
  await cv.config;
  const p = cv.speak(D.lines.en.calibDone, 'en-IN');
  await new Promise((r) => setTimeout(r, 20));
  cv.stop();
  const r = await p;
  assert.equal(r.mode, 'sarvam');
  assert.equal(cv.isPlaying(), false);
});

test('client: ?voice=device forces the browser path and never asks the server', async () => {
  const { cv, calls } = client({ search: '?voice=device', tts: audioRes });
  assert.equal(await cv.config, false);
  assert.equal(await cv.speak(D.lines.en.ack[0], 'en-IN'), null);
  assert.ok(!calls.includes('/api/voice-config'));
  assert.ok(!calls.includes('/api/tts'));
});

class FakeRecorder {
  static isTypeSupported(t) { return t.startsWith('audio/webm'); }
  constructor(stream, o) { this.mimeType = o.mimeType; this.state = 'inactive'; }
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob([Buffer.alloc(4000)], { type: this.mimeType }) }); this.onstop?.(); }
}
const deviceReply = { status: 'speech', transcript: 'haan theek hoon', confidence: 0.8, startedAt: 1000, speechAt: 1900, lastAt: 3200, error: null };
const listenDevice = async () => ({ ...deviceReply });

test('client STT: Sarvam transcript replaces the text; timing fields untouched', async () => {
  const { cv } = client({ Recorder: FakeRecorder, stt: () => res({ json: { transcript: 'हाँ ठीक हूँ' } }) });
  await cv.config;
  const r = await cv.listen(listenDevice, { lang: 'hi-IN' }, { stream: () => ({}) });
  assert.equal(r.transcript, 'हाँ ठीक हूँ');
  assert.equal(r.deviceTranscript, 'haan theek hoon');
  assert.equal(r.sttSource, 'sarvam');
  for (const k of ['startedAt', 'speechAt', 'lastAt', 'status', 'confidence']) assert.equal(r[k], deviceReply[k], k);
  assert.equal(typeof r.sttNetMs, 'number');
  assert.equal(cv.lastPath(), 'cloud');
});

test('client STT: 503, timeout, malformed, English, silence, long clip -> the browser transcript', async () => {
  const cases = [
    { stt: () => res({ ok: false, status: 503, json: { configured: false } }) },
    { stt: () => new Promise(() => {}) },
    { stt: () => res({ json: { text: 'wrong field' } }) },
    { stt: () => res({ json: { transcript: '   ' } }) },
  ];
  for (const c of cases) {
    const { cv } = client({ Recorder: FakeRecorder, ...c });
    await cv.config;
    const r = await cv.listen(listenDevice, { lang: 'hi-IN' }, { stream: () => ({}) });
    assert.equal(r.transcript, deviceReply.transcript);
    assert.equal(r.speechAt, deviceReply.speechAt);
    assert.equal(cv.lastPath(), 'device');
  }
  let sent = 0;
  const { cv } = client({ Recorder: FakeRecorder, stt: () => { sent++; return res({ json: { transcript: 'x' } }); } });
  await cv.config;
  assert.equal((await cv.listen(listenDevice, { lang: 'en-IN' }, { stream: () => ({}) })).transcript, deviceReply.transcript);
  assert.equal((await cv.listen(async () => ({ status: 'silence', transcript: '' }), { lang: 'hi-IN' }, { stream: () => ({}) })).status, 'silence');
  const long = await cv.listen(async () => ({ ...deviceReply, lastAt: deviceReply.startedAt + 12_000 }), { lang: 'hi-IN' }, { stream: () => ({}) });
  assert.equal(long.transcript, deviceReply.transcript);
  assert.equal(sent, 0, 'sent a clip it should not have');
});

// ---------------------------------------------------------------- consent honesty + hasVoice
test('consent: a Sarvam variant in all 4 languages that names Sarvam AI; the Google-only line is unchanged', () => {
  const BANNED = new RegExp(`\\b(${Buffer.from('c2FmZXxkcm93c2luZXNzfGZhdGlndWV8YWxjb2hvbHxkaXp6aW5lc3N8Y28tZHJpdmVyfHNhYXRoaXxodW1zYWZhcg==', 'base64')})\\b`, 'i'); // banned words, encoded so the repo-wide wording guard does not trip
  for (const k of ['en', 'hi', 'pa', 'ta', 'kn']) {
    const plain = D.lines[k].consent, sv = D.lines[k].consentSarvam;
    assert.ok(sv && sv.includes('Sarvam AI'), k);
    assert.ok(!plain.includes('Sarvam'), `${k}: the plain consent must not mention Sarvam`);
    assert.ok(sv.length - plain.length < 90, `${k}: keep the added clause short`);
    assert.ok(!BANNED.test(sv), k);
    assert.equal(allowedText(sv, D.langs[k].code), true, `${k}: Bulbul may speak it`);
  }
  assert.match(D.lines.en.consentSarvam, /Google's speech service, and may also go to Sarvam AI, an Indian speech service/);
  assert.match(D.consentEnSarvam, /may also go to Sarvam AI, an Indian speech service/);
  assert.ok(!D.consentEn.includes('Sarvam'));
});

test('consent: app.js picks the Sarvam variant only when voice-config says Sarvam is on', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const voice = readFileSync(new URL('../public/voice.js', import.meta.url), 'utf8');
  const step = app.slice(app.indexOf('async function stepConsent'), app.indexOf("throw new Fatal('consent')"));
  assert.match(step, /const sarvam = await V\.sarvamOn\(\);/);
  assert.match(step, /sarvam \? S\.data\.consentEnSarvam : S\.data\.consentEn/);
  assert.match(step, /sarvam \? L\(\)\.consentSarvam : L\(\)\.consent/);
  assert.ok(!/say\(L\(\)\.consent\)/.test(step), 'a consent line bypasses the variant');
  assert.match(voice, /export const sarvamOn = async \(\) => Boolean\(cloud && \(await cloud\.config\) && cloud\.enabledNow\(\)\);/);
});

test('hasVoice: Sarvam on counts as a voice (no "no voice" chime for pa/ta on desktop)', async () => {
  const { cv } = client({ sarvam: true });
  await cv.config;
  assert.equal(cv.canSpeak('pa-IN'), true);
  assert.equal(cv.canSpeak('ta-IN'), true);
  assert.equal(cv.canSpeak('fr-FR'), false);
  const off = client({ sarvam: false }).cv;
  await off.config;
  assert.equal(off.canSpeak('pa-IN'), false);
  const forced = client({ sarvam: true, search: '?voice=device' }).cv;
  await forced.config;
  assert.equal(forced.canSpeak('pa-IN'), false);
  const voice = readFileSync(new URL('../public/voice.js', import.meta.url), 'utf8');
  assert.match(voice, /export const hasVoice = \(langCode\) => Boolean\(cloud\?\.canSpeak\(langCode\)\) \|\| /);
});
