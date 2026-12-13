// Account + background sync with the app's database (/api/db). Pure logic, no DOM; storage and fetch injected.
//
// - Writes (trip counts, alerts, usual timings) go into a QUEUE in localStorage ('jr.dbQueue') and are
//   sent in the background. enqueue() is synchronous and never throws: the check-in, alarm and SMS
//   paths call it and move on, they never wait on the database.
// - Each item has a fixed key (kind + id), so the same trip or alert queued twice is sent once, and the
//   server inserts with ON CONFLICT: a resend after a lost answer is harmless.
// - No signal, server down, 5xx or 429: the item stays and is retried later (back online, next write,
//   or the 30 s timer). 400 (the server will never take it): dropped. 401: wait for the next sign-in.
// - A server without a database answers 503: this phone only for the rest of the visit, as before.
// Nothing here stores the PIN; the session is an HttpOnly cookie the page cannot read.
export const QUEUE_KEY = 'jr.dbQueue';
export const SIGNED_KEY = 'jr.dbSigned';
export const TIMEOUT_MS = 3000;
export const MAX_QUEUE = 200;
const PATHS = { trip: '/api/db/trip', alert: '/api/db/alert', baseline: '/api/db/baseline' };

function safeStore(storage) {
  const mem = new Map();
  return {
    get(k, d) { try { const v = storage?.getItem(k); if (v != null) return JSON.parse(v); } catch { /* off or bad JSON */ } return mem.has(k) ? mem.get(k) : d; },
    set(k, v) { mem.set(k, v); try { storage?.setItem(k, JSON.stringify(v)); } catch { /* memory only */ } },
    del(k) { mem.delete(k); try { storage?.removeItem(k); } catch { /* ignore */ } },
  };
}

// a My trips summary (lib/tripstats.js) -> the row the server keeps: counts and times only
export function tripRecord(s) {
  if (!s || typeof s.id !== 'string') return null;
  const pts = Array.isArray(s.pts) ? s.pts : [];
  const scored = pts.filter((p) => !(p[4] & 4)); // F_CAL: the start-of-trip questions are not check-ins
  return {
    id: s.id, startedAt: s.start, endedAt: s.end,
    checkins: scored.length,
    ambers: scored.filter((p) => p[3] === 'a').length,
    alarms: s.alarms | 0,
    stops: Array.isArray(s.stops) ? s.stops.length : (s.breaks | 0),
  };
}
// his usual reply time for the hour this trip started (the per-driver baseline lane can send more buckets)
export function baselineRecord(s) {
  if (!s || !Number.isFinite(s.base) || !Number.isFinite(s.start)) return null;
  const n = (Array.isArray(s.pts) ? s.pts : []).filter((p) => p[4] & 4).length;
  return { buckets: [{ hour: new Date(s.start).getHours(), latencyMs: Math.round(s.base), pace: null, loudness: null, n: Math.max(1, n) }] };
}

export function createDbSync({ storage = null, fetchImpl = null, timeoutMs = TIMEOUT_MS, base = '', schedule = (fn) => setTimeout(fn, 0) } = {}) {
  const db = safeStore(storage);
  let off = false; // 503 seen: no database behind this server
  let flushing = null;
  const queue = () => { const q = db.get(QUEUE_KEY, []); return Array.isArray(q) ? q.filter((x) => x && PATHS[x.kind] && typeof x.key === 'string') : []; };
  const signed = () => db.get(SIGNED_KEY, false) === true;

  // one call; resolves {status, json} or null (no network / timeout), never rejects
  async function call(method, path, body) {
    const f = fetchImpl || globalThis.fetch;
    if (off || typeof f !== 'function') return null;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let timer;
    try {
      const late = new Promise((resolve) => { timer = setTimeout(() => { try { ctl?.abort(); } catch { /* ignore */ } resolve(null); }, timeoutMs); });
      const r = await Promise.race([f(base + path, {
        method, credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
        ...(ctl ? { signal: ctl.signal } : {}),
      }), late]);
      if (!r) return null;
      if (r.status === 503) off = true;
      let json = null;
      try { json = await Promise.race([r.json(), late]); } catch { /* not json */ }
      return { status: r.status, json };
    } catch { return null; } finally { clearTimeout(timer); }
  }

  function enqueue(kind, payload) {
    try {
      if (!PATHS[kind] || !payload) return false;
      const key = `${kind}:${kind === 'baseline' ? 'b' : payload.id}`;
      const q = queue().filter((x) => x.key !== key);
      q.push({ kind, key, body: payload });
      db.set(QUEUE_KEY, q.slice(-MAX_QUEUE));
      if (signed() && !off) schedule(() => { flush().catch(() => {}); });
      return true;
    } catch { return false; }
  }

  function flush() {
    if (flushing) return flushing;
    flushing = (async () => {
      let sent = 0;
      while (signed() && !off) {
        const [item] = queue();
        if (!item) break;
        const r = await call(item.kind === 'baseline' ? 'PUT' : 'POST', PATHS[item.kind], item.body);
        if (!r || r.status >= 500 || r.status === 429) break; // retry later
        if (r.status === 401) { db.set(SIGNED_KEY, false); break; }
        db.set(QUEUE_KEY, queue().filter((x) => x.key !== item.key)); // 2xx, or a 4xx it will never take
        if (r.status < 300) sent += 1;
      }
      return sent;
    })().finally(() => { flushing = null; });
    return flushing;
  }

  const authOut = (r) => {
    if (!r || r.status >= 500) return null; // unavailable: the caller uses this phone
    if (r.status === 429) return { ok: false, error: 'locked', waitMs: 60_000 };
    if (r.status === 200 || r.status === 201) { db.set(SIGNED_KEY, true); schedule(() => { flush().catch(() => {}); }); return { ok: true, role: r.json?.role || 'driver', name: r.json?.name || null, demo: Boolean(r.json?.demo) }; }
    if (r.status === 401) return { ok: false, error: 'wrongPin', left: r.json?.left ?? 0 };
    if (r.status === 423) return { ok: false, error: 'locked', waitMs: r.json?.waitMs || 60_000 };
    if (r.status === 404) return { ok: false, error: 'unknown' };
    if (r.status === 409) return { ok: false, error: 'exists' };
    return { ok: false, error: 'badPin' };
  };

  return {
    enqueue,
    flush,
    queue,
    signed,
    isOff: () => off,
    // true | false (no database) | null (not reachable now)
    async status() { const r = await call('GET', '/api/db/status'); if (!r) return off ? false : null; return r.status === 200 && r.json?.configured === true; },
    async lookup(phone) { const r = await call('POST', '/api/db/lookup', { phone }); return r?.status === 200 ? (r.json?.known ? 'known' : 'new') : null; },
    async signIn(phone, pin) { return authOut(await call('POST', '/api/db/signin', { phone, pin })); },
    async signUp(phone, pin, extra = {}) { return authOut(await call('POST', '/api/db/signup', { phone, pin, ...extra })); },
    signOut() { db.set(SIGNED_KEY, false); db.del(QUEUE_KEY); call('POST', '/api/db/signout').catch?.(() => {}); },
    async fleet() { if (!signed()) return null; const r = await call('GET', '/api/db/fleet'); return r?.status === 200 && Array.isArray(r.json?.drivers) ? r.json : null; },
    async baseline() { if (!signed()) return null; const r = await call('GET', '/api/db/baseline'); return r?.status === 200 ? r.json?.buckets || [] : null; },
    async forget() {
      if (!signed()) { db.del(QUEUE_KEY); return false; }
      const r = await call('DELETE', '/api/db/me');
      db.del(QUEUE_KEY);
      if (r?.status === 200) { db.set(SIGNED_KEY, false); return true; }
      return false;
    },
  };
}
