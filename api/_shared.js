// Shared by the Vercel functions (files starting with "_" are not routes). Same logic as server.js.
import { createAlertService } from '../alerts.js';
import { readJson } from '../server.js';

// one service per warm instance: idempotency and rate limits live in memory, as in server.js
let service = null;
export const alerts = () => (service ||= createAlertService({ env: process.env }));

export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}

// Vercel may already have parsed the body; otherwise read the stream with the same 8 KB limit as server.js
export async function body(req) {
  if (req.body !== undefined) {
    if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) {
      const raw = String(req.body);
      if (Buffer.byteLength(raw) > 8192) return { status: 413 };
      try { return { body: JSON.parse(raw) }; } catch { return { status: 400 }; }
    }
    return JSON.stringify(req.body).length > 8192 ? { status: 413 } : { body: req.body };
  }
  return readJson(req);
}

export const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
