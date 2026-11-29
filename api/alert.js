// POST /api/alert on Vercel: same validation, idempotency and limits as server.js. On a public deployment
// (VERCEL set, ALLOW_PUBLIC_SMS not set) alerts.js never calls Twilio: the demo gets its preview card and
// a real profile gets "SMS not set up" with the call link to its own contact.
import { alerts, send, body, clientIp } from './_shared.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  const { body: data, status } = await body(req);
  if (status === 413) return send(res, 413, { error: 'body too large' });
  if (status) return send(res, 400, { error: 'invalid json' });
  const out = await alerts().send(data, clientIp(req));
  if (out.state === 'invalid') return send(res, 400, { error: 'invalid alert' });
  console.log(`[alert] ${new Date().toISOString()} ${out.state}${out.duplicate ? ' (duplicate)' : ''}`);
  return send(res, 200, out);
}
