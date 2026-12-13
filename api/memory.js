// /api/memory on Vercel (same logic as server.js, lib/memory.js):
//   POST /api/memory/session {phone, pin} -> {token}   (vercel.json rewrites it to ?op=session)
//   GET /api/memory -> {facts}; PUT {slot, value}; DELETE = forget me. Token: Authorization: Bearer.
import { body, clientIp, send } from './_shared.js';
import { createMemory, opOf, tokenOf } from '../lib/memory.js';

let service = null;
const memory = () => (service ||= createMemory({ env: process.env }));

export default async function handler(req, res) {
  const url = new URL(req.url || '/api/memory', 'http://local');
  const isSession = url.pathname.endsWith('/session') || url.searchParams.get('op') === 'session';
  const op = opOf(req.method, isSession);
  let input;
  if (op === 'session' || op === 'put') {
    const r = await body(req);
    if (r.status) return send(res, r.status === 413 ? 413 : 400, { error: r.status === 413 ? 'body too large' : 'invalid json' });
    input = r.body;
  }
  const out = await memory().handle({ op, token: tokenOf(req), body: input, ip: clientIp(req) });
  return send(res, out.status, out.body);
}
