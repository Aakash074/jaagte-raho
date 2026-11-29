// Jaagte Raho - small static server + one escalation endpoint.
// Runs with no .env and no keys: /api/alert then answers "SMS key not set"
// and the browser shows tel:/sms: links instead. No dependencies.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.wav': 'audio/wav',
};

export function twilioConfigured(env = process.env) {
  return Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM);
}

// Indian 10-digit mobile -> E.164. Returns null when it does not look like a phone number.
export function toE164(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(d)) return '+91' + d;
  if (/^91[6-9]\d{9}$/.test(d)) return '+' + d;
  if (/^0[6-9]\d{9}$/.test(d)) return '+91' + d.slice(1);
  return null;
}

export function alertText(a) {
  const when = a.time ? new Date(a.time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '';
  const where = a.lat && a.lon ? ` https://maps.google.com/?q=${Number(a.lat).toFixed(5)},${Number(a.lon).toFixed(5)}` : '';
  const route = a.route ? ` on ${a.route}` : '';
  return `Jaagte Raho: ${a.name || 'Driver'}${route} - ${a.reason || 'needs help'}${when ? ' at ' + when : ''}.${where} Please call him now.`.slice(0, 320);
}

async function sendAlert(a, env = process.env, fetchImpl = globalThis.fetch) {
  const text = alertText(a);
  const to = toE164(a.contact);
  if (!twilioConfigured(env)) return { sent: false, channel: 'none', note: 'SMS key not set', text, to };
  if (!to) return { sent: false, channel: 'twilio', note: 'contact number invalid', text, to };
  const sid = env.TWILIO_ACCOUNT_SID;
  const body = new URLSearchParams({ To: to, From: env.TWILIO_FROM, Body: text });
  try {
    const res = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${sid}:${env.TWILIO_AUTH_TOKEN}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
      signal: AbortSignal.timeout(8000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { sent: false, channel: 'twilio', note: `Twilio error ${res.status}: ${json.message || ''}`.trim(), text, to };
    return { sent: true, channel: 'twilio', note: 'SMS sent', id: json.sid, text, to };
  } catch (e) {
    return { sent: false, channel: 'twilio', note: 'Twilio unreachable: ' + e.message, text, to };
  }
}

function readJson(req, limit = 8192) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

export function createServer({ env = process.env, fetchImpl } = {}) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    try {
      if (url.pathname === '/api/health') return send(res, 200, { ok: true });
      if (url.pathname === '/api/config') return send(res, 200, { sms: twilioConfigured(env) ? 'twilio' : 'key not set' });
      if (url.pathname === '/api/alert') {
        if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
        const a = await readJson(req);
        const out = await sendAlert(a, env, fetchImpl);
        console.log(`[alert] ${new Date().toISOString()} ${out.note} :: ${out.text}`);
        return send(res, 200, out);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' });
      const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
      const file = path.normalize(path.join(ROOT, rel));
      if (!file.startsWith(ROOT + path.sep)) return send(res, 403, { error: 'forbidden' });
      const data = await fs.readFile(file).catch(() => null);
      if (!data) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      return send(res, 200, data, TYPES[path.extname(file)] || 'application/octet-stream');
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, '0.0.0.0', () => {
    console.log(`Jaagte Raho on http://localhost:${port}  (SMS: ${twilioConfigured() ? 'Twilio' : 'key not set'})`);
  });
}
