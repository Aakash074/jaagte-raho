// Per-driver memory (lib/memory.js, api/memory.js, server.js, public/memory-client.js) with a mocked Mem0.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PassThrough } from 'node:stream';
import {
  createMemory, deriveUid, signToken, verifyToken, cleanValue, normalizePhone,
  DEMO_UID, DEMO_FACTS, SLOTS, MAX_VALUE, TOKEN_TTL_MS, MEM0_BASE,
} from '../lib/memory.js';
import { createMemoryClient, slotOf } from '../public/memory-client.js';
import { createServer } from '../server.js';

const SECRET = 'test-secret-0123456789abcdef'; // gitleaks:allow (fake test value)
const ENV = { MEM0_API_KEY: 'm0-test-key-not-real', MEMORY_ID_SECRET: SECRET };

// in-memory Mem0 that records every request
function fakeMem0() {
  const store = new Map(); // uid -> rows
  const calls = [];
  let n = 0;
  const reply = (status, json) => ({ ok: status < 300, status, json: async () => json });
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    const u = new URL(url);
    const body = opts.body ? JSON.parse(opts.body) : null;
    if (opts.headers?.Authorization !== `Token ${ENV.MEM0_API_KEY}`) return reply(401, {});
    if (u.pathname === '/v3/memories/add/' && opts.method === 'POST') {
      const rows = store.get(body.user_id) || [];
      for (const m of body.messages) rows.push({ id: `id${++n}`, memory: m.content, metadata: body.metadata, user_id: body.user_id, created_at: new Date(1e12 + n).toISOString() });
      store.set(body.user_id, rows);
      return reply(200, { results: [{ id: `id${n}`, event: 'ADD' }] });
    }
    if (u.pathname === '/v3/memories/' && opts.method === 'POST') return reply(200, { count: 0, results: store.get(body.filters.user_id) || [] });
    if (u.pathname === '/v1/memories/' && opts.method === 'DELETE') { store.delete(u.searchParams.get('user_id')); return reply(200, { message: 'Delete in progress' }); }
    const one = u.pathname.match(/^\/v1\/memories\/([^/]+)\/$/);
    if (one && opts.method === 'DELETE') { for (const [k, rows] of store) store.set(k, rows.filter((r) => r.id !== one[1])); return reply(200, {}); }
    return reply(404, {});
  };
  return { store, calls, fetchImpl };
}

async function signIn(mem, phone = '98123 45610', pin = '4321', ip = '1.1.1.1') {
  const r = await mem.handle({ op: 'session', body: { phone, pin }, ip });
  assert.equal(r.status, 200);
  return r.body.token;
}

// ---------------------------------------------------------------- uid
test('uid: same number + PIN -> same uid, any number format; a different PIN or number -> a different uid', () => {
  const a = deriveUid(SECRET, '9812345610', '4321');
  assert.match(a, /^jr_[0-9a-f]{32}$/);
  assert.equal(deriveUid(SECRET, '+91 98123 45610', '4321'), a);
  assert.equal(deriveUid(SECRET, '098123-45610', '4321'), a);
  assert.notEqual(deriveUid(SECRET, '9812345610', '4322'), a);
  assert.notEqual(deriveUid(SECRET, '9812345611', '4321'), a);
  assert.notEqual(deriveUid('another-secret-0123456789', '9812345610', '4321'), a);
  assert.equal(deriveUid(SECRET, '12345', '4321'), null);
  assert.equal(deriveUid(SECRET, '9812345610', '12a4'), null);
  assert.ok(!a.includes('9812345610') && !a.includes('45610'));
});

test('demo numbers with PIN 1234 share the fixed demo uid; another PIN does not', () => {
  assert.equal(deriveUid(SECRET, '98765 43210', '1234'), DEMO_UID);
  assert.equal(deriveUid(SECRET, '98765 00000', '1234'), DEMO_UID);
  assert.notEqual(deriveUid(SECRET, '98765 43210', '0000'), DEMO_UID);
  assert.equal(normalizePhone('+919876543210'), '9876543210');
});

test('the raw number and the PIN never reach Mem0 (URL, headers or body)', async () => {
  const m = fakeMem0();
  const mem = createMemory({ env: ENV, fetchImpl: m.fetchImpl });
  const token = await signIn(mem, '98123 45610', '4321');
  await mem.handle({ op: 'put', token, body: { slot: 'chai', value: 'cutting chai' } });
  await mem.handle({ op: 'get', token });
  await mem.handle({ op: 'delete', token });
  assert.ok(m.calls.length >= 3);
  for (const c of m.calls) {
    const all = c.url + JSON.stringify(c.opts.body || '');
    assert.ok(!/9812345610|98123 45610|45610/.test(all), all);
    assert.ok(!/"4321"|:4321/.test(all), all);
    assert.ok(c.url.startsWith(MEM0_BASE));
  }
  const add = m.calls.find((c) => c.url.endsWith('/v3/memories/add/'));
  const body = JSON.parse(add.opts.body);
  assert.equal(body.infer, false, 'facts are stored as-is, no LLM over them');
  assert.match(body.user_id, /^jr_[0-9a-f]{32}$/);
  assert.deepEqual(body.messages, [{ role: 'user', content: 'chai: cutting chai' }]);
  // the token names the uid only
  assert.ok(!Buffer.from(token.split('.')[0], 'base64url').toString().includes('45610'));
});

// ---------------------------------------------------------------- slots + values
test('slot whitelist, 40-char cap and plain text only', async () => {
  assert.deepEqual(SLOTS, ['name', 'hometown', 'chai', 'dhaba', 'family', 'music']);
  assert.equal(cleanValue('  Sher-e-Punjab   dhaba '), 'Sher-e-Punjab dhaba');
  assert.equal(cleanValue('अदरक वाली चाय'), 'अदरक वाली चाय');
  assert.equal([...cleanValue('a'.repeat(90))].length, MAX_VALUE);
  for (const bad of ['<b>x</b>', 'x; DROP', 'https://x.y', 'a\u0000b', 42, null, { a: 1 }]) assert.equal(cleanValue(bad), null, String(bad));
  const m = fakeMem0();
  const mem = createMemory({ env: ENV, fetchImpl: m.fetchImpl });
  const token = await signIn(mem);
  assert.equal((await mem.handle({ op: 'put', token, body: { slot: 'phone', value: 'x' } })).status, 400);
  assert.equal((await mem.handle({ op: 'put', token, body: { slot: '__proto__', value: 'x' } })).body.error, 'unknown slot');
  assert.equal((await mem.handle({ op: 'put', token, body: { slot: 'music', value: '<script>' } })).body.error, 'invalid value');
  assert.equal((await mem.handle({ op: 'put', token, body: null })).status, 400);
  const ok = await mem.handle({ op: 'put', token, body: { slot: 'music', value: 'Kishore Kumar '.repeat(10) } });
  assert.equal(ok.status, 200);
  assert.ok([...ok.body.value].length <= MAX_VALUE);
});

test('put replaces the slot, get returns {slot: value}, empty value clears it, delete forgets all', async () => {
  const m = fakeMem0();
  const mem = createMemory({ env: ENV, fetchImpl: m.fetchImpl });
  const token = await signIn(mem);
  await mem.handle({ op: 'put', token, body: { slot: 'chai', value: 'cutting' } });
  await mem.handle({ op: 'put', token, body: { slot: 'chai', value: 'adrak chai' } });
  await mem.handle({ op: 'put', token, body: { slot: 'hometown', value: 'Indore' } });
  assert.deepEqual((await mem.handle({ op: 'get', token })).body, { facts: { chai: 'adrak chai', hometown: 'Indore' } });
  await mem.handle({ op: 'put', token, body: { slot: 'chai', value: '' } });
  assert.deepEqual((await mem.handle({ op: 'get', token })).body.facts, { hometown: 'Indore' });
  assert.deepEqual((await mem.handle({ op: 'delete', token })).body, { forgotten: true });
  assert.deepEqual((await mem.handle({ op: 'get', token })).body.facts, {});
});

test('another PIN on the same number cannot read his facts', async () => {
  const m = fakeMem0();
  const mem = createMemory({ env: ENV, fetchImpl: m.fetchImpl });
  const t1 = await signIn(mem, '9812345610', '4321');
  await mem.handle({ op: 'put', token: t1, body: { slot: 'family', value: 'Pinky' } });
  const t2 = await signIn(mem, '9812345610', '1111');
  assert.deepEqual((await mem.handle({ op: 'get', token: t2 })).body.facts, {});
});

test('demo sign-in seeds Ramesh\'s facts once', async () => {
  const m = fakeMem0();
  const mem = createMemory({ env: ENV, fetchImpl: m.fetchImpl });
  const r = await mem.handle({ op: 'session', body: { phone: '98765 43210', pin: '1234' }, ip: '2.2.2.2' });
  assert.equal(r.body.demo, true);
  assert.deepEqual((await mem.handle({ op: 'get', token: r.body.token })).body.facts, DEMO_FACTS);
  await signIn(mem, '98765 00000', '1234');
  assert.equal(m.store.get(DEMO_UID).length, SLOTS.length, 'not seeded twice');
});

// ---------------------------------------------------------------- token
test('token: expires, rejects tampering and a wrong secret', () => {
  const t0 = 1_000_000;
  const tok = signToken(SECRET, 'jr_abcdef12', t0);
  assert.equal(verifyToken(SECRET, tok, t0 + 1000), 'jr_abcdef12');
  assert.equal(verifyToken(SECRET, tok, t0 + TOKEN_TTL_MS + 1), null);
  assert.equal(verifyToken('another-secret-0123456789', tok, t0), null);
  const [p, s] = tok.split('.');
  const forged = Buffer.from(JSON.stringify({ u: 'jr_other0000', e: t0 + 9e9 })).toString('base64url');
  assert.equal(verifyToken(SECRET, `${forged}.${s}`, t0), null);
  assert.equal(verifyToken(SECRET, `${p}.${s}x`, t0), null);
  for (const bad of ['', 'a.b.c', null, 'x'.repeat(500)]) assert.equal(verifyToken(SECRET, bad, t0), null);
});

test('an expired or missing token gets 401 "sign in again"', async () => {
  let t = 5_000_000;
  const m = fakeMem0();
  const mem = createMemory({ env: ENV, fetchImpl: m.fetchImpl, now: () => t });
  const token = await signIn(mem);
  t += TOKEN_TTL_MS + 1;
  assert.deepEqual(await mem.handle({ op: 'get', token }), { status: 401, body: { error: 'sign in again' } });
  assert.equal((await mem.handle({ op: 'get', token: '' })).status, 401);
});

// ---------------------------------------------------------------- not configured, failures, limits
test('no key or no secret -> 503 {configured:false}, Mem0 never called', async () => {
  let n = 0;
  for (const env of [{}, { MEM0_API_KEY: 'k' }, { MEMORY_ID_SECRET: SECRET }, { MEM0_API_KEY: 'k', MEMORY_ID_SECRET: 'short' }]) {
    const mem = createMemory({ env, fetchImpl: async () => { n++; return {}; } });
    for (const op of ['session', 'get', 'put', 'delete']) assert.deepEqual(await mem.handle({ op, body: { phone: '9812345610', pin: '1234' } }), { status: 503, body: { configured: false } });
  }
  assert.equal(n, 0);
});

test('Mem0 down -> 502 with a fixed message, no key or value in it', async () => {
  const m = fakeMem0();
  const mem = createMemory({ env: ENV, fetchImpl: m.fetchImpl });
  const token = await signIn(mem);
  const down = createMemory({ env: ENV, fetchImpl: async () => { throw new Error(`boom ${ENV.MEM0_API_KEY} Ramesh`); } });
  const r = await down.handle({ op: 'put', token, body: { slot: 'name', value: 'Ramesh' } });
  assert.deepEqual(r, { status: 502, body: { error: 'memory service unavailable' } });
  const r2 = await createMemory({ env: ENV, fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({ detail: ENV.MEM0_API_KEY }) }) }).handle({ op: 'get', token });
  assert.equal(JSON.stringify(r2).includes(ENV.MEM0_API_KEY), false);
  // demo sign-in still works when Mem0 is down
  assert.equal((await down.handle({ op: 'session', body: { phone: '9876543210', pin: '1234' } })).status, 200);
});

test('rate limits: per IP, and PIN guessing per number', async () => {
  const m = fakeMem0();
  const mem = createMemory({ env: ENV, fetchImpl: m.fetchImpl, sessionsPerMin: 3 });
  for (let i = 0; i < 3; i++) assert.equal((await mem.handle({ op: 'session', body: { phone: '9812345610', pin: `000${i}` }, ip: '9.9.9.9' })).status, 200);
  assert.equal((await mem.handle({ op: 'session', body: { phone: '9812345610', pin: '0003' }, ip: '9.9.9.9' })).status, 429);
  let t = 0;
  const mem2 = createMemory({ env: ENV, fetchImpl: m.fetchImpl, now: () => t, sessionsPerMin: 1000, perMin: 1000 });
  let last;
  for (let i = 0; i < 21; i++) last = await mem2.handle({ op: 'session', body: { phone: '9812345610', pin: String(1000 + i) }, ip: `10.0.0.${i}` });
  assert.equal(last.status, 429, 'the 21st PIN for one number in an hour is refused');
  const mem3 = createMemory({ env: ENV, fetchImpl: m.fetchImpl, perMin: 2 });
  const tok = await signIn(mem3, undefined, undefined, '7.7.7.7');
  await mem3.handle({ op: 'get', token: tok, ip: '7.7.7.7' });
  assert.equal((await mem3.handle({ op: 'get', token: tok, ip: '7.7.7.7' })).status, 429);
});

test('lib/memory.js never logs and has no key in it', () => {
  const src = readFileSync(new URL('../lib/memory.js', import.meta.url), 'utf8');
  assert.ok(!/console\./.test(src));
  assert.ok(/Authorization: `Token \$\{keyOf\(env\)\}`/.test(src));
});

// ---------------------------------------------------------------- HTTP routes
test('server.js: /api/memory routes end to end, 503 without keys', async () => {
  const m = fakeMem0();
  for (const [env, check] of [[{}, 'off'], [ENV, 'on']]) {
    const srv = createServer({ env, fetchImpl: m.fetchImpl });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${srv.address().port}`;
    try {
      const s = await fetch(base + '/api/memory/session', { method: 'POST', body: JSON.stringify({ phone: '9812345610', pin: '4321' }) });
      if (check === 'off') { assert.equal(s.status, 503); assert.deepEqual(await s.json(), { configured: false }); continue; }
      const { token } = await s.json();
      const auth = { Authorization: `Bearer ${token}` };
      assert.equal((await fetch(base + '/api/memory', { method: 'PUT', headers: auth, body: JSON.stringify({ slot: 'dhaba', value: 'Pahalwan dhaba' }) })).status, 200);
      assert.deepEqual(await (await fetch(base + '/api/memory', { headers: auth })).json(), { facts: { dhaba: 'Pahalwan dhaba' } });
      assert.equal((await fetch(base + '/api/memory', { method: 'PUT', headers: auth, body: 'not json' })).status, 400);
      assert.equal((await fetch(base + '/api/memory/session', { method: 'GET' })).status, 405);
      assert.equal((await fetch(base + '/api/memory', { method: 'DELETE', headers: auth })).status, 200);
      assert.equal((await fetch(base + '/api/memory')).status, 401);
    } finally { srv.close(); }
  }
});

test('api/memory.js (Vercel): rewrite to ?op=session works; vercel.json has it with maxDuration 10', async () => {
  const v = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(v.functions['api/memory.js'].maxDuration, 10);
  assert.ok(v.rewrites.some((r) => r.source === '/api/memory/session' && r.destination === '/api/memory?op=session'));
  delete process.env.MEM0_API_KEY; delete process.env.MEMORY_ID_SECRET;
  const { default: handler } = await import('../api/memory.js');
  const res = await new Promise((resolve) => {
    const req = new PassThrough();
    Object.assign(req, { method: 'POST', url: '/api/memory?op=session', headers: {}, socket: {} });
    const r = { statusCode: 0, setHeader() {}, end(b) { resolve({ status: this.statusCode, json: JSON.parse(b) }); } };
    handler(req, r);
    req.end(JSON.stringify({ phone: '9812345610', pin: '4321' }));
  });
  assert.deepEqual(res, { status: 503, json: { configured: false } });
});

// ---------------------------------------------------------------- client
const fakeStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };

test('client: no sign-in -> phone only, sync get/set, no network', () => {
  let n = 0;
  const mc = createMemoryClient({ storage: fakeStorage(), fetchImpl: async () => { n++; } });
  assert.equal(mc.set('home', 'Nagpur'), 'Nagpur');
  assert.equal(mc.get('hometown'), 'Nagpur');
  assert.equal(mc.get('home'), 'Nagpur');
  assert.equal(mc.set('phone', 'x'), null);
  assert.equal(mc.set('chai', '<x>'), null);
  assert.equal(slotOf('constructor'), null);
  assert.equal(n, 0);
});

test('client: signed in, set() returns at once and syncs in the background; refresh pulls the account', async () => {
  const m = fakeMem0();
  const mem = createMemory({ env: ENV, fetchImpl: m.fetchImpl });
  const st = fakeStorage();
  // route the client to the in-process service
  const clientFetch = async (url, opts) => {
    const op = url.endsWith('/session') ? 'session' : ({ GET: 'get', PUT: 'put', DELETE: 'delete' })[opts.method];
    const token = (opts.headers.Authorization || '').replace('Bearer ', '');
    const out = await mem.handle({ op, token, body: opts.body ? JSON.parse(opts.body) : undefined });
    return { status: out.status, json: async () => out.body };
  };
  const mc = createMemoryClient({ storage: st, fetchImpl: clientFetch });
  assert.equal(await mc.signIn('98765 43210', '1234'), true);
  assert.equal(mc.get('name'), 'Ramesh', 'demo facts pulled on sign-in');
  assert.ok(!st.m.has('jr.pin') && ![...st.m.values()].some((v) => v.includes('1234') && !v.includes('.')), 'PIN not stored');
  mc.set('chai', 'masala chai');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal((await mem.handle({ op: 'get', token: JSON.parse(st.m.get('jr.memToken')) })).body.facts.chai, 'masala chai');
  // a second phone with the same login sees it
  const other = createMemoryClient({ storage: fakeStorage(), fetchImpl: clientFetch });
  await other.signIn('9876543210', '1234');
  assert.equal(other.get('chai'), 'masala chai');
  assert.equal(await other.forget(), true);
  assert.equal(other.get('chai'), null);
});

test('client: a hung server times out in 2 s budget and never throws; 503 -> phone only', async () => {
  const hang = () => new Promise(() => {});
  const st = fakeStorage();
  st.setItem('jr.memToken', JSON.stringify('x.y'));
  const mc = createMemoryClient({ storage: st, fetchImpl: hang, timeoutMs: 50 });
  const t0 = Date.now();
  assert.equal(mc.set('music', 'Sidhu songs'), 'Sidhu songs');
  assert.equal(mc.get('music'), 'Sidhu songs', 'local write is immediate');
  assert.deepEqual(await mc.refresh(), { music: 'Sidhu songs' });
  assert.equal(await mc.signIn('9812345610', '4321'), false);
  assert.equal(await mc.forget(), false);
  assert.ok(Date.now() - t0 < 1000);
  const throws = createMemoryClient({ storage: fakeStorage(), fetchImpl: () => { throw new Error('offline'); } });
  assert.equal(await throws.signIn('9812345610', '4321'), false);
  let calls = 0;
  const off = createMemoryClient({ storage: fakeStorage(), fetchImpl: async () => { calls++; return { status: 503, json: async () => ({ configured: false }) }; } });
  assert.equal(await off.signIn('9812345610', '4321'), false);
  await off.signIn('9812345610', '4321');
  assert.equal(calls, 1, 'after a 503 the client stops calling for this visit');
});

test('client: a failing Mem0 never throws into a check-in (sync get/set with rejecting fetch)', async () => {
  const st = fakeStorage();
  st.setItem('jr.memToken', JSON.stringify('x.y'));
  const unhandled = [];
  const onRej = (e) => unhandled.push(e);
  process.on('unhandledRejection', onRej);
  const mc = createMemoryClient({ storage: st, fetchImpl: async () => { throw new Error('mem0 down'); } });
  const checkIn = () => { mc.set('dhaba', 'Highway King'); return mc.get('dhaba'); };
  assert.equal(checkIn(), 'Highway King');
  const broken = createMemoryClient({ storage: { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } }, fetchImpl: async () => { throw new Error('x'); } });
  assert.equal(broken.set('name', 'Ramesh'), 'Ramesh');
  assert.equal(broken.get('name'), 'Ramesh');
  await new Promise((r) => setTimeout(r, 20));
  process.off('unhandledRejection', onRej);
  assert.deepEqual(unhandled, []);
  assert.ok(JSON.parse(st.getItem('jr.memDirty')).includes('dhaba'), 'kept for the next sync');
});

test('no key-like strings, Mem0 key name or secret name in public/; memory-client is in the SW shell', () => {
  const root = fileURLToPath(new URL('../public', import.meta.url));
  const files = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = path.join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(js|json|html|css|txt|md)$/.test(n)) files.push(p); } };
  walk(root);
  for (const f of files) {
    const s = readFileSync(f, 'utf8');
    assert.ok(!/MEM0_API_KEY|MEMORY_ID_SECRET|api\.mem0\.ai/.test(s), f);
    assert.ok(!/\bm0-[A-Za-z0-9]{16,}/.test(s), `${f} has a Mem0-like key`);
  }
  assert.match(readFileSync(path.join(root, 'sw.js'), 'utf8'), /'\/memory-client\.js'/);
});

test('consent copy: 4 languages, same keys, names Mem0, no banned words', () => {
  const lines = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url), 'utf8'));
  const keys = Object.keys(lines.memory.en).sort();
  const banned = ['c2FmZQ==', 'ZHJvd3M=', 'ZmF0aWd1ZQ==', 'YWxjb2hvbA==', 'ZGl6eg==', 'c2FhdGhp', 'aHVtc2FmYXI=', 'Y28tZHJpdmVy'].map((x) => Buffer.from(x, 'base64').toString());
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) {
    assert.deepEqual(Object.keys(lines.memory[l]).sort(), keys, l);
    assert.match(lines.memory[l].consent, /Mem0/);
    assert.ok(lines.memory[l].consent.includes(lines.memory[l].forget), `${l}: consent names the Forget button`);
    const all = JSON.stringify(lines.memory[l]).toLowerCase();
    for (const w of banned) assert.ok(!all.includes(w), `${l}: ${w}`);
  }
});

test('demo sign-in replaces a stale demo name left in the account (e.g. an older demo driver)', async () => {
  const m = fakeMem0();
  const mem = createMemory({ env: ENV, fetchImpl: m.fetchImpl });
  const first = await mem.handle({ op: 'session', body: { phone: '9876543210', pin: '1234' } });
  const tok = first.body.token;
  await mem.handle({ op: 'put', token: tok, body: { slot: 'name', value: 'Mohan' } });
  await mem.handle({ op: 'put', token: tok, body: { slot: 'chai', value: 'masala chai' } });
  const again = await mem.handle({ op: 'session', body: { phone: '9876543210', pin: '1234' } });
  const f = (await mem.handle({ op: 'get', token: again.body.token })).body.facts;
  assert.equal(f.name, 'Ramesh');
  assert.equal(f.family, 'Sunita');
  assert.equal(f.chai, 'masala chai', 'non-name facts he told Tara are kept');
});
