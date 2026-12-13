// Postgres over HTTPS (Neon "SQL over HTTP"), with plain fetch. No dependencies.
//
// Protocol, as used by Neon's own driver (@neondatabase/serverless, src/http/index.ts and
// src/shims/net/index.ts, read 2026-12-13):
// - POST https://<host with its first label replaced by "api.">/sql
//   e.g. ep-cool-name-123-pooler.us-east-2.aws.neon.tech -> https://api.us-east-2.aws.neon.tech/sql
// - headers: Neon-Connection-String: <the postgres:// URL>, Neon-Raw-Text-Output: true,
//   Neon-Array-Mode: true (optional for a batch: Neon-Batch-Isolation-Level)
// - body: one query {query, params}, or a batch run as one transaction {queries: [{query, params}]}
// - answer 200: {fields: [{name, dataTypeID}], rows: [[text|null, ...]], command, rowCount}
//   (a batch: {results: [...]}). Values come back as Postgres text; we parse the few types we use.
//   400: {message, code, ...}; other statuses: text.
//
// The connection string is read from env only (DATABASE_URL, else POSTGRES_URL). It is never
// logged, returned or put in an error: every error thrown from here is the fixed string 'db'.
// Queries are parameterised ($1, $2 ...) only: callers never build SQL from input.

export const DB_TIMEOUT_MS = 4000;

export function connString(env = process.env) {
  return String(env.DATABASE_URL || env.POSTGRES_URL || '').trim();
}

// postgres://user:pass@ep-x.region.aws.neon.tech/db -> https://api.region.aws.neon.tech/sql
export function endpointOf(cs) {
  let u;
  try { u = new URL(cs); } catch { return null; }
  if (!/^postgres(ql)?:$/.test(u.protocol) || !u.hostname || !u.hostname.includes('.')) return null;
  return 'https://' + u.hostname.replace(/^[^.]+\./, 'api.') + '/sql';
}

export const dbConfigured = (env = process.env) => Boolean(endpointOf(connString(env)));

// Postgres text -> JS for the OIDs we read: bool, int2/4/8, float4/8, numeric
const INTS = new Set([20, 21, 23]);
const FLOATS = new Set([700, 701, 1700]);
function parseCol(v, oid) {
  if (v === null || v === undefined) return null;
  if (oid === 16) return v === 't' || v === true;
  if (INTS.has(oid) || FLOATS.has(oid)) { const n = Number(v); return Number.isFinite(n) ? n : null; }
  return v; // text, timestamptz (ISO-like text) ...
}
export function toRows(result) {
  const fields = Array.isArray(result?.fields) ? result.fields : [];
  const rows = Array.isArray(result?.rows) ? result.rows : [];
  return rows.map((r) => Object.fromEntries(fields.map((f, i) => [f.name, parseCol(Array.isArray(r) ? r[i] : r?.[f.name], f.dataTypeID)])));
}

const param = (p) => (p === null || p === undefined ? null : typeof p === 'object' ? JSON.stringify(p) : String(p));

export function createDb({ env = process.env, fetchImpl, timeoutMs = DB_TIMEOUT_MS } = {}) {
  const doFetch = fetchImpl || ((...a) => globalThis.fetch(...a));
  async function post(body, batch) {
    const cs = connString(env);
    const url = endpointOf(cs);
    if (!url) throw new Error('db');
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const headers = { 'Content-Type': 'application/json', 'Neon-Connection-String': cs, 'Neon-Raw-Text-Output': 'true', 'Neon-Array-Mode': 'true' };
      if (batch) headers['Neon-Batch-Isolation-Level'] = 'ReadCommitted';
      const r = await doFetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctl.signal });
      if (!r || !r.ok) throw new Error('db');
      return await r.json();
    } catch { throw new Error('db'); } finally { clearTimeout(t); }
  }
  const prep = (query, params = []) => ({ query: String(query), params: params.map(param) });
  return {
    configured: () => dbConfigured(env),
    // one statement -> rows (objects keyed by column name)
    async query(query, params = []) { return toRows(await post(prep(query, params), false)); },
    // several statements in one transaction -> [rows, rows, ...]
    async batch(list) {
      const out = await post({ queries: list.map(([q, p]) => prep(q, p)) }, true);
      if (!Array.isArray(out?.results)) throw new Error('db');
      return out.results.map(toRows);
    },
  };
}

// db/001_init.sql -> statements (split on ";" at a line end; the file has no functions or quotes with ";")
export function splitSql(text) {
  return String(text).split('\n').filter((l) => !/^\s*--/.test(l)).join('\n')
    .split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter(Boolean);
}
