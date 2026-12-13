// Jaagte Raho - small static server plus the /api routes (alert, config, tts, stt, memory).
// Runs with no .env and no keys: /api/alert then answers "SMS not set up"
// and the browser shows tel:/sms: links instead. No dependencies.
// Credentials are read from the environment only and never logged or returned.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createAlertService, twilioConfigured, toE164, smsEnv } from './alerts.js';
import { createSarvam, voiceConfigBody, readRaw, writeAnswer } from './lib/sarvam.js';
import { firebaseConfigBody } from './lib/firebase.js';
import { createMemory, opOf, tokenOf } from './lib/memory.js';
import { createDbApi, opOf as dbOpOf, segOf, cookieOf, NEEDS_BODY, adminTokenOf } from './lib/dbapi.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
};

// Reads a JSON body. Over the limit, the rest is drained (not reset) and the caller answers 413.
export function configBody(rawEnv = process.env) {
  const env = smsEnv(rawEnv);
  return { sms: twilioConfigured(env) ? 'twilio' : 'key not set', demoContact: Boolean(toE164(env.DEMO_CONTACT || '')), ...(env.PUBLIC_SMS_OFF ? { publicDemo: true } : {}) };
}

export function readJson(req, limit = 8192) {
  return new Promise((resolve) => {
    let size = 0;
    let tooBig = false;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { tooBig = true; if (size > 50 * 1024 * 1024) req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (tooBig) return resolve({ status: 413 });
      try { resolve({ body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); } catch { resolve({ status: 400 }); }
    });
    req.on('error', () => resolve({ status: 400 }));
  });
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

export function createServer({ env = process.env, fetchImpl, now } = {}) {
  const alerts = createAlertService({ env, fetchImpl, now });
  const sarvam = createSarvam({ env, fetchImpl, now });
  const memory = createMemory({ env, fetchImpl, now });
  const dbApi = createDbApi({ env, fetchImpl, now });
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    try {
      if (url.pathname === '/api/health') return send(res, 200, { ok: true });
      if (url.pathname === '/api/config') return send(res, 200, configBody(env));
      if (url.pathname === '/api/voice-config') return send(res, 200, voiceConfigBody(env));
      if (url.pathname === '/api/firebase-config') return send(res, 200, firebaseConfigBody(env));
      if (url.pathname === '/api/tts' || url.pathname === '/api/stt') {
        if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
        const ip = req.socket.remoteAddress || 'unknown';
        if (url.pathname === '/api/tts') {
          const { body, status } = await readJson(req);
          if (status) return send(res, status === 413 ? 413 : 400, { error: status === 413 ? 'body too large' : 'invalid json' });
          return writeAnswer(res, await sarvam.tts(body, ip));
        }
        const { body, status } = await readRaw(req);
        if (status) return send(res, status === 413 ? 413 : 400, { error: status === 413 ? 'clip too long' : 'bad body' });
        return writeAnswer(res, await sarvam.stt(body, { lang: url.searchParams.get('lang') || '', type: req.headers['content-type'] }, ip));
      }
      if (url.pathname === '/api/memory' || url.pathname === '/api/memory/session') {
        const op = opOf(req.method, url.pathname === '/api/memory/session');
        let input;
        if (op === 'session' || op === 'put') {
          const { body, status } = await readJson(req);
          if (status) return send(res, status === 413 ? 413 : 400, { error: status === 413 ? 'body too large' : 'invalid json' });
          input = body;
        }
        const out = await memory.handle({ op, token: tokenOf(req), body: input, ip: req.socket.remoteAddress || 'unknown' });
        return send(res, out.status, out.body);
      }
      if (url.pathname === '/api/db' || url.pathname.startsWith('/api/db/')) {
        const op = dbOpOf(segOf(url), req.method);
        let input;
        if (NEEDS_BODY.has(op)) {
          const { body, status } = await readJson(req);
          if (status) return send(res, status === 413 ? 413 : 400, { error: status === 413 ? 'body too large' : 'invalid json' });
          input = body;
        }
        const out = await dbApi.handle({ op, cookie: cookieOf(req), body: input, ip: req.socket.remoteAddress || 'unknown', adminToken: adminTokenOf(req) });
        if (out.cookie) res.setHeader('Set-Cookie', out.cookie);
        return send(res, out.status, out.body);
      }
      if (url.pathname === '/api/alert') {
        if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
        const { body, status } = await readJson(req);
        if (status === 413) return send(res, 413, { error: 'body too large' });
        if (status) return send(res, 400, { error: 'invalid json' });
        const out = await alerts.send(body, req.socket.remoteAddress || 'unknown');
        if (out.state === 'invalid') return send(res, 400, { error: 'invalid alert' });
        console.log(`[alert] ${new Date().toISOString()} ${out.state}${out.duplicate ? ' (duplicate)' : ''}: ${out.reason || 'sms ' + out.sidLast4}`);
        return send(res, 200, out);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' });
      const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
      const file = path.normalize(path.join(ROOT, rel));
      if (!file.startsWith(ROOT + path.sep)) return send(res, 403, { error: 'forbidden' });
      const data = await fs.readFile(file).catch(() => null);
      if (!data) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      return send(res, 200, data, TYPES[path.extname(file)] || 'application/octet-stream');
    } catch {
      return send(res, 400, { error: 'bad request' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, '0.0.0.0', () => {
    console.log(`Jaagte Raho on http://localhost:${port}  (SMS: ${twilioConfigured() ? 'Twilio configured' : 'key not set'})`);
  });
}
