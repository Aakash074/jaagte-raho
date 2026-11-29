// Vercel functions (api/*.js) run with mocked req/res. Public deployments must never call Twilio.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';

// a public deployment that someone wrongly gave Twilio keys and a DEMO_CONTACT
Object.assign(process.env, { VERCEL: '1', TWILIO_ACCOUNT_SID: 'ACfake000', TWILIO_AUTH_TOKEN: 'fake-token-never-shown', TWILIO_FROM: '+15550000000', DEMO_CONTACT: '9123456789' });
delete process.env.ALLOW_PUBLIC_SMS;
const calls = [];
globalThis.fetch = async (url) => { calls.push(String(url)); return { ok: true, status: 201, json: async () => ({ sid: 'SMx' }) }; };

const { default: config } = await import('../api/config.js');
const { default: alert } = await import('../api/alert.js');
const { createAlertService, smsEnv } = await import('../alerts.js');

function call(handler, { method = 'GET', body, raw, parsed, headers = {} } = {}) {
  return new Promise((resolve) => {
    const req = new PassThrough();
    Object.assign(req, { method, headers: { 'x-forwarded-for': '203.0.113.9', ...headers }, socket: { remoteAddress: '10.0.0.1' } });
    if (parsed !== undefined) req.body = parsed;
    const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { resolve({ status: this.statusCode, headers: this.headers, json: JSON.parse(b) }); } };
    handler(req, res);
    if (parsed === undefined) { if (raw !== undefined) req.end(raw); else if (body !== undefined) req.end(JSON.stringify(body)); else req.end(); }
  });
}
const alertBody = (o = {}) => ({ alertId: 'v1', tripId: 'vt1', name: 'राजू', contact: '9812345610', reason: 'no-answer', route: 'Nagpur → Hyderabad (NH44)', km: 12, time: Date.now(), ...o });

test('config on a public deployment: SMS off, no demo contact, no-store', async () => {
  const r = await call(config);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { sms: 'key not set', demoContact: false, publicDemo: true });
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal((await call(config, { method: 'POST' })).status, 405);
});

test('alert on a public deployment never calls Twilio: demo -> preview, real -> not set up', async () => {
  const demo = await call(alert, { method: 'POST', body: alertBody({ alertId: 'v-demo', tripId: 'vt-demo', contact: '9876543210', demo: true }) });
  assert.equal(demo.status, 200);
  assert.equal(demo.json.state, 'demo-off');
  assert.match(demo.json.text, /राजू/); // Indic name intact in the preview text
  const real = await call(alert, { method: 'POST', body: alertBody() });
  assert.equal(real.json.state, 'key-not-set');
  const parsed = await call(alert, { method: 'POST', parsed: alertBody({ alertId: 'v2', tripId: 'vt2' }) }); // Vercel pre-parsed body
  assert.equal(parsed.json.state, 'key-not-set');
  assert.equal(calls.length, 0, 'Twilio was called');
});

test('alert: method, json and size errors match server.js', async () => {
  assert.equal((await call(alert, { method: 'GET' })).status, 405);
  assert.equal((await call(alert, { method: 'POST', raw: '{bad' })).status, 400);
  assert.equal((await call(alert, { method: 'POST', raw: JSON.stringify({ pad: 'x'.repeat(9000) }) })).status, 413);
  assert.equal((await call(alert, { method: 'POST', body: { alertId: 'x' } })).status, 400);
});

test('the guard: only ALLOW_PUBLIC_SMS turns SMS on for a public deployment; local/docker unchanged', async () => {
  const keys = { TWILIO_ACCOUNT_SID: 'ACfake000', TWILIO_AUTH_TOKEN: 't', TWILIO_FROM: '+15550000000' };
  assert.equal(smsEnv({ VERCEL: '1', ...keys }).TWILIO_AUTH_TOKEN, undefined);
  assert.equal(smsEnv({ ...keys }).TWILIO_AUTH_TOKEN, 't'); // docker / local: unchanged
  let n = 0;
  const svc = createAlertService({ env: { VERCEL: '1', ALLOW_PUBLIC_SMS: '1', ...keys }, fetchImpl: async () => { n++; return { ok: true, status: 201, json: async () => ({ sid: 'SM1' }) }; } });
  assert.equal((await svc.send(alertBody({ alertId: 'g1', tripId: 'g1' }))).state, 'sent');
  assert.equal(n, 1);
});

test('vercel.json serves public/ statically; .vercelignore keeps secrets, tests and reviews out', () => {
  const v = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url)));
  assert.equal(v.outputDirectory, 'public');
  assert.ok(v.functions['api/alert.js'] && v.functions['api/config.js']);
  const ign = readFileSync(new URL('../.vercelignore', import.meta.url), 'utf8').split('\n');
  for (const k of ['.env', '.env.*', 'tests', 'reviews', 'node_modules']) assert.ok(ign.includes(k), k);
});
