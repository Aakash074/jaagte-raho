// Sign-in, on this phone only: a mobile number plus a 4-digit PIN. No server, no SMS, no network.
// The PIN is never stored: only a PBKDF2-SHA256 hash (100k iterations, random 16-byte salt).
// Storage is injected (localStorage in the browser) and every call is wrapped, so a phone with
// storage switched off still signs in for this visit (kept in memory). Pure logic, no DOM.

export const ACCOUNTS_KEY = 'jr.accounts';
export const SESSION_KEY = 'jr.session';
export const ITERATIONS = 100_000;
export const MAX_TRIES = 5;
export const LOCK_MS = 60_000;

// Fictional demo numbers (the 98765 series used in examples); PIN 1234 is public on screen.
export const DEMO = {
  driver: { number: '9876543210', pin: '1234', role: 'driver' },
  fleet: { number: '9876500000', pin: '1234', role: 'fleet' },
};
const demoOf = (n) => Object.values(DEMO).find((d) => d.number === n) || null;

// "+91 98765 43210", "098765-43210", "9876543210" -> "9876543210"; anything else -> null
export function normalizeMobile(input) {
  let d = String(input ?? '').replace(/[\s\-().]/g, '');
  if (d.startsWith('+91')) d = d.slice(3);
  else if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}
// What the phone field keeps while typing, pasting or autofilling: digits only, a leading +91 / 91 / 0
// dropped once there are more than 10 digits, then the last 10. "+91 98765-43210" -> "9876543210".
export function cleanPhoneInput(text) {
  let d = String(text ?? '').replace(/\D/g, '');
  if (d.length > 10 && d.startsWith('91')) d = d.slice(2);
  if (d.length > 10 && d.startsWith('0')) d = d.slice(1);
  return d.length > 10 ? d.slice(-10) : d;
}
// "98765" -> "98765", "9876543" -> "98765 43"
export const formatPartial = (d) => (d.length > 5 ? `${d.slice(0, 5)} ${d.slice(5)}` : d);
// why a full entry is not a number: 'short' | 'start' | null (ok)
export const phoneProblem = (d) => (d.length !== 10 ? 'short' : /^[6-9]/.test(d) ? null : 'start');
export const validPin = (p) => /^\d{4}$/.test(String(p ?? ''));
export const formatMobile = (n) => `${n.slice(0, 5)} ${n.slice(5)}`;

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => new Uint8Array(s.match(/../g).map((h) => parseInt(h, 16)));

export async function hashPin(pin, saltHex, { iterations = ITERATIONS, subtle = globalThis.crypto.subtle } = {}) {
  const key = await subtle.importKey('raw', new TextEncoder().encode(String(pin)), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unhex(saltHex), iterations }, key, 256);
  return hex(bits);
}
function sameHash(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

// storage that never throws; falls back to memory for this visit
function safeStore(storage) {
  const mem = new Map();
  return {
    get(k) {
      try { const v = storage?.getItem(k); if (v != null) return JSON.parse(v); } catch { /* storage off or bad JSON */ }
      return mem.has(k) ? JSON.parse(mem.get(k)) : null;
    },
    set(k, v) { const s = JSON.stringify(v); mem.set(k, s); try { storage?.setItem(k, s); } catch { /* memory only */ } },
    del(k) { mem.delete(k); try { storage?.removeItem(k); } catch { /* ignore */ } },
    works() { try { storage.setItem('jr.probe', '1'); storage.removeItem('jr.probe'); return true; } catch { return false; } },
  };
}

export function createAuth({ storage = null, crypto = globalThis.crypto, now = () => Date.now(), iterations = ITERATIONS } = {}) {
  const db = safeStore(storage);
  const opts = { iterations, subtle: crypto.subtle };
  // hooks for other lanes (e.g. a server memory session): fired after a PIN is verified, and on sign-out.
  // The PIN is passed in memory only, never stored; a throwing hook never breaks sign-in.
  const hooks = { in: [], out: [] };
  const fire = (list, arg) => { for (const fn of list) { try { const r = fn(arg); r?.catch?.(() => {}); } catch { /* hook failed: sign-in still stands */ } } };
  const on = (list, fn) => { list.push(fn); return () => { const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); }; };
  const accounts = () => { const a = db.get(ACCOUNTS_KEY); return a && typeof a === 'object' ? a : {}; };
  const saveAccount = (n, rec) => db.set(ACCOUNTS_KEY, { ...accounts(), [n]: rec });

  async function makeRecord(pin, extra = {}) {
    const salt = new Uint8Array(16); crypto.getRandomValues(salt);
    const saltHex = hex(salt);
    return { salt: saltHex, hash: await hashPin(pin, saltHex, opts), iter: iterations, fails: 0, lockUntil: 0, createdAt: new Date(now()).toISOString(), ...extra };
  }
  async function ensureDemo(n) {
    const d = demoOf(n);
    if (d && !accounts()[n]) saveAccount(n, await makeRecord(d.pin, { role: d.role, demo: true }));
  }

  // link a spoken-setup profile (read only; the setup flow is untouched)
  function linkedProfile() {
    const p = db.get('jr.profile');
    return p && !p.demoPreset && p.name ? { name: p.name, routeEn: p.routeEn || null } : null;
  }

  function startSession(n, rec) {
    const linked = rec.demo ? null : linkedProfile();
    if (linked) { rec.profileName = linked.name; rec.linkedAt ||= new Date(now()).toISOString(); }
    rec.fails = 0; rec.lockUntil = 0;
    saveAccount(n, rec);
    const s = { number: n, role: rec.role || 'driver', demo: Boolean(rec.demo), name: rec.profileName || null, at: now() };
    db.set(SESSION_KEY, s);
    return s;
  }

  return {
    storageWorks: () => db.works(),
    // 'new' | 'known' | null (bad number)
    lookup(input) {
      const n = normalizeMobile(input);
      if (!n) return null;
      return demoOf(n) || accounts()[n] ? 'known' : 'new';
    },
    lockedFor(input) {
      const rec = accounts()[normalizeMobile(input)];
      return rec ? Math.max(0, (rec.lockUntil || 0) - now()) : 0;
    },
    async create(input, pin, pin2) {
      const n = normalizeMobile(input);
      if (!n) return { ok: false, error: 'badNumber' };
      if (demoOf(n) || accounts()[n]) return { ok: false, error: 'exists' };
      if (!validPin(pin)) return { ok: false, error: 'badPin' };
      if (pin !== pin2) return { ok: false, error: 'noMatch' };
      const session = startSession(n, await makeRecord(pin, { role: 'driver' }));
      fire(hooks.in, { phone: n, pin, role: session.role });
      return { ok: true, session };
    },
    async signIn(input, pin) {
      const n = normalizeMobile(input);
      if (!n) return { ok: false, error: 'badNumber' };
      await ensureDemo(n);
      const rec = accounts()[n];
      if (!rec) return { ok: false, error: 'unknown' };
      const wait = (rec.lockUntil || 0) - now();
      if (wait > 0) return { ok: false, error: 'locked', waitMs: wait };
      if (!validPin(pin)) return { ok: false, error: 'badPin' };
      if (sameHash(await hashPin(pin, rec.salt, { ...opts, iterations: rec.iter || iterations }), rec.hash)) {
        const session = startSession(n, rec);
        fire(hooks.in, { phone: n, pin, role: session.role });
        return { ok: true, session };
      }
      rec.fails = (rec.fails || 0) + 1;
      if (rec.fails >= MAX_TRIES) { rec.fails = 0; rec.lockUntil = now() + LOCK_MS; saveAccount(n, rec); return { ok: false, error: 'locked', waitMs: LOCK_MS }; }
      saveAccount(n, rec);
      return { ok: false, error: 'wrongPin', left: MAX_TRIES - rec.fails };
    },
    // a number already proven another way (SMS code): session only, no PIN record. Hooks get pin: null.
    signInVerified(input, { via = 'otp', idToken = null } = {}) {
      const n = normalizeMobile(input);
      if (!n) return { ok: false, error: 'badNumber' };
      const linked = linkedProfile();
      const session = { number: n, role: 'driver', demo: false, name: linked?.name || null, via, at: now() };
      db.set(SESSION_KEY, session);
      fire(hooks.in, { phone: n, pin: null, role: 'driver', via, idToken });
      return { ok: true, session };
    },
    demo(kind) { const d = DEMO[kind]; return this.signIn(d.number, d.pin); },
    // a sign-in the server verified (/api/db): the session on this phone, no local PIN record needed.
    // The PIN goes to the hooks in memory only (memory lane), never stored.
    adopt(input, { role = 'driver', demo = false, name = null } = {}, pin = '') {
      const n = normalizeMobile(input);
      if (!n) return { ok: false, error: 'badNumber' };
      const session = { number: n, role: role === 'fleet' ? 'fleet' : 'driver', demo: Boolean(demo), name: demo ? null : name || null, at: now(), server: true };
      db.set(SESSION_KEY, session);
      fire(hooks.in, { phone: n, pin, role: session.role });
      return { ok: true, session };
    },
    current() { const s = db.get(SESSION_KEY); return s && normalizeMobile(s.number) ? s : null; },
    signOut() { const was = db.get(SESSION_KEY); db.del(SESSION_KEY); if (was) fire(hooks.out); },
    onSignedIn: (fn) => on(hooks.in, fn),
    onSignedOut: (fn) => on(hooks.out, fn),
  };
}
