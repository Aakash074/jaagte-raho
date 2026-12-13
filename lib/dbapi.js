// /api/db: accounts, trip counts, alerts, usual timings and the fleet view, kept in Postgres (Neon).
// Same logic for server.js and api/db.js. Zero dependencies (lib/db.js speaks Neon's HTTP protocol).
//
// Privacy by construction:
// - The phone number is never stored. drivers.id = HMAC-SHA256(secret, phone), hex.
//   secret = env.DB_ID_SECRET, else env.MEMORY_ID_SECRET (>= 16 chars).
// - The PIN is never stored: scrypt (node:crypto, N=16384 r=8 p=1, 16-byte random salt).
// - Trips and alerts are counts, times and levels only. No audio, no words.
// - Sign-in sets one signed session cookie (HttpOnly, Secure, SameSite=Lax, 12 h) naming the hashed id.
// - Every error is a fixed string. Nothing is logged here.
// Without DATABASE_URL / POSTGRES_URL (or without the secret) every route answers 503 {configured:false}
// and the app works on the phone only, exactly as before.
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createDb, dbConfigured, splitSql } from './db.js';
import { createLimiter } from './sarvam.js';
import { normalizePhone, validPin } from './memory.js';

export const COOKIE = 'jr_db';
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const MAX_TRIES = 5;
export const LOCK_MS = 5 * 60 * 1000;
export const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };
export const LANGS = ['en', 'hi', 'pa', 'ta', 'kn'];

// Fictional demo numbers (98765 series, PIN 1234 shown on screen). The fleet is SAMPLE data.
export const DEMO_PIN = '1234';
export const DEMO_DRIVER = '9876543210';
export const DEMO_OWNER = '9876500000';
export const SAMPLE_FLEET = { id: 'sample-shree-ganesh', name: 'Shree Ganesh Transport' };
// [id, name, nights of the last 7 with a trip, alarms per night, ambers per night]
export const SAMPLE_DRIVERS = [
  [null, 'Ramesh Yadav', [1, 2, 4, 6], [0, 1, 0, 0], [1, 2, 0, 1]],
  ['sample-gurpreet', 'Gurpreet Singh', [1, 3, 5], [0, 0, 1], [0, 1, 2]],
  ['sample-senthil', 'Senthil Kumar', [2, 3, 4, 5, 6], [0, 0, 0, 0, 0], [0, 1, 0, 0, 1]],
  ['sample-manjunath', 'Manjunath Gowda', [1, 2, 3], [1, 0, 2], [2, 1, 3]],
];

const secretOf = (env) => String(env.DB_ID_SECRET || env.MEMORY_ID_SECRET || '').trim();
// live only with DB_ENABLED=1, a connection string and the id secret; otherwise 503 and the phone-only app
export const apiConfigured = (env = process.env) => String(env.DB_ENABLED || '').trim() === '1' && dbConfigured(env) && secretOf(env).length >= 16;
const migrateTokenOf = (env) => String(env.MIGRATE_TOKEN || '').trim();
export function tokenMatches(env, given) {
  const want = migrateTokenOf(env);
  if (want.length < 16 || typeof given !== 'string' || !given) return false;
  const a = crypto.createHash('sha256').update(want).digest();
  const b = crypto.createHash('sha256').update(given).digest();
  return crypto.timingSafeEqual(a, b);
}
export const schemaSql = () => readFileSync(new URL('../db/001_init.sql', import.meta.url), 'utf8');

const hmac = (secret, msg) => crypto.createHmac('sha256', secret).update(msg).digest();
export const driverId = (secret, phone) => hmac(secret, `driver:${phone}`).toString('hex');

// ---------------------------------------------------------------- PIN: scrypt
const scryptAsync = (pin, salt, { N, r, p, keylen } = SCRYPT) => new Promise((resolve, reject) =>
  crypto.scrypt(String(pin), salt, keylen, { N, r, p, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? reject(e) : resolve(k))));
export async function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  const k = await scryptAsync(pin, salt);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64url')}$${k.toString('base64url')}`;
}
export async function verifyPin(pin, stored) {
  const [alg, N, r, p, salt, hash] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  try {
    const want = Buffer.from(hash, 'base64url');
    const got = await scryptAsync(pin, Buffer.from(salt, 'base64url'), { N: +N, r: +r, p: +p, keylen: want.length });
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  } catch { return false; }
}

// ---------------------------------------------------------------- session cookie
const b64 = (b) => Buffer.from(b).toString('base64url');
export function signSession(secret, id, role, now = Date.now()) {
  const payload = b64(JSON.stringify({ d: id, r: role, e: now + SESSION_TTL_MS }));
  return `${payload}.${b64(hmac(secret, `dbs:${payload}`))}`;
}
export function verifySession(secret, tok, now = Date.now()) {
  if (typeof tok !== 'string' || tok.length > 400 || !secret) return null;
  const [payload, sig, extra] = tok.split('.');
  if (!payload || !sig || extra !== undefined) return null;
  const want = hmac(secret, `dbs:${payload}`);
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  try {
    const { d, r, e } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof d !== 'string' || !/^[a-z0-9-]{8,64}$/.test(d) || !['driver', 'fleet'].includes(r) || typeof e !== 'number' || e <= now) return null;
    return { id: d, role: r };
  } catch { return null; }
}
export function cookieOf(req) {
  const raw = String(req?.headers?.cookie || '');
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return '';
}
const setCookie = (tok) => `${COOKIE}=${tok}; Path=/api/db; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}`;
const clearCookie = () => `${COOKIE}=; Path=/api/db; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

// ---------------------------------------------------------------- the only SQL this app runs
// (tests/db.test.js fakes Neon by implementing exactly these statements)
const TS = (n) => `to_timestamp($${n}::double precision / 1000)`;
export const Q = {
  driver: 'SELECT id, pin_hash, name, lang, role, sample, fails, (EXTRACT(EPOCH FROM lock_until) * 1000)::bigint AS lock_ms FROM drivers WHERE id = $1',
  addDriver: 'INSERT INTO drivers (id, pin_hash, name, lang, role, sample) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING RETURNING id',
  setFails: `UPDATE drivers SET fails = $2, lock_until = ${TS(3)} WHERE id = $1`,
  addFleet: 'INSERT INTO fleets (id, name, owner_id, sample) VALUES ($1, $2, $3, true) ON CONFLICT (id) DO UPDATE SET owner_id = EXCLUDED.owner_id',
  addFleetDriver: 'INSERT INTO fleet_drivers (fleet_id, driver_id, label) VALUES ($1, $2, $3) ON CONFLICT (fleet_id, driver_id) DO NOTHING',
  sampleTrip: `INSERT INTO trips (id, driver_id, started_at, ended_at, checkins, ambers, alarms, stops, sample) VALUES ($1, $2, ${TS(3)}, ${TS(4)}, $5, $6, $7, $8, true) ON CONFLICT (id) DO UPDATE SET started_at = EXCLUDED.started_at, ended_at = EXCLUDED.ended_at`,
  addTrip: `INSERT INTO trips (id, driver_id, started_at, ended_at, checkins, ambers, alarms, stops) VALUES ($1, $2, ${TS(3)}, ${TS(4)}, $5, $6, $7, $8) ON CONFLICT (id) DO NOTHING`,
  addAlert: `INSERT INTO alerts (id, driver_id, trip_id, at, level, sms_status) VALUES ($1, $2, $3, ${TS(4)}, $5, $6) ON CONFLICT (id) DO UPDATE SET sms_status = EXCLUDED.sms_status`,
  baseline: 'SELECT hour_bucket, latency_ms_median, pace, loudness, n FROM baselines WHERE driver_id = $1 ORDER BY hour_bucket',
  putBaseline: 'INSERT INTO baselines (driver_id, hour_bucket, latency_ms_median, pace, loudness, n) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (driver_id, hour_bucket) DO UPDATE SET latency_ms_median = EXCLUDED.latency_ms_median, pace = EXCLUDED.pace, loudness = EXCLUDED.loudness, n = EXCLUDED.n',
  fleet: `SELECT d.id, COALESCE(fd.label, d.name) AS name, f.name AS fleet, f.sample AS fleet_sample, COUNT(t.id)::int AS nights, COALESCE(SUM(t.alarms), 0)::int AS alarms, COALESCE(SUM(t.ambers), 0)::int AS ambers, COALESCE(SUM(t.checkins), 0)::int AS checkins, COALESCE(SUM(EXTRACT(EPOCH FROM (t.ended_at - t.started_at))), 0)::int AS secs, COALESCE(BOOL_AND(t.sample), true) AS sample FROM fleets f JOIN fleet_drivers fd ON fd.fleet_id = f.id JOIN drivers d ON d.id = fd.driver_id LEFT JOIN trips t ON t.driver_id = d.id AND t.started_at > ${TS(2)} WHERE f.owner_id = $1 GROUP BY d.id, fd.label, d.name, f.name, f.sample ORDER BY alarms DESC, name`,
  forget: [
    'DELETE FROM alerts WHERE driver_id = $1',
    'DELETE FROM trips WHERE driver_id = $1',
    'DELETE FROM baselines WHERE driver_id = $1',
    'DELETE FROM fleet_drivers WHERE driver_id = $1',
    'DELETE FROM fleets WHERE owner_id = $1',
    'DELETE FROM drivers WHERE id = $1',
  ],
};

// ---------------------------------------------------------------- input checks (whitelists)
const ID = /^[A-Za-z0-9_.:-]{1,64}$/;
const WORD = /^[a-z][a-z-]{0,23}$/;
const PLAIN = /^[\p{L}\p{M}\p{N} .,'’-]{1,40}$/u;
const int = (x, max = 100000) => (Number.isInteger(x) && x >= 0 && x <= max ? x : null);
const num = (x, max) => (x === null || x === undefined ? null : typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= max ? x : undefined);
const MIN_TS = Date.UTC(2024, 0, 1);
const tsOk = (t, now) => Number.isFinite(t) && t >= MIN_TS && t <= now + 86_400_000;
const cleanName = (s) => (s == null || s === '' ? null : typeof s === 'string' && PLAIN.test(s.normalize('NFC').trim()) ? s.normalize('NFC').trim() : undefined);

const E = {
  off: { status: 503, body: { configured: false } },
  method: { status: 405, body: { error: 'method not allowed' } },
  bad: { status: 400, body: { error: 'invalid request' } },
  auth: { status: 401, body: { error: 'sign in again' } },
  forbidden: { status: 403, body: { error: 'not allowed' } },
  unknown: { status: 404, body: { error: 'unknown' } },
  exists: { status: 409, body: { error: 'exists' } },
  notFound: { status: 404, body: { error: 'not found' } },
  rate: { status: 429, body: { error: 'too many requests' } },
  down: { status: 502, body: { error: 'database unavailable' } },
};
// method -> op for each path segment
const ROUTES = {
  status: { GET: 'status' }, lookup: { POST: 'lookup' }, signup: { POST: 'signup' }, signin: { POST: 'signin' },
  signout: { POST: 'signout' }, trip: { POST: 'trip' }, alert: { POST: 'alert' },
  baseline: { GET: 'baseline-get', PUT: 'baseline-put' }, fleet: { GET: 'fleet' }, me: { DELETE: 'forget' },
  // one-time admin ops: header x-migrate-token must match env MIGRATE_TOKEN; off when it is unset
  migrate: { POST: 'migrate' }, 'seed-sample': { POST: 'seed-sample' }, selftest: { POST: 'selftest' },
};
export const ADMIN_OPS = new Set(['migrate', 'seed-sample', 'selftest']);
export const opOf = (seg, method) => ROUTES[seg]?.[method] || (ROUTES[seg] ? 'method' : 'bad');
export const NEEDS_BODY = new Set(['lookup', 'signup', 'signin', 'trip', 'alert', 'baseline-put']);
export const adminTokenOf = (req) => { const h = req?.headers?.['x-migrate-token']; return typeof h === 'string' ? h.slice(0, 200) : ''; };

export function createDbApi({ env = process.env, fetchImpl, now = Date.now, perMin = 60, authPerMin = 10 } = {}) {
  const db = createDb({ env, fetchImpl });
  const limit = createLimiter({ max: perMin, windowMs: 60_000, now });
  const authLimit = createLimiter({ max: authPerMin, windowMs: 60_000, now });
  const phoneLimit = createLimiter({ max: 20, windowMs: 3_600_000, now }); // PIN guessing per number
  const adminLimit = createLimiter({ max: 5, windowMs: 60_000, now });
  let seededAt = 0;

  async function seedDemo(secret) {
    if (now() - seededAt < 6 * 3_600_000) return; // once per warm instance per 6 h (keeps the sample week fresh)
    const owner = driverId(secret, DEMO_OWNER);
    const ramesh = driverId(secret, DEMO_DRIVER);
    const pinHash = await hashPin(DEMO_PIN);
    const day = 86_400_000;
    const night = (k) => { const d = new Date(now() - k * day); d.setUTCHours(16, 30, 0, 0); return d.getTime(); }; // 22:00 IST
    const list = [
      [Q.addDriver, [owner, pinHash, null, 'hi', 'fleet', true]],
      [Q.addDriver, [ramesh, pinHash, 'Ramesh', 'hi', 'driver', true]],
      [Q.addFleet, [SAMPLE_FLEET.id, SAMPLE_FLEET.name, owner]],
    ];
    for (const [sid, name, nights, alarms, ambers] of SAMPLE_DRIVERS) {
      const id = sid || ramesh;
      if (sid) list.push([Q.addDriver, [id, null, name, 'hi', 'driver', true]]);
      list.push([Q.addFleetDriver, [SAMPLE_FLEET.id, id, name]]);
      nights.forEach((k, i) => {
        const start = night(k);
        list.push([Q.sampleTrip, [`sample:${id.slice(0, 16)}:${k}`, id, start, start + (6 + (i % 3)) * 3_600_000, 14 + i * 3, ambers[i], alarms[i], 2 + (i % 2)]]);
      });
    }
    await db.batch(list);
    seededAt = now();
  }

  async function signin(input, secret) {
    const n = normalizePhone(input?.phone);
    const pin = typeof input?.pin === 'string' ? input.pin : '';
    if (!n || !validPin(pin)) return E.bad;
    if (!phoneLimit(hmac(secret, `rl:${n}`).toString('hex'))) return E.rate;
    const demo = n === DEMO_DRIVER || n === DEMO_OWNER;
    if (demo) await seedDemo(secret);
    const id = driverId(secret, n);
    const [row] = await db.query(Q.driver, [id]);
    if (!row || !row.pin_hash) return E.unknown;
    const t = now();
    if (row.lock_ms && row.lock_ms > t) return { status: 423, body: { error: 'locked', waitMs: row.lock_ms - t } };
    if (!(await verifyPin(pin, row.pin_hash))) {
      const fails = (row.fails || 0) + 1;
      if (fails >= MAX_TRIES) {
        await db.query(Q.setFails, [id, 0, t + LOCK_MS]);
        return { status: 423, body: { error: 'locked', waitMs: LOCK_MS } };
      }
      await db.query(Q.setFails, [id, fails, null]);
      return { status: 401, body: { error: 'wrong pin', left: MAX_TRIES - fails } };
    }
    if (row.fails || row.lock_ms) await db.query(Q.setFails, [id, 0, null]);
    const role = row.role === 'fleet' ? 'fleet' : 'driver';
    return { status: 200, body: { ok: true, role, name: row.name || null, ...(demo ? { demo: true } : {}) }, cookie: setCookie(signSession(secret, id, role, t)) };
  }

  async function signup(input, secret) {
    const n = normalizePhone(input?.phone);
    const pin = typeof input?.pin === 'string' ? input.pin : '';
    const name = cleanName(input?.name);
    const lang = input?.lang == null ? null : LANGS.includes(input.lang) ? input.lang : undefined;
    if (!n || !validPin(pin) || name === undefined || lang === undefined) return E.bad;
    if (n === DEMO_DRIVER || n === DEMO_OWNER) return E.exists;
    const id = driverId(secret, n);
    const out = await db.query(Q.addDriver, [id, await hashPin(pin), name, lang, 'driver', false]);
    if (!out.length) return E.exists;
    return { status: 201, body: { ok: true, role: 'driver', name }, cookie: setCookie(signSession(secret, id, 'driver', now())) };
  }

  async function trip(me, b) {
    const t = now();
    const ok = b && ID.test(b.id || '') && tsOk(b.startedAt, t) && tsOk(b.endedAt, t) && b.endedAt >= b.startedAt
      && [b.checkins, b.ambers, b.alarms, b.stops].every((x) => int(x, 10000) !== null);
    if (!ok) return E.bad;
    await db.query(Q.addTrip, [`${me.id.slice(0, 16)}:${b.id}`, me.id, b.startedAt, b.endedAt, b.checkins, b.ambers, b.alarms, b.stops]);
    return { status: 200, body: { ok: true } };
  }
  async function alert(me, b) {
    const ok = b && ID.test(b.id || '') && (b.tripId == null || ID.test(b.tripId)) && tsOk(b.at, now())
      && WORD.test(b.level || '') && (b.smsStatus == null || WORD.test(b.smsStatus));
    if (!ok) return E.bad;
    await db.query(Q.addAlert, [`${me.id.slice(0, 16)}:${b.id}`, me.id, b.tripId ? `${me.id.slice(0, 16)}:${b.tripId}` : null, b.at, b.level, b.smsStatus ?? null]);
    return { status: 200, body: { ok: true } };
  }
  async function putBaseline(me, b) {
    const list = Array.isArray(b?.buckets) ? b.buckets : null;
    if (!list || !list.length || list.length > 24) return E.bad;
    const rows = [];
    for (const x of list) {
      const hour = int(x?.hour, 23), n = int(x?.n, 100000);
      const lat = num(x?.latencyMs, 60000), pace = num(x?.pace, 20), loud = num(x?.loudness, 200);
      if (hour === null || n === null || [lat, pace, loud].includes(undefined)) return E.bad;
      rows.push([Q.putBaseline, [me.id, hour, lat == null ? null : Math.round(lat), pace, loud, n]]);
    }
    await db.batch(rows);
    return { status: 200, body: { ok: true } };
  }
  async function fleet(me) {
    if (me.role !== 'fleet') return E.forbidden;
    const rows = await db.query(Q.fleet, [me.id, now() - 7 * 86_400_000]);
    return {
      status: 200,
      body: {
        fleet: rows[0]?.fleet || null,
        sample: rows.some((r) => r.fleet_sample),
        drivers: rows.map((r) => ({ name: r.name, nights: r.nights, alarms: r.alarms, ambers: r.ambers, checkins: r.checkins, hours: Math.round((r.secs / 3600) * 10) / 10, sample: Boolean(r.sample) })),
      },
    };
  }

  // selftest: a throwaway driver through every table, then Forget; answers pass/fail per step, no data
  async function selftest(secret) {
    const steps = {};
    const phone = `6${String(crypto.randomInt(0, 1e9)).padStart(9, '0')}`;
    const id = driverId(secret, `selftest:${phone}`);
    const me = { id, role: 'fleet' };
    const fleetId = `selftest-${id.slice(0, 12)}`;
    const step = async (name, fn) => { try { steps[name] = (await fn()) ? 'pass' : 'fail'; } catch { steps[name] = 'fail'; } return steps[name] === 'pass'; };
    await step('writeDriver', async () => (await db.query(Q.addDriver, [id, await hashPin('0000'), 'Selftest', 'en', 'fleet', false])).length === 1);
    await step('readDriver', async () => { const [r] = await db.query(Q.driver, [id]); return r?.id === id && await verifyPin('0000', r.pin_hash); });
    await step('writeTrip', async () => { const t = now(); return (await trip(me, { id: 'selftest', startedAt: t - 3_600_000, endedAt: t, checkins: 3, ambers: 1, alarms: 0, stops: 1 })).status === 200; });
    await step('writeAlert', async () => (await alert(me, { id: 'selftest', tripId: 'selftest', at: now(), level: 'test', smsStatus: 'none' })).status === 200);
    await step('baseline', async () => (await putBaseline(me, { buckets: [{ hour: 2, latencyMs: 1500, pace: 2.1, loudness: null, n: 4 }] })).status === 200
      && (await db.query(Q.baseline, [id])).length === 1);
    await step('fleetQuery', async () => {
      await db.batch([[Q.addFleet, [fleetId, 'Selftest', id]], [Q.addFleetDriver, [fleetId, id, 'Selftest']]]);
      const r = await fleet(me);
      return r.status === 200 && r.body.drivers.length === 1 && r.body.drivers[0].nights === 1 && r.body.drivers[0].ambers === 1;
    });
    await step('forget', async () => { await db.batch(Q.forget.map((q) => [q, [id]])); return true; });
    await step('goneAfterForget', async () => (await db.query(Q.driver, [id])).length === 0 && (await db.query(Q.baseline, [id])).length === 0
      && (await db.query(Q.fleet, [id, 0])).length === 0);
    const ok = Object.values(steps).every((v) => v === 'pass');
    return { status: ok ? 200 : 500, body: { ok, steps } };
  }

  async function admin(op, given) {
    if (!migrateTokenOf(env)) return E.notFound; // switched off
    if (!tokenMatches(env, given)) return E.forbidden;
    if (!dbConfigured(env)) return E.off;
    try {
      if (op === 'migrate') {
        const list = splitSql(schemaSql());
        await db.batch(list.map((q) => [q, []]));
        return { status: 200, body: { ok: true, statements: list.length } };
      }
      const secret = secretOf(env);
      if (secret.length < 16) return E.off;
      if (op === 'seed-sample') { seededAt = 0; await seedDemo(secret); return { status: 200, body: { ok: true } }; }
      return await selftest(secret);
    } catch { return E.down; }
  }

  // handle({op, cookie, body, ip, adminToken}) -> {status, body, cookie?}
  async function handle({ op, cookie = '', body, ip = 'unknown', adminToken = '' }) {
    if (ADMIN_OPS.has(op)) { if (!adminLimit(ip)) return E.rate; return admin(op, adminToken); }
    if (!apiConfigured(env)) return E.off;
    if (op === 'method') return E.method;
    if (op === 'bad' || !op) return E.bad;
    if (!limit(ip)) return E.rate;
    const secret = secretOf(env);
    if (['lookup', 'signup', 'signin'].includes(op) && !authLimit(ip)) return E.rate;
    try {
      if (op === 'status') return { status: 200, body: { configured: true, signedIn: Boolean(verifySession(secret, cookie, now())) } };
      if (op === 'signout') return { status: 200, body: { ok: true }, cookie: clearCookie() };
      if (op === 'lookup') {
        const n = normalizePhone(body?.phone);
        if (!n) return E.bad;
        if (n === DEMO_DRIVER || n === DEMO_OWNER) return { status: 200, body: { known: true } };
        const [row] = await db.query(Q.driver, [driverId(secret, n)]);
        return { status: 200, body: { known: Boolean(row?.pin_hash) } };
      }
      if (op === 'signin') return await signin(body, secret);
      if (op === 'signup') return await signup(body, secret);
      const me = verifySession(secret, cookie, now());
      if (!me) return E.auth;
      if (op === 'trip') return await trip(me, body);
      if (op === 'alert') return await alert(me, body);
      if (op === 'baseline-put') return await putBaseline(me, body);
      if (op === 'baseline-get') {
        const rows = await db.query(Q.baseline, [me.id]);
        return { status: 200, body: { buckets: rows.map((r) => ({ hour: r.hour_bucket, latencyMs: r.latency_ms_median, pace: r.pace, loudness: r.loudness, n: r.n })) } };
      }
      if (op === 'fleet') return await fleet(me);
      if (op === 'forget') {
        await db.batch(Q.forget.map((q) => [q, [me.id]]));
        seededAt = 0; // a forgotten demo account is seeded again at its next sign-in
        return { status: 200, body: { forgotten: true }, cookie: clearCookie() };
      }
      return E.bad;
    } catch {
      return E.down;
    }
  }
  return { handle, configured: () => apiConfigured(env) };
}

// "/api/db/trip" or "/api/db?op=trip" -> "trip"
export function segOf(url) {
  const m = url.pathname.match(/^\/api\/db\/([a-z-]+)\/?$/);
  return m ? m[1] : url.searchParams.get('op') || '';
}
