import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server.js';

async function withServer(opts, fn) {
  const srv = createServer(opts);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try { await fn(base); } finally { srv.close(); }
}

test('serves the app (not a default page) with no keys', () => withServer({ env: {} }, async (base) => {
  const res = await fetch(base + '/');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<title>Jaagte Raho — With you to every stop<\/title>/);
  assert.match(html, /og:image" content="https:\/\/jaagte-raho-mu\.vercel\.app\/og\.png"/);
  assert.match(html, /app\.js/);
  const cfg = await (await fetch(base + '/api/config')).json();
  assert.equal(cfg.sms, 'key not set');
  for (const f of ['/lines.json', '/stops.json', '/app.js', '/voice.js', '/lib/scoring.js', '/styles.css']) {
    assert.equal((await fetch(base + f)).status, 200, f);
  }
}));

test('alert endpoint answers "SMS not set up" without keys', () => withServer({ env: {} }, async (base) => {
  const out = await (await fetch(base + '/api/alert', { method: 'POST', body: JSON.stringify({ alertId: 'a', tripId: 't1', name: 'Ramesh', contact: '9812345610' }) })).json();
  assert.equal(out.state, 'key-not-set');
  assert.equal(out.reason, 'SMS not set up');
}));

// Regression (bug bash P2-14/15): null body -> 400 without error text; > 8 KB -> 413, not a reset.
test('alert endpoint: 400 for null / malformed, 413 for oversized bodies', () => withServer({ env: {} }, async (base) => {
  for (const body of ['null', '{"alertId":{"toString":1}}', 'not json', '[]']) {
    const res = await fetch(base + '/api/alert', { method: 'POST', body });
    assert.equal(res.status, 400, body);
    const txt = await res.text();
    assert.ok(!/Cannot|TypeError|properties/.test(txt), txt);
  }
  const big = await fetch(base + '/api/alert', { method: 'POST', body: 'x'.repeat(200_000) });
  assert.equal(big.status, 413);
}));

test('config reports Twilio when keys exist, without exposing them', () => withServer({ env: { TWILIO_ACCOUNT_SID: 'ACx', TWILIO_AUTH_TOKEN: 'secret', TWILIO_FROM: '+1555' } }, async (base) => {
  const txt = await (await fetch(base + '/api/config')).text();
  assert.match(txt, /twilio/);
  assert.ok(!txt.includes('secret'));
}));

test('blocks path traversal and bad methods', () => withServer({ env: {} }, async (base) => {
  assert.notEqual((await fetch(base + '/..%2f..%2fserver.js')).status, 200);
  assert.equal((await fetch(base + '/api/alert')).status, 405);
  assert.equal((await fetch(base + '/', { method: 'DELETE' })).status, 405);
  assert.equal((await fetch(base + '/nope.js')).status, 404);
}));
