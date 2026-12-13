// His own baseline, kept across trips on this phone (W2). Pure logic, storage injected, never throws.
//
// - Per profile (signed-in account number, else one local profile) we keep the last N=60 scored replies
//   as plain numbers only: [time ms, trip start ms, latency ms, words/s, relative loudness].
//   No audio, no transcripts, no words.
// - A trip uses it only once there are >= 10 replies from >= 2 earlier trips. Then the 2 start-of-trip
//   answers still run, and the trip baseline is 0.7 x learned + 0.3 x today, so a driver who is clearly
//   off today still shows.
// - Night hour bands (22-24, 0-2, 2-4, 4-6): the band's medians when it has enough replies, else overall.
// - Safety: the learned latency is clamped to LEARNED_LATENCY_MAX_MS, and lib/scoring.js keeps its
//   absolute latency caps (full points only <= 4 s, no points > 6 s => never "no change"), so a slow
//   learned baseline can never hide an absolutely slow reply. Silence/alarm/SMS timing never reads this.
// - The demo driver gets a deterministic SAMPLE record (labelled "sample"), never written to storage.

export const BASELINE_KEY = 'jr.baseline';
export const MAX_REPLIES = 60;
export const MIN_REPLIES = 10;
export const MIN_TRIPS = 2;
export const MIN_BAND_REPLIES = 5;
export const W_LEARNED = 0.7;
export const W_TODAY = 0.3;
export const LEARNED_LATENCY_MAX_MS = 4000; // never above scoring's absolute full-points cap
export const RECORD_LATENCY_MAX_MS = 6000;  // same cut as computeBaseline: slower replies never teach the baseline
export const BANDS = ['22-24', '0-2', '2-4', '4-6'];

// 22,23 -> '22-24'; 0,1 -> '0-2'; 2,3 -> '2-4'; 4,5 -> '4-6'; daytime -> null (overall only)
export function bandOf(when) {
  const h = typeof when === 'number' && when >= 0 && when < 24 && Number.isInteger(when) ? when : new Date(when).getHours();
  if (h === 22 || h === 23) return '22-24';
  if (h >= 0 && h < 6) return BANDS[1 + Math.floor(h / 2)];
  return null;
}

export function median(xs) {
  const v = (xs || []).filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const pos = (x) => (num(x) != null && x > 0 ? x : null);
const r2 = (n) => Math.round(n * 100) / 100;
const r4 = (n) => Math.round(n * 10000) / 10000;

// A stored row is valid only if it is an array of numbers/nulls with a time, a trip and a latency.
function validRow(r) {
  return Array.isArray(r) && r.length === 5 && r.every((x) => x === null || num(x) != null)
    && num(r[0]) != null && num(r[1]) != null && pos(r[2]) != null && r[2] < RECORD_LATENCY_MAX_MS;
}

export function profileId(session) {
  const n = session && typeof session.number === 'string' && /^\d{10}$/.test(session.number) && session.role !== 'fleet' ? session.number : null;
  return n ? `acct:${n}` : 'local';
}

function readAll(storage) {
  try {
    const raw = storage?.getItem(BASELINE_KEY);
    if (raw == null) return { v: 1, profiles: {} };
    const o = JSON.parse(raw);
    if (!o || typeof o !== 'object' || o.v !== 1 || !o.profiles || typeof o.profiles !== 'object' || Array.isArray(o.profiles)) return { v: 1, profiles: {} };
    return o;
  } catch { return { v: 1, profiles: {} }; }
}

// The rows for one profile; anything corrupt is dropped, never thrown.
export function loadRecord(storage, id) {
  const p = readAll(storage).profiles[id];
  const rows = p && Array.isArray(p.r) ? p.r.filter(validRow) : [];
  return { r: rows.slice(-MAX_REPLIES) };
}

// Should this reply teach his baseline? Voice replies only, measured, not simulated, not the demo.
// Start-of-trip answers count; later check-ins only when they read "no change" (steady band),
// so a sleepy stretch can never drag his normal towards sleepy.
export function shouldRecord(m, { band = null, calibrating = false, demo = false } = {}) {
  if (!m || demo || m.typed || m.simulated || m.offline) return false;
  const lat = pos(m.latencyMs);
  if (lat == null || lat >= RECORD_LATENCY_MAX_MS) return false;
  return calibrating || band === 'steady';
}

export function rowOf(m, { t, trip }) {
  const wps = !m.noisy && (m.words ?? 0) >= 3 ? pos(m.wps) : null;
  const loud = !m.noisy ? pos(m.loudness) : null;
  return [Math.round(t), Math.round(trip), Math.round(m.latencyMs), wps == null ? null : r2(wps), loud == null ? null : r4(loud)];
}

// Append one reply (rolling, last MAX_REPLIES). Returns the new record; storage errors are swallowed.
export function recordReply(storage, id, m, { t = Date.now(), trip, band = null, calibrating = false, demo = false } = {}) {
  if (!shouldRecord(m, { band, calibrating, demo }) || num(trip) == null) return null;
  const row = rowOf(m, { t, trip });
  if (!validRow(row)) return null;
  const all = readAll(storage);
  const rec = loadRecord(storage, id);
  rec.r = [...rec.r, row].slice(-MAX_REPLIES);
  all.profiles = { ...all.profiles, [id]: rec };
  try { storage?.setItem(BASELINE_KEY, JSON.stringify(all)); } catch { /* storage off: this trip only */ }
  return rec;
}

function medians(rows) {
  return {
    latencyMs: median(rows.map((r) => r[2])),
    wps: median(rows.map((r) => r[3])),
    loudness: median(rows.map((r) => r[4])),
    n: rows.length,
  };
}

// { replies, trips, overall, bands: { '22-24': {...}, ... } } with medians per metric
export function summarize(rec) {
  const rows = (rec?.r || []).filter(validRow);
  const bands = {};
  for (const b of BANDS) bands[b] = medians(rows.filter((r) => bandOf(r[0]) === b));
  return { replies: rows.length, trips: new Set(rows.map((r) => r[1])).size, overall: medians(rows), bands };
}

// The learned baseline for a trip starting at `when`, or null under the threshold.
export function learnedBaseline(rec, when = Date.now(), { sample = false } = {}) {
  const s = summarize(rec);
  if (s.replies < MIN_REPLIES || s.trips < MIN_TRIPS) return null;
  const band = bandOf(when);
  const b = band ? s.bands[band] : null;
  const useBand = Boolean(b && b.n >= MIN_BAND_REPLIES);
  const src = useBand ? b : s.overall;
  const pick = (k) => (src[k] != null ? src[k] : s.overall[k]);
  const lat = pick('latencyMs');
  return {
    latencyMs: lat == null ? null : Math.min(Math.round(lat), LEARNED_LATENCY_MAX_MS),
    wps: pick('wps') == null ? null : r2(pick('wps')),
    loudness: pick('loudness') == null ? null : r4(pick('loudness')),
    source: useBand ? 'band' : 'overall', band: useBand ? band : null,
    replies: s.replies, trips: s.trips, sample: Boolean(sample),
  };
}

// The trip baseline: 0.7 learned + 0.3 today's 2 start answers (computeBaseline output). Pauses and
// energy peaks stay today's. Latency is clamped so the learned part can never loosen scoring's caps.
export function blendBaseline(learned, today) {
  if (!today) return today;
  if (!learned) return today;
  const mix = (a, b, round) => {
    if (a == null) return b;
    if (b == null) return a;
    return round(W_LEARNED * a + W_TODAY * b);
  };
  const lat = mix(learned.latencyMs, today.latencyMs, Math.round);
  return {
    ...today,
    latencyMs: lat == null ? lat : Math.min(lat, LEARNED_LATENCY_MAX_MS),
    wps: mix(learned.wps, today.wps, r2),
    loudness: mix(learned.loudness, today.loudness, r4),
  };
}

// "Forget me": every profile's rows go.
export function forgetAll(storage) {
  try { storage?.removeItem(BASELINE_KEY); return true; } catch { return false; }
}

// The demo driver's SAMPLE: 41 replies over 3 trips, fixed numbers (no randomness), never stored.
export const SAMPLE_TRIPS = 3;
export const SAMPLE_REPLIES = 41;
export function sampleRecord() {
  const day = Date.UTC(2026, 0, 5, 17, 0); // fixed epoch: 22:30 IST
  const rows = [];
  for (let i = 0; i < SAMPLE_REPLIES; i++) {
    const trip = i % SAMPLE_TRIPS;
    const tripStart = day + trip * 86_400_000;
    const t = tripStart + (Math.floor(i / SAMPLE_TRIPS) * 15) * 60_000;
    rows.push([t, tripStart, 1200 + ((i * 37) % 400), r2(1.9 + ((i * 13) % 40) / 100), null]);
  }
  return { r: rows };
}

// Short line for the judge view / trip log Details.
export function baselineNote(learned) {
  if (!learned) return null;
  return `Baseline from ${learned.trips} trips · ${learned.replies} replies${learned.sample ? ' · SAMPLE (demo, not saved)' : ''}`;
}
