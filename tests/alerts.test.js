import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlertService, alertText, toE164, twilioReason, validateAlert, RATE_MS, GLOBAL_WINDOW_MS } from '../alerts.js';
import { smsView, contactLinks, maskPhone } from '../public/lib/sms.js';

const ENV = { TWILIO_ACCOUNT_SID: 'ACfake000', TWILIO_AUTH_TOKEN: 'fake-token-never-shown', TWILIO_FROM: '+15550000000' };
const alert = (o = {}) => ({ alertId: 'a1', tripId: 't1', name: 'Ramesh', contact: '9812345610', reason: 'no-answer', route: 'Nagpur → Hyderabad (NH44)', km: 48, time: Date.UTC(2026, 10, 29, 21, 14), ...o });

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
  assert.equal(body.get('To'), '+919812345610');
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
  assert.equal((await svc.send(alert({ alertId: 'x1' }), 'ip1')).state, 'sent');
  now += 60_000;
  const second = await svc.send(alert({ alertId: 'x2' }), 'ip2');
  assert.equal(second.state, 'rate-limited');
  assert.equal(f.calls.length, 1);
  now += RATE_MS;
  assert.equal((await svc.send(alert({ alertId: 'x3' }), 'ip3')).state, 'sent');
  // a different trip is not limited by this one
  assert.equal((await svc.send(alert({ alertId: 'y1', tripId: 't2' }), 'ip4')).state, 'sent');
});

// Regression (bug bash P2-17): 4 concurrent posts for the same trip send exactly 1 SMS.
test('concurrent alerts for one trip are reserved before the send', async () => {
  const f = mockFetch([{ status: 201, body: { sid: 'SMc' } }]);
  const svc = createAlertService({ env: ENV, fetchImpl: f });
  const outs = await Promise.all([1, 2, 3, 4].map((i) => svc.send(alert({ alertId: 'c' + i }), 'ip' + i)));
  assert.equal(f.calls.length, 1);
  assert.equal(outs.filter((o) => o.state === 'sent').length, 1);
});

// Regression (bug bash P2-17): a fresh tripId per request does not bypass the limits.
test('server-wide limit of 3 SMS per 10 minutes and 2 per IP', async () => {
  let now = 5_000_000;
  const f = mockFetch([{ status: 201, body: { sid: 'SMg' } }]);
  const svc = createAlertService({ env: ENV, fetchImpl: f, now: () => now });
  const states = [];
  for (let i = 0; i < 3; i++) states.push((await svc.send(alert({ alertId: 'ip' + i, tripId: 'tA' + i }), 'same-ip')).state);
  assert.deepEqual(states, ['sent', 'sent', 'limit']); // device limit, not 'already sent for this trip'
  const g = [];
  for (let i = 0; i < 3; i++) g.push((await svc.send(alert({ alertId: 'g' + i, tripId: 'tB' + i }), 'other' + i)).state);
  assert.deepEqual(g, ['sent', 'limit', 'limit']);
  assert.equal(f.calls.length, 3);
  now += GLOBAL_WINDOW_MS;
  assert.equal((await svc.send(alert({ alertId: 'later', tripId: 'tC' }), 'new-ip')).state, 'sent');
});

test('a failed send releases its reservation', async () => {
  const f = mockFetch([{ status: 400, body: { code: 21608 } }, { status: 201, body: { sid: 'SMok' } }]);
  const svc = createAlertService({ env: ENV, fetchImpl: f });
  assert.equal((await svc.send(alert({ alertId: 'f1' }), 'ip')).state, 'failed');
  assert.equal((await svc.send(alert({ alertId: 'f2' }), 'ip')).state, 'sent');
});

// Regression (bug bash P2-17): the number is pinned to the trip.
test('contact is pinned to the trip on first use', async () => {
  const f = mockFetch([{ status: 201, body: { sid: 'SMp' } }]);
  const svc = createAlertService({ env: ENV, fetchImpl: f, rateMs: 0 });
  assert.equal((await svc.send(alert({ alertId: 'p1' }), 'a')).state, 'sent');
  const other = await svc.send(alert({ alertId: 'p2', contact: '9123456789' }), 'b');
  assert.equal(other.state, 'failed');
  assert.match(other.reason, /does not match/);
});

// Regression (bug bash P2-18): "madad" right after an automatic alert may send once more.
test('help bypasses the per-trip limit once', async () => {
  let now = 9_000_000;
  const f = mockFetch([{ status: 201, body: { sid: 'SMh' } }]);
  const svc = createAlertService({ env: ENV, fetchImpl: f, now: () => now });
  assert.equal((await svc.send(alert({ alertId: 'h0' }), 'a')).state, 'sent');
  now += 1000;
  assert.equal((await svc.send(alert({ alertId: 'h1', reason: 'help' }), 'b')).state, 'sent');
  now += 1000;
  assert.equal((await svc.send(alert({ alertId: 'h2', reason: 'help' }), 'c')).state, 'rate-limited');
});

// Regression (bug bash P2-14/16): malformed bodies are rejected; bad dates never reach the text.
test('strict validation of the alert body', () => {
  for (const bad of [null, [], 'x', 5, { alertId: { toString: 1 } }, alert({ alertId: 'a b' }), alert({ tripId: undefined }),
    alert({ name: { x: 1 } }), alert({ reason: 'party' }), alert({ km: 'far' }), alert({ contact: 98765 })]) {
    assert.equal(validateAlert(bad), null, JSON.stringify(bad));
  }
  const v = validateAlert(alert({ time: 1e20 }), Date.UTC(2026, 10, 29, 21, 0));
  assert.equal(v.time, Date.UTC(2026, 10, 29, 21, 0));
  assert.ok(!alertText(validateAlert(alert({ time: '2026-13-45' }))).includes('Invalid'));
});

test('invalid alerts never reach Twilio', async () => {
  const f = mockFetch([{ status: 201, body: { sid: 'SMx' } }]);
  const out = await createAlertService({ env: ENV, fetchImpl: f }).send(null);
  assert.equal(out.state, 'invalid');
  assert.equal(f.calls.length, 0);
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
  assert.match(t, /Ramesh/);
  assert.match(t, /approx km 48/);
  assert.match(t, /IST/);
  assert.ok(t.length <= 320);
  assert.match(alertText(alert({ reason: 'help' })), /madad maangi/);
});

test('E.164 for Indian mobiles', () => {
  assert.equal(toE164('98123 45610'), '+919812345610');
  assert.equal(toE164('09812345610'), '+919812345610');
  assert.equal(toE164('919812345610'), '+919812345610');
  assert.equal(toE164('12345'), null);
});

test('screen wording per SMS state is honest', () => {
  assert.match(smsView({ state: 'key-not-set' }, '9812345610').title, /SMS not set up/);
  assert.equal(smsView({ state: 'sending' }, '9812345610').links, false);
  const sent = smsView({ state: 'sent', sidLast4: 'cdef', sentAt: Date.UTC(2026, 10, 29, 21, 14) }, '9812345610', { timeZone: 'Asia/Kolkata' });
  assert.match(sent.title, /SMS sent to 98xxxxxx10 at 02:44/);
  assert.match(sent.detail, /cdef/);
  const failed = smsView({ state: 'failed', reason: 'Phone number is not valid' }, '9812345610');
  assert.equal(failed.links, true);
  assert.equal(failed.detail, 'Phone number is not valid');
  assert.equal(smsView(null), null);
  assert.equal(maskPhone('9812345610'), '98xxxxxx10');
  assert.equal(contactLinks('9812345610', 'hi').tel, 'tel:+919812345610');
  assert.equal(contactLinks('123'), null);
});

test('server/device limit is told truthfully on screen', () => {
  const v = smsView({ state: 'limit' }, '9812345610');
  assert.match(v.title, /SMS limit reached/);
  assert.equal(v.links, true);
});

test('P0 demo: the demo profile never texts its preset number', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 201, json: async () => ({ sid: 'SMdemo0001' }) }; };
  const svc = createAlertService({ env: ENV, fetchImpl });
  const off = await svc.send(alert({ alertId: 'd1', tripId: 'td', contact: '9876543210', demo: true }));
  assert.equal(off.state, 'demo-off');
  assert.match(off.reason, /DEMO_CONTACT/);
  // the preset number without the flag is refused too
  assert.equal((await svc.send(alert({ alertId: 'd2', tripId: 'td2', contact: '9876543210' }))).state, 'demo-off');
  assert.equal(calls.length, 0);
});

test('P0 demo: with DEMO_CONTACT set, a demo alert goes only to DEMO_CONTACT', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 201, json: async () => ({ sid: 'SMdemo0002' }) }; };
  const svc = createAlertService({ env: { ...ENV, DEMO_CONTACT: '9123456789' }, fetchImpl });
  const out = await svc.send(alert({ alertId: 'd3', tripId: 'td3', contact: '9876543210', demo: true }));
  assert.equal(out.state, 'sent');
  assert.equal(calls.length, 1);
  const body = new URLSearchParams(calls[0].opts.body.toString());
  assert.equal(body.get('To'), '+919123456789');
  assert.doesNotMatch(calls[0].opts.body.toString(), /9876543210/);
});

test('P0 demo: the screen says SMS is off and offers no links', () => {
  const v = smsView({ state: 'demo-off', text: 'Jaagte Raho: Ramesh did not answer…' }, null, { name: 'Ramesh' });
  assert.match(v.title, /Demo — this SMS would go to Ramesh's contact:/);
  assert.doesNotMatch(v.title, /DEMO_CONTACT/); // never a developer string on screen
  assert.equal(v.detail, 'Jaagte Raho: Ramesh did not answer…');
  assert.equal(v.preview, true);
  assert.equal(v.links, false);
});
