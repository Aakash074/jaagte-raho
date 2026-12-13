// The account database: lib/db.js (Neon SQL over HTTP), db/001_init.sql, lib/dbapi.js (/api/db),
// public/lib/dbsync.js (the write queue). Neon is faked in memory (tests/fake-neon.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import crypto from 'node:crypto';
import { createDb, endpointOf, splitSql, toRows, dbConfigured } from '../lib/db.js';
import { createDbApi, driverId, verifyPin, Q, SAMPLE_FLEET, MAX_TRIES, LOCK_MS, schemaSql } from '../lib/dbapi.js';
import { migrate } from '../scripts/migrate.mjs';
import { createDbSync, tripRecord, baselineRecord, QUEUE_KEY } from '../public/lib/dbsync.js';
import { createServer } from '../server.js';
import { createFakeNeon } from './fake-neon.mjs';

const CS = 'postgres://tester:not-a-secret@ep-test-123456-pooler.us-east-2.aws.neon.example/neondb?sslmode=require';
const SECRET = 'test-secret-0123456789abcdef'; // gitleaks:allow (fake test value)
const ENV = { DB_ENABLED: '1', DATABASE_URL: CS, MEMORY_ID_SECRET: SECRET };
const ROOT = new URL('..', import.meta.url).pathname;

function setup({ env = ENV, clock = { t: Date.UTC(2026, 11, 13, 20, 0) } } = {}) {
  const neon = createFakeNeon({ connectionString: CS });
  const api = createDbApi({ env, fetchImpl: neon.fetchImpl, now: () => clock.t, perMin: 1000, authPerMin: 1000 });
  let cookie = '';
  const call = async (op, body, ip = '10.0.0.1') => {
    const out = await api.handle({ op, cookie, body, ip });
    if (out.cookie) cookie = /Max-Age=0/.test(out.cookie) ? '' : out.cookie.split(';')[0].split('=').slice(1).join('=');
    return out;
  };
  return { neon, api, call, clock, cookie: () => cookie, setCookie: (c) => { cookie = c; } };
}
const memStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };

// ---------------------------------------------------------------- lib/db.js: the wire protocol
test('db: endpoint is https://api.<host minus first label>/sql, as in Neon\'s driver', () => {
  assert.equal(endpointOf(CS), 'https://api.us-east-2.aws.neon.example/sql');
  assert.equal(endpointOf('postgresql://a:b@ep-x.eu-central-1.aws.neon.tech/db'), 'https://api.eu-central-1.aws.neon.tech/sql');
  assert.equal(endpointOf('mysql://a@b.c/d'), null);
  assert.equal(endpointOf('not a url'), null);
  assert.equal(dbConfigured({}), false);
  assert.equal(dbConfigured({ POSTGRES_URL: CS }), true);
});

test('db: sends Neon headers + {query, params}; parses text rows; errors never carry the connection string', async () => {
  let seen;
  const fetchImpl = async (url, o) => { seen = { url, ...o }; return { ok: true, status: 200, json: async () => ({ fields: [{ name: 'n', dataTypeID: 23 }, { name: 'b', dataTypeID: 16 }, { name: 's', dataTypeID: 25 }], rows: [['7', 't', 'x'], [null, 'f', null]] }) }; };
  const db = createDb({ env: { DATABASE_URL: CS }, fetchImpl });
  const rows = await db.query('SELECT $1', [5]);
  assert.deepEqual(rows, [{ n: 7, b: true, s: 'x' }, { n: null, b: false, s: null }]);
  assert.equal(seen.method, 'POST');
  assert.equal(seen.headers['Neon-Connection-String'], CS);
  assert.equal(seen.headers['Neon-Raw-Text-Output'], 'true');
  assert.equal(seen.headers['Neon-Array-Mode'], 'true');
  assert.deepEqual(JSON.parse(seen.body), { query: 'SELECT $1', params: ['5'] });
  const failing = createDb({ env: { DATABASE_URL: CS }, fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({ message: CS }) }) });
  await assert.rejects(failing.query('SELECT 1'), (e) => e.message === 'db' && !String(e.stack).includes('not-a-secret'));
  const down = createDb({ env: { DATABASE_URL: CS }, fetchImpl: async () => { throw new Error(CS); } });
  await assert.rejects(down.query('SELECT 1'), (e) => e.message === 'db');
  assert.deepEqual(toRows({}), []);
});

// ---------------------------------------------------------------- migration
test('migration: db/001_init.sql parses into idempotent statements for all 6 tables, no audio/transcript columns', async () => {
  const sql = schemaSql();
  const st = splitSql(sql);
  assert.ok(st.length >= 8);
  for (const s of st) {
    assert.match(s, /^CREATE (TABLE|INDEX) IF NOT EXISTS \w+/, s.slice(0, 60));
    assert.equal((s.match(/\(/g) || []).length, (s.match(/\)/g) || []).length, 'balanced parentheses');
    assert.ok(!/'[^']*;/.test(s));
  }
  for (const name of ['drivers', 'fleets', 'fleet_drivers', 'trips', 'alerts', 'baselines']) assert.ok(st.some((s) => s.startsWith(`CREATE TABLE IF NOT EXISTS ${name} (`)), name);
  assert.doesNotMatch(sql.replace(/^--.*$/gm, ''), /audio|transcript|words|phone/i);
  for (const col of ['pin_hash', 'contact_name', 'checkins', 'ambers', 'alarms', 'stops', 'sms_status', 'hour_bucket', 'latency_ms_median', 'pace', 'loudness']) assert.match(sql, new RegExp(`\\b${col}\\b`));
  // runs through lib/db.js as one batch, twice (idempotent)
  const neon = createFakeNeon({ connectionString: CS });
  assert.deepEqual(await migrate({ env: { DATABASE_URL: CS }, fetchImpl: neon.fetchImpl }), { ok: true, statements: st.length });
  assert.equal((await migrate({ env: { DATABASE_URL: CS }, fetchImpl: neon.fetchImpl })).ok, true);
  assert.deepEqual([...neon.created].filter((x) => !x.includes('_driver_') && !x.endsWith('_at') && !x.endsWith('_started')).sort(), ['alerts', 'baselines', 'drivers', 'fleet_drivers', 'fleets', 'trips']);
  assert.equal((await migrate({ env: {} })).ok, false);
});

// ---------------------------------------------------------------- off by default
test('api: 503 {configured:false} without DB_ENABLED=1, a connection string, or the secret', async () => {
  for (const env of [{}, { DATABASE_URL: CS, MEMORY_ID_SECRET: SECRET }, { DB_ENABLED: '1', MEMORY_ID_SECRET: SECRET }, { DB_ENABLED: '1', DATABASE_URL: CS, MEMORY_ID_SECRET: 'short' }]) {
    const { call, neon } = setup({ env });
    for (const op of ['status', 'signin', 'signup', 'trip', 'fleet', 'forget']) assert.deepEqual(await call(op, { phone: '9876543210', pin: '1234' }), { status: 503, body: { configured: false } });
    assert.equal(neon.calls.length, 0);
  }
});

// ---------------------------------------------------------------- auth
test('auth: sign-up stores a scrypt hash under HMAC(secret, phone), never the PIN or the number; cookie flags', async () => {
  const { call, neon } = setup();
  const r = await call('signup', { phone: '+91 91234 56789', pin: '4821', name: 'Sunil', lang: 'hi' });
  assert.equal(r.status, 201);
  assert.match(r.cookie, /^jr_db=[^;]+; Path=\/api\/db; HttpOnly; Secure; SameSite=Lax; Max-Age=43200$/);
  const id = crypto.createHmac('sha256', SECRET).update('driver:9123456789').digest('hex');
  assert.equal(driverId(SECRET, '9123456789'), id);
  const row = neon.tables.drivers.get(id);
  assert.ok(row, 'row keyed by the HMAC id');
  assert.match(row.pin_hash, /^scrypt\$16384\$8\$1\$[\w-]{22}\$[\w-]{43}$/);
  assert.ok(!row.pin_hash.includes('4821'));
  assert.equal(await verifyPin('4821', row.pin_hash), true);
  assert.equal(await verifyPin('4822', row.pin_hash), false);
  const dump = JSON.stringify([...neon.tables.drivers.values()]) + neon.calls.map((c) => c.body).join('');
  assert.ok(!dump.includes('9123456789') && !dump.includes('"4821"'), 'number and PIN never reach the database');
  assert.equal((await call('signup', { phone: '9123456789', pin: '1111' })).status, 409);
  assert.equal((await call('signup', { phone: '9876543210', pin: '1111' })).status, 409, 'demo numbers are taken');
  assert.equal((await call('signup', { phone: '12345', pin: '1111' })).status, 400);
  assert.equal((await call('signup', { phone: '9123456780', pin: '12a4' })).status, 400);
  assert.equal((await call('lookup', { phone: '9123456789' })).body.known, true);
  assert.equal((await call('lookup', { phone: '9000000001' })).body.known, false);
  assert.equal((await call('signin', { phone: '9000000001', pin: '1111' })).status, 404);
});

test('auth: 5 wrong PINs lock the account (even the right PIN), the lock ends, a good sign-in resets', async () => {
  const s = setup();
  await s.call('signup', { phone: '9123456789', pin: '4821' });
  for (let i = 1; i < MAX_TRIES; i++) {
    const r = await s.call('signin', { phone: '9123456789', pin: '0000' });
    assert.deepEqual(r, { status: 401, body: { error: 'wrong pin', left: MAX_TRIES - i } });
  }
  assert.deepEqual(await s.call('signin', { phone: '9123456789', pin: '0000' }), { status: 423, body: { error: 'locked', waitMs: LOCK_MS } });
  const locked = await s.call('signin', { phone: '9123456789', pin: '4821' });
  assert.equal(locked.status, 423);
  assert.ok(locked.body.waitMs > 0 && locked.body.waitMs <= LOCK_MS);
  s.clock.t += LOCK_MS + 1;
  const ok = await s.call('signin', { phone: '9123456789', pin: '4821' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.role, 'driver');
  assert.equal(s.neon.tables.drivers.get(driverId(SECRET, '9123456789')).fails, 0);
});

test('auth: per-IP rate limit on sign-in; session cookie required and tamper-proof', async () => {
  const neon = createFakeNeon({ connectionString: CS });
  const api = createDbApi({ env: ENV, fetchImpl: neon.fetchImpl, authPerMin: 3 });
  for (let i = 0; i < 3; i++) assert.notEqual((await api.handle({ op: 'lookup', body: { phone: '9000000001' }, ip: 'a' })).status, 429);
  assert.equal((await api.handle({ op: 'lookup', body: { phone: '9000000001' }, ip: 'a' })).status, 429);
  assert.notEqual((await api.handle({ op: 'lookup', body: { phone: '9000000001' }, ip: 'b' })).status, 429);
  const s = setup();
  assert.equal((await s.call('trip', { id: 't1' })).status, 401);
  await s.call('signup', { phone: '9123456789', pin: '4821' });
  const good = s.cookie();
  s.setCookie(good.slice(0, -2) + (good.endsWith('AA') ? 'BB' : 'AA'));
  assert.equal((await s.call('fleet')).status, 401);
  s.setCookie(good);
  assert.equal((await s.call('status')).body.signedIn, true);
});

// ---------------------------------------------------------------- trips, alerts, baseline
test('trip + alert: counts only, validated, idempotent on resend', async () => {
  const s = setup();
  await s.call('signup', { phone: '9123456789', pin: '4821' });
  const t0 = s.clock.t - 6 * 3_600_000;
  const trip = { id: 'trip-1', startedAt: t0, endedAt: s.clock.t, checkins: 12, ambers: 2, alarms: 1, stops: 2 };
  assert.equal((await s.call('trip', trip)).status, 200);
  assert.equal((await s.call('trip', trip)).status, 200);
  assert.equal(s.neon.tables.trips.size, 1);
  assert.deepEqual(Object.keys([...s.neon.tables.trips.values()][0]).sort(), ['alarms', 'ambers', 'checkins', 'driver_id', 'ended_at', 'id', 'sample', 'started_at', 'stops']);
  assert.equal((await s.call('trip', { ...trip, id: 'x', checkins: -1 })).status, 400);
  assert.equal((await s.call('trip', { ...trip, id: 'x', transcript: 'hello', endedAt: t0 - 1 })).status, 400);
  const alert = { id: 'trip-1-a1', tripId: 'trip-1', at: s.clock.t, level: 'missed', smsStatus: 'sending' };
  assert.equal((await s.call('alert', alert)).status, 200);
  assert.equal((await s.call('alert', { ...alert, smsStatus: 'sent' })).status, 200);
  assert.equal(s.neon.tables.alerts.size, 1);
  assert.equal([...s.neon.tables.alerts.values()][0].sms_status, 'sent');
  assert.equal((await s.call('alert', { ...alert, level: 'DROP TABLE' })).status, 400);
});

test('baseline: PUT then GET per hour bucket, validated', async () => {
  const s = setup();
  await s.call('signup', { phone: '9123456789', pin: '4821' });
  assert.deepEqual((await s.call('baseline-get')).body, { buckets: [] });
  assert.equal((await s.call('baseline-put', { buckets: [{ hour: 2, latencyMs: 1820.4, pace: 2.2, loudness: 61, n: 9 }, { hour: 23, latencyMs: 1500, pace: null, loudness: null, n: 3 }] })).status, 200);
  assert.equal((await s.call('baseline-put', { buckets: [{ hour: 2, latencyMs: 1700, pace: 2.0, loudness: 60, n: 12 }] })).status, 200);
  assert.deepEqual((await s.call('baseline-get')).body.buckets, [{ hour: 2, latencyMs: 1700, pace: 2, loudness: 60, n: 12 }, { hour: 23, latencyMs: 1500, pace: null, loudness: null, n: 3 }]);
  assert.equal((await s.call('baseline-put', { buckets: [{ hour: 24, n: 1 }] })).status, 400);
  assert.equal((await s.call('baseline-put', { buckets: [] })).status, 400);
});

// ---------------------------------------------------------------- fleet
test('fleet: demo owner sees the seeded SAMPLE fleet; real trips show up; drivers get 403', async () => {
  const s = setup();
  const r = await s.call('signin', { phone: '98765 00000', pin: '1234' });
  assert.equal(r.status, 200);
  assert.equal(r.body.role, 'fleet');
  const f = await s.call('fleet');
  assert.equal(f.status, 200);
  assert.equal(f.body.fleet, 'Shree Ganesh Transport');
  assert.equal(f.body.sample, true);
  assert.deepEqual(f.body.drivers.map((d) => d.name).sort(), ['Gurpreet Singh', 'Manjunath Gowda', 'Ramesh Yadav', 'Senthil Kumar']);
  assert.ok(f.body.drivers.every((d) => d.sample && d.nights >= 3 && d.hours > 0));
  assert.equal(f.body.drivers[0].name, 'Manjunath Gowda', 'most alarms first');
  // Ramesh (the demo driver) drives a real trip: it lands in his row
  const rm = await s.api.handle({ op: 'signin', body: { phone: '9876543210', pin: '1234' }, ip: 'x' });
  const rc = rm.cookie.split(';')[0].slice('jr_db='.length);
  assert.equal((await s.api.handle({ op: 'fleet', cookie: rc, ip: 'x' })).status, 403);
  assert.equal((await s.api.handle({ op: 'trip', cookie: rc, ip: 'x', body: { id: 'real-1', startedAt: s.clock.t - 3_600_000, endedAt: s.clock.t, checkins: 5, ambers: 0, alarms: 0, stops: 0 } })).status, 200);
  const ram = (await s.call('fleet')).body.drivers.find((x) => x.name === 'Ramesh Yadav');
  assert.equal(ram.sample, false, 'a row with a real trip is not all-sample');
  assert.equal(ram.nights, 5);
  assert.ok(s.neon.tables.fleets.get(SAMPLE_FLEET.id).sample);
});

// ---------------------------------------------------------------- forget
test('forget: DELETE removes his account, trips, alerts, baselines and fleet links; cookie cleared', async () => {
  const s = setup();
  await s.call('signup', { phone: '9123456789', pin: '4821' });
  const id = driverId(SECRET, '9123456789');
  await s.call('trip', { id: 't', startedAt: s.clock.t - 1000, endedAt: s.clock.t, checkins: 1, ambers: 0, alarms: 0, stops: 0 });
  await s.call('alert', { id: 'a', tripId: 't', at: s.clock.t, level: 'missed', smsStatus: 'sent' });
  await s.call('baseline-put', { buckets: [{ hour: 1, latencyMs: 1000, pace: 2, loudness: 50, n: 2 }] });
  s.neon.tables.fleet_drivers.push({ fleet_id: 'f', driver_id: id, label: null });
  // someone else's rows stay
  const o = await s.api.handle({ op: 'signup', body: { phone: '9111111111', pin: '1111' }, ip: 'y' });
  await s.api.handle({ op: 'trip', cookie: o.cookie.split(';')[0].slice(6), ip: 'y', body: { id: 't', startedAt: s.clock.t - 1000, endedAt: s.clock.t, checkins: 1, ambers: 0, alarms: 0, stops: 0 } });
  const r = await s.call('forget');
  assert.equal(r.status, 200);
  assert.match(r.cookie, /Max-Age=0/);
  const mine = (v) => v.driver_id === id || v.id === id;
  for (const k of ['drivers', 'trips', 'alerts', 'baselines']) assert.equal([...s.neon.tables[k].values()].filter(mine).length, 0, k);
  assert.equal(s.neon.tables.fleet_drivers.filter(mine).length, 0);
  assert.equal(s.neon.tables.drivers.size, 1, 'the other driver stays');
  assert.equal(s.neon.tables.trips.size, 1);
  assert.equal((await s.call('trip', { id: 'z' })).status, 401, 'signed out after forget');
  assert.deepEqual(Q.forget.map((q) => q.split(' ')[2]), ['alerts', 'trips', 'baselines', 'fleet_drivers', 'fleets', 'drivers']);
});

// ---------------------------------------------------------------- admin: migrate / seed / selftest
test('admin ops: 404 without MIGRATE_TOKEN, 403 on a wrong token, migrate + seed + selftest with the right one (pass/fail only)', async () => {
  const neon = createFakeNeon({ connectionString: CS });
  const off = createDbApi({ env: ENV, fetchImpl: neon.fetchImpl });
  assert.equal((await off.handle({ op: 'migrate', adminToken: 'anything' })).status, 404);
  const env = { ...ENV, MIGRATE_TOKEN: 'mt-0123456789abcdef' }; // gitleaks:allow (fake test value)
  const api = createDbApi({ env, fetchImpl: neon.fetchImpl });
  assert.equal((await api.handle({ op: 'migrate', adminToken: 'mt-0123456789abcdeX' })).status, 403); // gitleaks:allow (fake test value)
  assert.equal((await api.handle({ op: 'migrate', adminToken: '' })).status, 403);
  const m = await api.handle({ op: 'migrate', adminToken: env.MIGRATE_TOKEN });
  assert.equal(m.status, 200);
  assert.equal(neon.created.has('baselines'), true);
  assert.equal((await api.handle({ op: 'seed-sample', adminToken: env.MIGRATE_TOKEN })).status, 200);
  assert.equal(neon.tables.fleets.get(SAMPLE_FLEET.id).name, 'Shree Ganesh Transport');
  const before = neon.tables.drivers.size;
  const t = await api.handle({ op: 'selftest', adminToken: env.MIGRATE_TOKEN });
  assert.equal(t.status, 200, JSON.stringify(t.body));
  assert.equal(t.body.ok, true);
  assert.ok(Object.values(t.body.steps).every((v) => v === 'pass'));
  assert.deepEqual(Object.keys(t.body), ['ok', 'steps']);
  assert.equal(neon.tables.drivers.size, before, 'selftest leaves nothing behind');
  neon.setMode('down');
  const t2 = await createDbApi({ env, fetchImpl: neon.fetchImpl }).handle({ op: 'selftest', adminToken: env.MIGRATE_TOKEN });
  assert.equal(t2.body.ok, false);
  // admin ops work before DB_ENABLED=1 (migrate first, then turn it on)
  const pre = createDbApi({ env: { DATABASE_URL: CS, MIGRATE_TOKEN: env.MIGRATE_TOKEN }, fetchImpl: createFakeNeon({ connectionString: CS }).fetchImpl });
  assert.equal((await pre.handle({ op: 'migrate', adminToken: env.MIGRATE_TOKEN })).status, 200);
});

// ---------------------------------------------------------------- the client queue
function clientWith(neonApi, { online = { v: true } } = {}) {
  // a fetch that routes /api/db/* into the api (the browser's cookie jar, simplified)
  let jar = '';
  const fetchImpl = async (path, o = {}) => {
    if (!online.v) throw new TypeError('offline');
    const seg = path.replace('/api/db/', '');
    const op = { status: 'status', lookup: 'lookup', signin: 'signin', signup: 'signup', signout: 'signout', trip: 'trip', alert: 'alert', fleet: 'fleet', me: 'forget' }[seg] || (seg === 'baseline' ? (o.method === 'PUT' ? 'baseline-put' : 'baseline-get') : 'bad');
    const out = await neonApi.handle({ op, cookie: jar, body: o.body ? JSON.parse(o.body) : undefined, ip: 'c' });
    if (out.cookie) jar = /Max-Age=0/.test(out.cookie) ? '' : out.cookie.split(';')[0].slice(6);
    return { status: out.status, json: async () => out.body };
  };
  return fetchImpl;
}
const flushTimers = () => new Promise((r) => setTimeout(r, 5));

test('queue: offline -> kept in storage; back online -> synced once; duplicates are idempotent', async () => {
  const s = setup();
  const online = { v: true };
  const storage = memStorage();
  const sync = createDbSync({ storage, fetchImpl: clientWith(s.api, { online }) });
  assert.equal(await sync.status(), true);
  assert.deepEqual(await sync.signUp('9123456789', '4821'), { ok: true, role: 'driver', name: null, demo: false });
  online.v = false;
  const summary = { v: 1, id: 'trip-9', start: s.clock.t - 7_200_000, end: s.clock.t, base: 1700, pts: [[10, 1500, 0, 's', 4, 0], [600, 1800, 1, 'a', 0, 5], [1200, null, 3, 'r', 2, 9]], alarms: 1, stops: [900] };
  assert.deepEqual(tripRecord(summary), { id: 'trip-9', startedAt: summary.start, endedAt: summary.end, checkins: 2, ambers: 1, alarms: 1, stops: 1 });
  sync.enqueue('trip', tripRecord(summary));
  sync.enqueue('trip', tripRecord(summary)); // same trip twice
  sync.enqueue('alert', { id: 'trip-9-a1', tripId: 'trip-9', at: s.clock.t, level: 'missed', smsStatus: 'offline' });
  sync.enqueue('alert', { id: 'trip-9-a1', tripId: 'trip-9', at: s.clock.t, level: 'missed', smsStatus: 'sent' }); // a retry with the same id
  sync.enqueue('baseline', baselineRecord(summary));
  await flushTimers();
  assert.equal(sync.queue().length, 3);
  assert.equal(JSON.parse(storage.getItem(QUEUE_KEY)).length, 3, 'survives a reload (localStorage)');
  assert.equal(s.neon.tables.trips.size, 0);
  // a new page load reads the same queue
  online.v = true;
  const sync2 = createDbSync({ storage, fetchImpl: clientWith(s.api, { online }) });
  // the cookie lives in the first client's jar: sign in again on the second, then flush
  await sync2.signIn('9123456789', '4821');
  await flushTimers();
  assert.equal(await sync2.flush(), 0, 'already flushed by the sign-in');
  assert.equal(sync2.queue().length, 0);
  assert.equal(s.neon.tables.trips.size, 1);
  assert.equal(s.neon.tables.alerts.size, 1);
  assert.equal([...s.neon.tables.alerts.values()][0].sms_status, 'sent');
  assert.equal(s.neon.tables.baselines.size, 1);
  // resending after a lost answer: still one row
  sync2.enqueue('trip', tripRecord(summary));
  await flushTimers(); await sync2.flush();
  assert.equal(s.neon.tables.trips.size, 1);
});

test('queue: enqueue is synchronous and never throws, even with storage off and the server hanging', async () => {
  const hang = () => new Promise(() => {});
  const broken = { getItem() { throw new Error('off'); }, setItem() { throw new Error('off'); }, removeItem() { throw new Error('off'); } };
  const sync = createDbSync({ storage: broken, fetchImpl: hang, timeoutMs: 50 });
  const t0 = performance.now();
  for (let i = 0; i < 100; i++) assert.equal(sync.enqueue('alert', { id: `a${i}`, at: Date.now(), level: 'missed' }), true);
  assert.ok(performance.now() - t0 < 500, 'enqueue does no network work');
  assert.equal(sync.enqueue('nope', {}), false);
  assert.equal(sync.queue().length, 100, 'kept in memory for this visit');
  assert.equal(await sync.signIn('9123456789', '4821'), null, 'unreachable -> null: the caller signs in on the phone');
  // 503 once -> phone only for the visit; nothing is dropped
  const s503 = createDbSync({ storage: memStorage(), fetchImpl: async () => ({ status: 503, json: async () => ({ configured: false }) }) });
  assert.equal(await s503.status(), false);
  assert.equal(await s503.signIn('9123456789', '4821'), null);
  assert.equal(s503.isOff(), true);
});

test('queue: 5xx keeps the item for later, 401 waits for the next sign-in, 400 is dropped', async () => {
  const storage = memStorage();
  storage.setItem('jr.dbSigned', 'true');
  let status = 500;
  const sync = createDbSync({ storage, fetchImpl: async () => ({ status, json: async () => ({}) }), schedule: () => {} });
  sync.enqueue('trip', { id: 't1' });
  assert.equal(await sync.flush(), 0); assert.equal(sync.queue().length, 1);
  status = 401; await sync.flush(); assert.equal(sync.queue().length, 1); assert.equal(sync.signed(), false);
  storage.setItem('jr.dbSigned', 'true');
  status = 400; await sync.flush(); assert.equal(sync.queue().length, 0);
});

// ---------------------------------------------------------------- the database down
test('db down: sign-in falls back to the phone, the queue holds, and /api/alert still answers at once', async () => {
  const neon = createFakeNeon({ connectionString: CS });
  neon.setMode('down');
  const server = createServer({ env: { ...ENV }, fetchImpl: neon.fetchImpl });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const st = await fetch(`${base}/api/db/status`).then((r) => r.json());
    assert.equal(st.configured, true);
    const si = await fetch(`${base}/api/db/signin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: '9876543210', pin: '1234' }) });
    assert.equal(si.status, 502);
    assert.deepEqual(await si.json(), { error: 'database unavailable' });
    const sync = createDbSync({ storage: memStorage(), fetchImpl: (p, o) => fetch(base + p, o) });
    assert.equal(await sync.signIn('9876543210', '1234'), null, 'null -> public/auth.js signs in on the phone');
    neon.setMode('hang');
    const t0 = Date.now();
    const a = await fetch(`${base}/api/alert`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ alertId: 'x-a1', tripId: 'x', name: 'Ramesh', contact: '9876543210', reason: 'no-answer', demo: true, time: Date.now() }) });
    assert.equal(a.status, 200);
    assert.ok(Date.now() - t0 < 1000, 'the SMS path does not touch the database');
  } finally { server.close(); }
});

test('db down: the check-in / alarm / SMS path never awaits the database (source check)', () => {
  const app = readFileSync(join(ROOT, 'public/app.js'), 'utf8');
  const trips = readFileSync(join(ROOT, 'public/trips.js'), 'utf8');
  assert.match(app, /^import \{ queueAlert \} from '\.\/db-client\.js';$/m);
  assert.doesNotMatch(app, /await\s+queueAlert|queueAlert\([^)]*\)\s*\.then|dbSync/);
  const esc = app.slice(app.indexOf('async function escalate('), app.indexOf('function renderEsc('));
  assert.ok(esc.indexOf('queueAlert(') > esc.indexOf('renderEsc();'), 'queued after the alarm UI is updated');
  assert.doesNotMatch(trips, /await\s+queueTrip/);
  for (const f of ['lib/levels.js', 'lib/ladder.js', 'lib/schedule.js', 'lib/sms.js', 'lib/scoring.js']) assert.doesNotMatch(readFileSync(join(ROOT, 'public', f), 'utf8'), /api\/db|dbsync|db-client/, f);
  const client = readFileSync(join(ROOT, 'public/db-client.js'), 'utf8');
  assert.match(client, /export function queueAlert\(a\) \{ try \{/);
});

// ---------------------------------------------------------------- server.js route + bundle
test('server.js: /api/db/* routes, Set-Cookie on sign-in, the fleet with that cookie', async () => {
  const neon = createFakeNeon({ connectionString: CS });
  const server = createServer({ env: { ...ENV }, fetchImpl: neon.fetchImpl });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const r = await fetch(`${base}/api/db/signin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: '9876500000', pin: '1234' }) });
    assert.equal(r.status, 200);
    const set = r.headers.get('set-cookie');
    assert.match(set, /HttpOnly; Secure; SameSite=Lax/);
    const f = await fetch(`${base}/api/db?op=fleet`, { headers: { cookie: set.split(';')[0] } });
    assert.equal((await f.json()).drivers.length, 4);
    assert.equal((await fetch(`${base}/api/db/fleet`, { method: 'POST' })).status, 405);
    assert.equal((await fetch(`${base}/api/db/migrate`, { method: 'POST' })).status, 404);
    const off = createServer({ env: {} });
    await new Promise((res) => off.listen(0, '127.0.0.1', res));
    try { assert.deepEqual(await fetch(`http://127.0.0.1:${off.address().port}/api/db/status`).then((x) => x.json()), { configured: false }); } finally { off.close(); }
  } finally { server.close(); }
});

test('bundle: no connection strings or DB env names anywhere in public/', () => {
  const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const files = walk(join(ROOT, 'public')).filter((p) => /\.(js|json|html|css|webmanifest|txt|svg)$/.test(p));
  assert.ok(files.length > 30);
  for (const p of files) {
    const s = readFileSync(p, 'utf8');
    assert.doesNotMatch(s, /DATABASE_URL|POSTGRES_URL|PGPASSWORD|DB_ID_SECRET|MIGRATE_TOKEN|MEMORY_ID_SECRET|Neon-Connection-String|postgres(ql)?:\/\/|\.neon\.tech/i, p);
  }
  const api = readFileSync(join(ROOT, 'api/db.js'), 'utf8') + readFileSync(join(ROOT, 'lib/dbapi.js'), 'utf8') + readFileSync(join(ROOT, 'lib/db.js'), 'utf8');
  assert.doesNotMatch(api, /console\./, 'nothing is logged');
});
