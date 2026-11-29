import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlertService, alertText, toE164, twilioReason, RATE_MS } from '../alerts.js';
import { smsView, contactLinks, maskPhone } from '../public/lib/sms.js';

const ENV = { TWILIO_ACCOUNT_SID: 'ACfake000', TWILIO_AUTH_TOKEN: 'fake-token-never-shown', TWILIO_FROM: '+15550000000' };
const alert = (o = {}) => ({ alertId: 'a1', tripId: 't1', name: 'Raju', contact: '9876543210', reason: 'no-answer', route: 'Nagpur → Hyderabad (NH44)', km: 48, time: Date.UTC(2026, 10, 29, 21, 14), ...o });

function mockFetch(responses) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, opts });
    const r = responses[Math.min(calls.length - 1, responses.length - 1)];
    if (r instanceof Error) throw r;
    return { ok: r.status < 400, status: r.status, json: async () => r.body };
  };
  fn.calls = calls;
  return fn;
}

test('no keys: key-not-set, nothing fetched', async () => {
  const f = mockFetch([{ status: 201, body: {} }]);
  const out = await createAlertService({ env: {}, fetchImpl: f }).send(alert());
  assert.equal(out.state, 'key-not-set');
  assert.equal(f.calls.length, 0);
});

test('sent: posts to Twilio with basic auth, returns last 4 of the SID only', async () => {
  const f = mockFetch([{ status: 201, body: { sid: 'SM0123456789abcdef' } }]);
  const out = await createAlertService({ env: ENV, fetchImpl: f }).send(alert());
  assert.equal(out.state, 'sent');
  assert.equal(out.sidLast4, 'cdef');
  assert.equal(f.calls.length, 1);
  assert.match(f.calls[0].url, /Accounts\/ACfake000\/Messages\.json$/);
  const body = new URLSearchParams(f.calls[0].opts.body.toString());
  assert.equal(body.get('To'), '+919876543210');
  assert.ok(!JSON.stringify(out).includes('fake-token-never-shown'));
});

test('idempotent per alert id: a second send of the same alert never sends again', async () => {
  const f = mockFetch([{ status: 201, body: { sid: 'SMaaaa1111' } }]);
  const svc = createAlertService({ env: ENV, fetchImpl: f });
  const [a, b] = await Promise.all([svc.send(alert()), svc.send(alert())]);
  assert.equal(f.calls.length, 1);
  assert.equal(a.state, 'sent');
  assert.equal(b.duplicate, true);
  const c = await svc.send(alert());
  assert.equal(c.duplicate, true);
  assert.equal(f.calls.length, 1);
});

test('rate limit: one SMS per trip per 5 minutes', async () => {
  let now = 1_000_000;
  const f = mockFetch([{ status: 201, body: { sid: 'SM1' } }]);
  const svc = createAlertService({ env: ENV, fetchImpl: f, now: () => now });
  assert.equal((await svc.send(alert({ alertId: 'x1' }))).state, 'sent');
  now += 60_000;
  const second = await svc.send(alert({ alertId: 'x2' }));
  assert.equal(second.state, 'rate-limited');
  assert.equal(f.calls.length, 1);
  now += RATE_MS;
  assert.equal((await svc.send(alert({ alertId: 'x3' }))).state, 'sent');
  // a different trip is not limited by this one
  assert.equal((await svc.send(alert({ alertId: 'y1', tripId: 't2' }))).state, 'sent');
});

test('one retry on network error / 5xx, then success', async () => {
  const f = mockFetch([new Error('ECONNRESET'), { status: 201, body: { sid: 'SMretry0001' } }]);
  const out = await createAlertService({ env: ENV, fetchImpl: f }).send(alert());
  assert.equal(out.state, 'sent');
  assert.equal(out.attempts, 2);
});

test('at most one retry: two failures give a plain network reason', async () => {
  const f = mockFetch([new Error('down'), new Error('down'), { status: 201, body: {} }]);
  const out = await createAlertService({ env: ENV, fetchImpl: f }).send(alert());
  assert.equal(out.state, 'failed');
  assert.equal(f.calls.length, 2);
  assert.match(out.reason, /network/);
});

test('4xx is not retried; reason comes from the Twilio code only', async () => {
  const f = mockFetch([{ status: 400, body: { code: 21608, message: 'raw text with secrets ACfake000' } }]);
  const out = await createAlertService({ env: ENV, fetchImpl: f }).send(alert());
  assert.equal(out.state, 'failed');
  assert.equal(f.calls.length, 1);
  assert.equal(out.reason, 'Trial account: this number is not verified in Twilio yet');
  assert.ok(!JSON.stringify(out).includes('raw text'));
  assert.equal(twilioReason(99999), 'Twilio error 99999');
  assert.equal(twilioReason(null, 503), 'Twilio returned HTTP 503');
});

test('a failed alert can be retried later with the same id; a bad number fails without fetching', async () => {
  const f = mockFetch([{ status: 400, body: { code: 21211 } }, { status: 201, body: { sid: 'SMok' } }]);
  const svc = createAlertService({ env: ENV, fetchImpl: f });
  assert.equal((await svc.send(alert())).state, 'failed');
  assert.equal((await svc.send(alert())).state, 'sent');
  const bad = await svc.send(alert({ alertId: 'b', contact: '12345' }));
  assert.equal(bad.state, 'failed');
  assert.equal(f.calls.length, 2);
});

test('SMS text is Hindi + English, carries no transcript, and is short', () => {
  const t = alertText(alert());
  assert.match(t, /jawab nahi diya \/ did not answer the check-in/);
  assert.match(t, /Raju/);
  assert.match(t, /approx km 48/);
  assert.match(t, /IST/);
  assert.ok(t.length <= 320);
  assert.match(alertText(alert({ reason: 'help' })), /madad maangi/);
});

test('E.164 for Indian mobiles', () => {
  assert.equal(toE164('98765 43210'), '+919876543210');
  assert.equal(toE164('09876543210'), '+919876543210');
  assert.equal(toE164('919876543210'), '+919876543210');
  assert.equal(toE164('12345'), null);
});

test('screen wording per SMS state is honest', () => {
  assert.match(smsView({ state: 'key-not-set' }, '9876543210').title, /SMS key not set/);
  assert.equal(smsView({ state: 'sending' }, '9876543210').links, false);
  const sent = smsView({ state: 'sent', sidLast4: 'cdef', sentAt: Date.UTC(2026, 10, 29, 21, 14) }, '9876543210', { timeZone: 'Asia/Kolkata' });
  assert.match(sent.title, /SMS sent to 98xxxxxx10 at 02:44/);
  assert.match(sent.detail, /cdef/);
  const failed = smsView({ state: 'failed', reason: 'Phone number is not valid' }, '9876543210');
  assert.equal(failed.links, true);
  assert.equal(failed.detail, 'Phone number is not valid');
  assert.equal(smsView(null), null);
  assert.equal(maskPhone('9876543210'), '98xxxxxx10');
  assert.equal(contactLinks('9876543210', 'hi').tel, 'tel:+919876543210');
  assert.equal(contactLinks('123'), null);
});
