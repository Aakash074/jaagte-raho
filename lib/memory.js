// Per-driver memory (server only): a few facts Tara remembers, kept with Mem0 (api.mem0.ai).
//
// Privacy by construction:
// - Mem0 never sees the mobile number. The Mem0 user_id is uid = HMAC-SHA256(MEMORY_ID_SECRET,
//   number + ':' + pin), hex, truncated. Without the PIN nobody can find a driver's memories.
// - Only 6 slots exist (SLOTS). A value is short plain text (<= 40 chars). Facts are stored with
//   infer:false, so Mem0 stores the text as-is and runs no LLM over it. No transcripts are sent.
// - The client gets a signed token (HMAC + expiry) that names the uid, never the number.
// The key is read from env.MEM0_API_KEY only, the secret from env.MEMORY_ID_SECRET only. Neither is
// logged, returned or put in an error. Values are never logged. Every error is a fixed string.
import crypto from 'node:crypto';
import { createLimiter } from './sarvam.js';

export const MEM0_BASE = 'https://api.mem0.ai';
export const SLOTS = ['name', 'hometown', 'chai', 'dhaba', 'family', 'music'];
export const MAX_VALUE = 40;
export const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // one night shift
export const UPSTREAM_TIMEOUT_MS = 4000;
const APP = 'jaagte-raho';

// Fictional demo numbers (98765 series, PIN 1234 shown on screen): one fixed uid with seeded facts.
export const DEMO_NUMBERS = ['9876543210', '9876500000'];
export const DEMO_PIN = '1234';
export const DEMO_UID = 'jr_demo_raju';
export const DEMO_PINNED = ['name', 'family'];
export const DEMO_FACTS = { name: 'Ramesh', hometown: 'Nagpur', chai: 'adrak chai', dhaba: 'Sher-e-Punjab dhaba', family: 'Sunita', music: 'old Kishore Kumar songs' };

const keyOf = (env) => String(env.MEM0_API_KEY || '').trim();
const secretOf = (env) => String(env.MEMORY_ID_SECRET || '').trim();
export const memoryConfigured = (env = process.env) => keyOf(env).length > 0 && secretOf(env).length >= 16;

// same rules as public/lib/auth.js normalizeMobile
export function normalizePhone(input) {
  let d = String(input ?? '').replace(/[\s\-().]/g, '');
  if (d.startsWith('+91')) d = d.slice(3);
  else if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}
export const validPin = (p) => typeof p === 'string' && /^\d{4}$/.test(p);

const hmac = (secret, msg) => crypto.createHmac('sha256', secret).update(msg).digest();
export function deriveUid(secret, phone, pin) {
  const n = normalizePhone(phone);
  if (!n || !validPin(pin) || !secret) return null;
  if (DEMO_NUMBERS.includes(n) && pin === DEMO_PIN) return DEMO_UID;
  return 'jr_' + hmac(secret, `uid:${n}:${pin}`).toString('hex').slice(0, 32);
}

// ---------------------------------------------------------------- token: base64url(json).base64url(hmac)
const b64 = (b) => Buffer.from(b).toString('base64url');
export function signToken(secret, uid, now = Date.now(), ttl = TOKEN_TTL_MS) {
  const payload = b64(JSON.stringify({ u: uid, e: now + ttl }));
  return `${payload}.${b64(hmac(secret, `tok:${payload}`))}`;
}
export function verifyToken(secret, token, now = Date.now()) {
  if (typeof token !== 'string' || token.length > 400 || !secret) return null;
  const [payload, sig, extra] = token.split('.');
  if (!payload || !sig || extra !== undefined) return null;
  const want = hmac(secret, `tok:${payload}`);
  let got;
  try { got = Buffer.from(sig, 'base64url'); } catch { return null; }
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  try {
    const { u, e } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof u !== 'string' || !/^jr_[a-z0-9_]{4,40}$/.test(u) || typeof e !== 'number' || e <= now) return null;
    return u;
  } catch { return null; }
}

// ---------------------------------------------------------------- slot values: short plain text
const PLAIN = /^[\p{L}\p{M}\p{N} .,'’-]+$/u;
export function cleanValue(v) {
  if (typeof v !== 'string') return null;
  const s = v.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (!PLAIN.test(s)) return null;
  return [...s].slice(0, MAX_VALUE).join('').trim();
}
export const validSlot = (s) => typeof s === 'string' && SLOTS.includes(s);

// Mem0 row -> [slot, value] (we write "slot: value" with metadata {slot, app})
function rowFact(r) {
  const slot = r?.metadata?.slot;
  if (!validSlot(slot) || typeof r.memory !== 'string') return null;
  const text = r.memory.startsWith(`${slot}: `) ? r.memory.slice(slot.length + 2) : r.memory;
  const v = cleanValue(text);
  return v ? [slot, v] : null;
}

const E = {
  off: { status: 503, body: { configured: false } },
  method: { status: 405, body: { error: 'method not allowed' } },
  bad: { status: 400, body: { error: 'invalid request' } },
  slot: { status: 400, body: { error: 'unknown slot' } },
  value: { status: 400, body: { error: 'invalid value' } },
  auth: { status: 401, body: { error: 'sign in again' } },
  rate: { status: 429, body: { error: 'too many requests' } },
  up: { status: 502, body: { error: 'memory service unavailable' } },
};

export function createMemory({ env = process.env, fetchImpl, now = Date.now, perMin = 60, sessionsPerMin = 10 } = {}) {
  const doFetch = fetchImpl || ((...a) => globalThis.fetch(...a));
  const limit = createLimiter({ max: perMin, windowMs: 60_000, now });
  const sessionLimit = createLimiter({ max: sessionsPerMin, windowMs: 60_000, now });
  // PIN guessing per number: 20 sessions an hour, keyed by a hash (the number is not kept)
  const phoneLimit = createLimiter({ max: 20, windowMs: 3_600_000, now });

  async function mem0(method, path, body) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), UPSTREAM_TIMEOUT_MS);
    try {
      const r = await doFetch(MEM0_BASE + path, {
        method,
        headers: { Authorization: `Token ${keyOf(env)}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: ctl.signal,
      });
      if (!r.ok) throw new Error('upstream');
      return await r.json().catch(() => ({}));
    } finally { clearTimeout(t); }
  }

  async function rows(uid) {
    const out = await mem0('POST', '/v3/memories/?page_size=100', { filters: { user_id: uid } });
    const list = Array.isArray(out) ? out : Array.isArray(out?.results) ? out.results : [];
    return list.filter((r) => r?.metadata?.app === APP && validSlot(r?.metadata?.slot));
  }
  const add = (uid, slot, value) => mem0('POST', '/v3/memories/add/', {
    messages: [{ role: 'user', content: `${slot}: ${value}` }],
    user_id: uid, infer: false, metadata: { app: APP, slot },
  });
  const delOne = (id) => mem0('DELETE', `/v1/memories/${encodeURIComponent(id)}/`);

  async function facts(uid) {
    const list = (await rows(uid)).sort((a, b) => String(a.updated_at || a.created_at || '').localeCompare(String(b.updated_at || b.created_at || '')));
    const out = {};
    for (const r of list) { const f = rowFact(r); if (f) out[f[0]] = f[1]; }
    return out;
  }

  async function session(input, ip) {
    if (!sessionLimit(ip)) return E.rate;
    const n = normalizePhone(input?.phone);
    const pin = typeof input?.pin === 'string' ? input.pin : '';
    if (!n || !validPin(pin)) return E.bad;
    if (!phoneLimit(hmac(secretOf(env), `rl:${n}`).toString('hex'))) return E.rate;
    const uid = deriveUid(secretOf(env), n, pin);
    // the demo driver starts with his facts filled in (re-seeded if he said "forget me" earlier)
    let demo = false;
    if (uid === DEMO_UID) {
      demo = true;
      // Seed an empty demo account, and on every demo sign-in force the NAME slots to the current
      // demo names: an older seed (a previous demo driver's name) must never be read back.
      try {
        const rs = await rows(uid);
        const cur = {};
        for (const r of [...rs].sort((a, b) => String(a.updated_at || a.created_at || '').localeCompare(String(b.updated_at || b.created_at || '')))) { const f = rowFact(r); if (f) cur[f[0]] = f[1]; }
        const empty = !Object.keys(cur).length;
        for (const [s, v] of Object.entries(DEMO_FACTS)) {
          if (cur[s] === v || (!empty && !DEMO_PINNED.includes(s))) continue;
          for (const r of rs) if (r?.metadata?.slot === s && r.id) await delOne(r.id);
          await add(uid, s, v);
        }
      } catch { /* demo still signs in */ }
    }
    return { status: 200, body: { token: signToken(secretOf(env), uid, now()), expiresIn: TOKEN_TTL_MS, ...(demo ? { demo: true } : {}) } };
  }

  // handle({op: 'session'|'get'|'put'|'delete', token, body, ip}) -> {status, body}
  async function handle({ op, token, body, ip = 'unknown' }) {
    if (!memoryConfigured(env)) return E.off;
    if (!['session', 'get', 'put', 'delete'].includes(op)) return E.method;
    if (!limit(ip)) return E.rate;
    try {
      if (op === 'session') return await session(body, ip);
      const uid = verifyToken(secretOf(env), token, now());
      if (!uid) return E.auth;
      if (op === 'get') return { status: 200, body: { facts: await facts(uid) } };
      if (op === 'delete') {
        // Mem0's delete-all is async: delete each fact by id first (immediate), then the rest
        for (const r of await rows(uid)) if (r.id) await delOne(r.id);
        await mem0('DELETE', `/v1/memories/?user_id=${encodeURIComponent(uid)}`);
        return { status: 200, body: { forgotten: true } };
      }
      // put
      if (!body || typeof body !== 'object' || Array.isArray(body)) return E.bad;
      if (!validSlot(body.slot)) return E.slot;
      const value = cleanValue(body.value);
      if (value === null) return E.value;
      const old = (await rows(uid)).filter((r) => r.metadata.slot === body.slot);
      if (value) await add(uid, body.slot, value);
      for (const r of old) if (r.id) await delOne(r.id).catch(() => {});
      return { status: 200, body: { slot: body.slot, value } };
    } catch {
      return E.up;
    }
  }

  return { handle, configured: () => memoryConfigured(env) };
}

// Bearer token from a Node/Vercel request
export function tokenOf(req) {
  const h = String(req.headers?.authorization || '');
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}
export const opOf = (method, isSession) => (isSession ? (method === 'POST' ? 'session' : 'bad') : ({ GET: 'get', PUT: 'put', DELETE: 'delete' })[method] || 'bad');
