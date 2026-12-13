// /api/db on Vercel (same logic as server.js, lib/dbapi.js). vercel.json rewrites /api/db/<op> to ?op=<op>.
//   GET status · POST lookup | signup | signin | signout | trip | alert · GET/PUT baseline · GET fleet · DELETE me
import { body, clientIp, send } from './_shared.js';
import { createDbApi, opOf, segOf, cookieOf, NEEDS_BODY, adminTokenOf } from '../lib/dbapi.js';

let service = null;
const api = () => (service ||= createDbApi({ env: process.env }));

export default async function handler(req, res) {
  const url = new URL(req.url || '/api/db', 'http://local');
  const op = opOf(segOf(url), req.method);
  let input;
  if (NEEDS_BODY.has(op)) {
    const r = await body(req);
    if (r.status) return send(res, r.status === 413 ? 413 : 400, { error: r.status === 413 ? 'body too large' : 'invalid json' });
    input = r.body;
  }
  const out = await api().handle({ op, cookie: cookieOf(req), body: input, ip: clientIp(req), adminToken: adminTokenOf(req) });
  if (out.cookie) res.setHeader('Set-Cookie', out.cookie);
  return send(res, out.status, out.body);
}
