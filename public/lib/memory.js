// Tara's memory: one tiny interface, memory.get(slot) / memory.set(slot, value).
// Default backend: this phone's localStorage only (disclosed in the consent). A cloud backend
// (per-user memory after login) can replace it with useBackend({ load, save }) without touching the flow.
export const SLOTS = ['name', 'hometown', 'chai', 'dhaba', 'family', 'music'];
export const MEMORY_KEY = 'jr.tara';

const local = {
  load() { try { const m = JSON.parse(globalThis.localStorage.getItem(MEMORY_KEY)); return m && typeof m === 'object' ? m : {}; } catch { return {}; } },
  save(m) { try { globalThis.localStorage.setItem(MEMORY_KEY, JSON.stringify(m)); } catch { /* private mode: memory lasts this visit only */ } },
};

let backend = local;
let cache = null;
const clean = (m) => Object.fromEntries(SLOTS.filter((s) => typeof m?.[s] === 'string' && m[s].trim()).map((s) => [s, m[s].trim()]));
const all = () => (cache ??= clean(backend.load()));

export const memory = {
  get(slot) { return SLOTS.includes(slot) ? all()[slot] ?? null : null; },
  set(slot, value) {
    if (!SLOTS.includes(slot)) return false;
    const m = { ...all() };
    if (value == null || value === '') delete m[slot]; else m[slot] = String(value).trim();
    cache = m;
    backend.save(m);
    return true;
  },
  all() { return { ...all() }; },
  clear() { cache = {}; backend.save({}); },
};

export function useBackend(b) { backend = b || local; cache = null; }
