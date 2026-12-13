// Tara's memory for the flow: memory.get(slot) / memory.set(slot, value) / memory.all().
// Backed by the app-wide client in memory-client.js (localStorage-first and synchronous; Mem0 syncs in
// the background after sign-in). Nothing here awaits the network, so check-ins and escalation never wait.
import { memory as client, SLOTS } from '../memory-client.js';

export { SLOTS };
export const LEGACY_KEY = 'jr.tara'; // the flow lane's first store: moved into the client once
const ALIAS = { home: 'hometown' };

let backend = client;
let migrated = false;

// one-time move of jr.tara values (its "home" is the client's "hometown"); never overwrites a known fact
export function migrateLegacy(ls = safeLs(), target = backend) {
  try {
    const raw = ls?.getItem(LEGACY_KEY);
    if (raw == null) return 0;
    const old = JSON.parse(raw) || {};
    let n = 0;
    for (const [k, v] of Object.entries(old)) {
      const slot = ALIAS[k] || k;
      if (SLOTS.includes(slot) && typeof v === 'string' && v.trim() && !target.get(slot)) { target.set(slot, v.trim()); n++; }
    }
    ls.removeItem(LEGACY_KEY);
    return n;
  } catch { return 0; }
}
function safeLs() { try { return globalThis.localStorage || null; } catch { return null; } }
const once = () => { if (!migrated) { migrated = true; migrateLegacy(); } };

export const memory = {
  get(slot) { once(); try { return backend.get(ALIAS[slot] || slot) ?? null; } catch { return null; } },
  set(slot, value) {
    once();
    const k = ALIAS[slot] || slot;
    if (!SLOTS.includes(k)) return false;
    try { backend.set(k, value == null ? '' : value); return true; } catch { return false; }
  },
  all() { return Object.fromEntries(SLOTS.map((s) => [s, memory.get(s)]).filter(([, v]) => v)); },
  // background pull from his account (if signed in); never awaited by the app
  refresh() { try { const p = backend.refresh?.(); if (p?.catch) p.catch(() => {}); } catch { /* offline */ } },
};

// tests / another store: any object with get(slot) and set(slot, value)
export function useBackend(b) { backend = b || client; migrated = true; }
