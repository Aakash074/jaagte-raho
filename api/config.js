// GET /api/config on Vercel: same answer as server.js (on a public deployment SMS is always "key not set").
import { configBody } from '../server.js';
import { send } from './_shared.js';

export default function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'GET only' });
  return send(res, 200, configBody(process.env));
}
