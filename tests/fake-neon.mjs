// In-memory fake of Neon's SQL-over-HTTP endpoint (a stubbed fetch). It implements exactly the
// statements lib/dbapi.js sends (Q) plus the migration's DDL, answers in Neon's wire format
// ({fields, rows} with text values, {results} for a batch) and rejects anything else with 400.
import { Q } from '../lib/dbapi.js';

const T = 25, B = 16, I4 = 23, I8 = 20, F4 = 700, I2 = 21;
const txt = (v) => (v === null || v === undefined ? null : typeof v === 'boolean' ? (v ? 't' : 'f') : String(v));
const res = (fields, rows) => ({ command: 'SELECT', rowCount: rows.length, fields: fields.map(([name, dataTypeID]) => ({ name, dataTypeID })), rows: rows.map((r) => r.map(txt)) });
const none = () => ({ command: 'OK', rowCount: 0, fields: [], rows: [] });
const n = (v) => (v === null ? null : Number(v));

export function createFakeNeon({ connectionString } = {}) {
  const t = { drivers: new Map(), fleets: new Map(), fleet_drivers: [], trips: new Map(), alerts: new Map(), baselines: new Map() };
  const created = new Set();
  const calls = [];
  let mode = 'up'; // 'up' | 'down' (fetch rejects) | 'hang' (never answers) | 'error' (500)

  const H = {
    [Q.driver]: ([id]) => {
      const d = t.drivers.get(id);
      return res([['id', T], ['pin_hash', T], ['name', T], ['lang', T], ['role', T], ['sample', B], ['fails', I4], ['lock_ms', I8]],
        d ? [[d.id, d.pin_hash, d.name, d.lang, d.role, d.sample, d.fails, d.lock_ms]] : []);
    },
    [Q.addDriver]: ([id, pin_hash, name, lang, role, sample]) => {
      if (t.drivers.has(id)) return res([['id', T]], []);
      t.drivers.set(id, { id, pin_hash, name, lang, role, sample: sample === 'true', fails: 0, lock_ms: null });
      return res([['id', T]], [[id]]);
    },
    [Q.setFails]: ([id, fails, lock]) => { const d = t.drivers.get(id); if (d) { d.fails = Number(fails); d.lock_ms = lock === null ? null : Math.floor(Number(lock)); } return none(); },
    [Q.addFleet]: ([id, name, owner]) => { const f = t.fleets.get(id); if (f) f.owner_id = owner; else t.fleets.set(id, { id, name, owner_id: owner, sample: true }); return none(); },
    [Q.addFleetDriver]: ([fid, did, label]) => { if (!t.fleet_drivers.some((x) => x.fleet_id === fid && x.driver_id === did)) t.fleet_drivers.push({ fleet_id: fid, driver_id: did, label }); return none(); },
    [Q.sampleTrip]: (p) => { const old = t.trips.get(p[0]); t.trips.set(p[0], { ...(old || {}), ...trip(p), sample: true }); return none(); },
    [Q.addTrip]: (p) => { if (!t.trips.has(p[0])) t.trips.set(p[0], { ...trip(p), sample: false }); return none(); },
    [Q.addAlert]: ([id, driver_id, trip_id, at, level, sms_status]) => {
      const old = t.alerts.get(id);
      t.alerts.set(id, old ? { ...old, sms_status } : { id, driver_id, trip_id, at: Number(at), level, sms_status });
      return none();
    },
    [Q.baseline]: ([id]) => res([['hour_bucket', I2], ['latency_ms_median', I4], ['pace', F4], ['loudness', F4], ['n', I4]],
      [...t.baselines.values()].filter((b) => b.driver_id === id).sort((a, b) => a.hour - b.hour).map((b) => [b.hour, b.lat, b.pace, b.loud, b.n])),
    [Q.putBaseline]: ([id, hour, lat, pace, loud, cnt]) => { t.baselines.set(`${id}:${hour}`, { driver_id: id, hour: Number(hour), lat: n(lat), pace: n(pace), loud: n(loud), n: Number(cnt) }); return none(); },
    [Q.fleet]: ([owner, since]) => {
      const rows = [];
      for (const f of t.fleets.values()) {
        if (f.owner_id !== owner) continue;
        for (const fd of t.fleet_drivers.filter((x) => x.fleet_id === f.id)) {
          const d = t.drivers.get(fd.driver_id);
          if (!d) continue;
          const ts = [...t.trips.values()].filter((x) => x.driver_id === d.id && x.started_at > Number(since));
          const sum = (k) => ts.reduce((a, x) => a + x[k], 0);
          rows.push([d.id, fd.label ?? d.name, f.name, f.sample, ts.length, sum('alarms'), sum('ambers'), sum('checkins'),
            Math.round(ts.reduce((a, x) => a + (x.ended_at - x.started_at) / 1000, 0)), ts.length ? ts.every((x) => x.sample) : true]);
        }
      }
      rows.sort((a, b) => b[5] - a[5] || String(a[1]).localeCompare(String(b[1])));
      return res([['id', T], ['name', T], ['fleet', T], ['fleet_sample', B], ['nights', I4], ['alarms', I4], ['ambers', I4], ['checkins', I4], ['secs', I4], ['sample', B]], rows);
    },
    [Q.forget[0]]: ([id]) => { for (const [k, v] of t.alerts) if (v.driver_id === id) t.alerts.delete(k); return none(); },
    [Q.forget[1]]: ([id]) => { for (const [k, v] of t.trips) if (v.driver_id === id) t.trips.delete(k); return none(); },
    [Q.forget[2]]: ([id]) => { for (const [k, v] of t.baselines) if (v.driver_id === id) t.baselines.delete(k); return none(); },
    [Q.forget[3]]: ([id]) => { t.fleet_drivers = t.fleet_drivers.filter((x) => x.driver_id !== id); return none(); },
    [Q.forget[4]]: ([id]) => { for (const [k, v] of t.fleets) if (v.owner_id === id) { t.fleets.delete(k); t.fleet_drivers = t.fleet_drivers.filter((x) => x.fleet_id !== k); } return none(); },
    [Q.forget[5]]: ([id]) => { t.drivers.delete(id); return none(); },
  };
  function trip([id, driver_id, s, e, checkins, ambers, alarms, stops]) {
    return { id, driver_id, started_at: Number(s), ended_at: Number(e), checkins: Number(checkins), ambers: Number(ambers), alarms: Number(alarms), stops: Number(stops) };
  }

  function run({ query, params }) {
    if (!Array.isArray(params) || !params.every((p) => p === null || typeof p === 'string')) throw Object.assign(new Error('params must be text'), { code: '22P02' });
    const ddl = query.match(/^CREATE (TABLE|INDEX) IF NOT EXISTS (\w+)/);
    if (ddl) { created.add(ddl[2]); return none(); }
    const h = H[query];
    if (!h) throw Object.assign(new Error('unknown statement'), { code: '42601' });
    // a FK the real database would enforce: trips/alerts/baselines need the driver
    return h(params);
  }

  async function fetchImpl(url, opts = {}) {
    calls.push({ url, headers: opts.headers, body: opts.body });
    if (mode === 'down') throw new TypeError('fetch failed');
    if (mode === 'hang') return new Promise((_, reject) => opts.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    if (mode === 'error') return { ok: false, status: 500, json: async () => ({}), text: async () => 'boom' };
    const h = opts.headers || {};
    const bad = (msg) => ({ ok: false, status: 400, json: async () => ({ message: msg }), text: async () => msg });
    if (!/^https:\/\/api\.[^/]+\/sql$/.test(url)) return bad('wrong endpoint');
    if (h['Neon-Connection-String'] !== connectionString || h['Neon-Raw-Text-Output'] !== 'true' || h['Neon-Array-Mode'] !== 'true') return bad('headers');
    const body = JSON.parse(opts.body);
    try {
      if (Array.isArray(body.queries)) {
        const snap = structuredClone({ ...t, drivers: [...t.drivers], fleets: [...t.fleets], trips: [...t.trips], alerts: [...t.alerts], baselines: [...t.baselines] });
        try { const results = body.queries.map(run); return { ok: true, status: 200, json: async () => ({ results }) }; } catch (e) {
          // transaction: roll back
          t.drivers = new Map(snap.drivers); t.fleets = new Map(snap.fleets); t.trips = new Map(snap.trips); t.alerts = new Map(snap.alerts); t.baselines = new Map(snap.baselines); t.fleet_drivers = snap.fleet_drivers;
          throw e;
        }
      }
      const out = run(body);
      return { ok: true, status: 200, json: async () => out };
    } catch (e) { return bad(e.message); }
  }

  return { fetchImpl, tables: t, created, calls, setMode: (m) => { mode = m; } };
}
