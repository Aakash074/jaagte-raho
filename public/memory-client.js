// Tara's memory on this phone, synced to the driver's account (Mem0, via /api/memory) when he signs in.
//
// - localStorage ('jr.memory') is the main store and the offline fallback. get() is synchronous
//   and reads only this phone, so a check-in never waits on the network.
// - With a sign-in, writes go to the server in the background (2 s timeout, errors swallowed) and
//   refresh() pulls his facts from the account. Nothing here ever throws or rejects.
// - No sign-in, a server with no keys (503) or no signal: this phone only, exactly as before.
// Only these slots: name, hometown (alias "home"), chai, dhaba, family, music. <= 40 chars, plain text.
//
// MERGE NOTES
// - auth lane (public/auth.js): after a successful auth.signIn(number, pin) / create(...) / demo(kind),
//   call `memory.signIn(number, pin)` (do not await it, it is background). On signOut(), call
//   `memory.signOut()`. The PIN goes to /api/memory/session once and is never stored here; only the
//   signed token (12 h) is kept. A "Forget" button calls `memory.forget()` and shows ui.memoryForgotten.
// - flow lane (Tara slot store, 'jr.tara'): replace its reads/writes with
//   `memory.get(slot)` and `memory.set(slot, value)` (its "home" slot maps to "hometown" here), and on
//   app start call `memory.refresh()` without awaiting. Show ui.memoryConsent where Tara asks the first
//   memory question. Never call refresh()/forget() from inside the check-in or escalation path.
import { BASELINE_KEY } from './lib/baseline.js';

export const SLOTS = ['name', 'hometown', 'chai', 'dhaba', 'family', 'music'];
export const ALIAS = { home: 'hometown' };
export const MAX_VALUE = 40;
export const TIMEOUT_MS = 2000;
const FACTS_KEY = 'jr.memory';
const TOKEN_KEY = 'jr.memToken';
const DIRTY_KEY = 'jr.memDirty';
const PLAIN = /^[\p{L}\p{M}\p{N} .,'’\-]+$/u;

export const slotOf = (s) => { const k = ALIAS[s] || s; return SLOTS.includes(k) ? k : null; };
export function cleanValue(v) {
  if (typeof v !== 'string') return null;
  const s = v.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (!PLAIN.test(s)) return null;
  return [...s].slice(0, MAX_VALUE).join('').trim();
}

function safeStore(storage) {
  const mem = new Map();
  return {
    get(k, d) { try { const v = storage?.getItem(k); if (v != null) return JSON.parse(v); } catch { /* off */ } return mem.has(k) ? mem.get(k) : d; },
    set(k, v) { mem.set(k, v); try { storage?.setItem(k, JSON.stringify(v)); } catch { /* memory only */ } },
    del(k) { mem.delete(k); try { storage?.removeItem(k); } catch { /* ignore */ } },
  };
}

export function createMemoryClient({ storage = null, fetchImpl = null, timeoutMs = TIMEOUT_MS, base = '' } = {}) {
  const db = safeStore(storage);
  let serverOff = false; // 503 once -> this phone only for the rest of the visit
  const facts = () => { const f = db.get(FACTS_KEY, {}); return f && typeof f === 'object' ? f : {}; };
  const token = () => { const t = db.get(TOKEN_KEY, null); return typeof t === 'string' ? t : null; };
  const dirty = () => { const d = db.get(DIRTY_KEY, []); return Array.isArray(d) ? d.filter((s) => SLOTS.includes(s)) : []; };

  // one call, 2 s max; resolves {status, json} or null, never rejects
  async function call(method, path, body, withToken = true) {
    const f = fetchImpl || globalThis.fetch;
    if (serverOff || typeof f !== 'function') return null;
    const t = token();
    if (withToken && !t) return null;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let timer;
    try {
      const req = f(base + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(withToken ? { Authorization: `Bearer ${t}` } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        ...(ctl ? { signal: ctl.signal } : {}),
      });
      const late = new Promise((resolve) => { timer = setTimeout(() => { try { ctl?.abort(); } catch { /* ignore */ } resolve(null); }, timeoutMs); });
      const r = await Promise.race([req, late]);
      if (!r) return null;
      if (r.status === 503) serverOff = true;
      if (r.status === 401) db.del(TOKEN_KEY);
      let json = null;
      try { json = await Promise.race([r.json(), late]); } catch { /* not json */ }
      return { status: r.status, json };
    } catch { return null; } finally { clearTimeout(timer); }
  }

  async function push(slot) {
    const r = await call('PUT', '/api/memory', { slot, value: facts()[slot] || '' });
    const ok = r?.status === 200;
    db.set(DIRTY_KEY, ok ? dirty().filter((s) => s !== slot) : [...new Set([...dirty(), slot])]);
    return ok;
  }

  const api = {
    signedIn: () => Boolean(token()),
    // sync, this phone only
    get(slot) { const k = slotOf(slot); return k ? facts()[k] || null : null; },
    getFacts: () => ({ ...facts() }),
    // sync write here; account write in the background. Returns the stored value, or null if refused.
    set(slot, value) {
      const k = slotOf(slot);
      const v = k ? cleanValue(value) : null;
      if (v === null) return null;
      const f = facts();
      if (v) f[k] = v; else delete f[k];
      db.set(FACTS_KEY, f);
      if (token()) { db.set(DIRTY_KEY, [...new Set([...dirty(), k])]); push(k).catch(() => {}); }
      return v;
    },
    // after sign-in: get a token for this number+PIN, then pull. Resolves true/false.
    async signIn(phone, pin) {
      try {
        const r = await call('POST', '/api/memory/session', { phone: String(phone || ''), pin: String(pin || '') }, false);
        if (r?.status !== 200 || typeof r.json?.token !== 'string') return false;
        db.set(TOKEN_KEY, r.json.token);
        await api.refresh();
        return true;
      } catch { return false; }
    },
    signOut() { db.del(TOKEN_KEY); db.del(DIRTY_KEY); },
    // pull the account's facts: account wins, except slots changed here and not yet sent (sent now)
    async refresh() {
      try {
        if (!token()) return api.getFacts();
        for (const s of dirty()) await push(s);
        const r = await call('GET', '/api/memory');
        const remote = r?.status === 200 && r.json?.facts && typeof r.json.facts === 'object' ? r.json.facts : null;
        if (remote) {
          const f = facts();
          const keep = new Set(dirty());
          for (const s of SLOTS) {
            if (keep.has(s)) continue;
            const v = cleanValue(remote[s]);
            if (v) f[s] = v;
          }
          db.set(FACTS_KEY, f);
        }
      } catch { /* this phone only */ }
      return api.getFacts();
    },
    // "Forget me": clears this phone now, then the account. Resolves true if the account was cleared.
    async forget() {
      db.del(FACTS_KEY); db.del(DIRTY_KEY);
      db.del(BASELINE_KEY); // his learned voice baseline (numbers only, lib/baseline.js) goes too
      try { const r = await call('DELETE', '/api/memory'); return r?.status === 200; } catch { return false; }
    },
  };
  api.setFact = api.set;
  return api;
}

let ls = null;
try { ls = globalThis.localStorage || null; } catch { /* storage blocked */ }
// the app-wide instance: memory.get(slot) / memory.set(slot, value)
export const memory = createMemoryClient({ storage: ls });
export default memory;
