// SMS escalation to the emergency contact via Twilio's REST API.
// States: key-not-set | sent | failed | rate-limited  (the browser adds "sending").
// - Idempotent per alertId: the same alert never sends two SMS.
// - At most one retry, and only for network errors / Twilio 5xx.
// - Rate limits, reserved synchronously BEFORE the send (so concurrent posts cannot all pass):
//   one SMS per trip per 5 minutes ("madad" may bypass this once per trip), at most 3 SMS per
//   10 minutes per server, and 2 per 10 minutes per client IP. The server is not an open relay.
// - The contact is pinned to the trip on first use; a different number for that trip is refused.
// - Input is strictly validated; invalid alerts are rejected before anything is sent.
// - Errors shown to the user come only from Twilio's numeric error code, never from raw
//   responses, and never contain credentials. Message text carries no audio or transcripts.

export const RATE_MS = 5 * 60_000;
export const GLOBAL_WINDOW_MS = 10 * 60_000;
export const GLOBAL_MAX = 3;
export const IP_MAX = 2;
const MAX_TRACKED = 500;

const TWILIO_REASONS = {
  21608: 'Trial account: this number is not verified in Twilio yet',
  21211: 'Phone number is not valid',
  21614: 'This number cannot receive SMS',
  21408: 'SMS to this country is not enabled on the Twilio account',
  21610: 'This number has opted out of SMS',
  21606: 'The sender number cannot send SMS',
  21212: 'The sender number is not valid',
  20003: 'Twilio rejected the account credentials',
  20429: 'Twilio is rate limiting; try again shortly',
};

export function twilioReason(code, status) {
  if (code && TWILIO_REASONS[code]) return TWILIO_REASONS[code];
  if (code) return `Twilio error ${Number(code) || 'unknown'}`;
  return `Twilio returned HTTP ${Number(status) || 'error'}`;
}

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

const REASON_TEXT = {
  'no-answer': 'ne check-in par jawab nahi diya / did not answer the check-in',
  'red-level': 'ke jawab trip ki shuruaat se kaafi dheere hain / answers much slower than at trip start',
  help: 'ne madad maangi / asked for help',
};

// \p{M} keeps Indic vowel signs and viramas (रमेश, ਰਮੇਸ਼, ரமேஷ்); ZWJ/ZWNJ keep conjunct shaping
// eslint-disable-next-line no-misleading-character-class -- ZWNJ/ZWJ are kept on purpose as separate allowed characters (Indic conjuncts)
const clean = (s, n) => [...String(s || '').replace(/[^\p{L}\p{M}\p{N}\u200C\u200D ()→\-.,]/gu, '')].slice(0, n).join('');

// at most 60 characters of route, cut at a word boundary with an ellipsis
const cutRoute = (r) => { const cp = [...r]; if (cp.length <= 60) return r; const cut = cp.slice(0, 59).join(''); return (cut.replace(/\s+\S*$/, '') || cut) + '…'; };
const REASONS = new Set(['no-answer', 'red-level', 'help']);
const isStr = (v, max) => typeof v === 'string' && v.length <= max;

// Strict shape check. Returns the cleaned alert, or null when the body is not a valid alert.
export function validateAlert(body, now = Date.now()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { alertId, tripId, name, contact, reason, route, km, time, demo } = body;
  if (!isStr(alertId, 64) || !/^[\w-]{1,64}$/.test(alertId)) return null;
  if (!isStr(tripId, 64) || !/^[\w-]{1,64}$/.test(tripId)) return null;
  if (!isStr(name, 60) || !isStr(contact, 20)) return null;
  if (reason != null && !REASONS.has(reason)) return null;
  if (route != null && !isStr(route, 120)) return null;
  if (km != null && !(typeof km === 'number' && Number.isFinite(km) && km >= 0 && km < 10_000)) return null;
  const t = typeof time === 'number' && Number.isFinite(time) && time > Date.UTC(2024, 0, 1) && time < now + 86_400_000 ? time : now;
  return { alertId, tripId, name, contact, reason: reason || 'no-answer', route: route || '', km: km ?? null, time: t, demo: demo === true };
}

export function alertText(a) {
  const d = new Date(a.time);
  const when = Number.isFinite(d.getTime()) ? d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }) + ' IST' : '';
  const routeClean = cutRoute(clean(a.route, 200)).trim();
  const route = /[\p{L}\p{N}]/u.test(routeClean) ? ` Route: ${routeClean}${Number.isFinite(a.km) && Math.round(a.km) > 0 ? `, approx km ${Math.round(a.km)}` : ''}.` : '';
  const why = REASON_TEXT[a.reason] || REASON_TEXT['no-answer'];
  const parts = [`Jaagte Raho: ${clean(typeof a.name === 'string' ? a.name : '', 30) || 'Driver'} ${why}.`, when && `${when}.`, route.trim(), `Please call ${clean(typeof a.name === 'string' ? a.name : '', 30) || 'the driver'} now / abhi phone karein.`];
  return parts.filter(Boolean).join(' ').slice(0, 320);
}

const trim = (map) => { while (map.size > MAX_TRACKED) map.delete(map.keys().next().value); };

// The preset number the ?demo=1 driver uses (public/app.js demoDriver). Never sent to.
export const DEMO_PROFILE_NUMBER = '9876543210';

// Public deployments (Vercel sets VERCEL=1) never send SMS unless ALLOW_PUBLIC_SMS is set: Twilio keys and
// DEMO_CONTACT are ignored there, so /api/alert answers "not set up" (or the demo preview) and calls nobody.
export function smsEnv(env = process.env) {
  if (env.VERCEL && !env.ALLOW_PUBLIC_SMS) {
    const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM, DEMO_CONTACT, ...rest } = env;
    return { ...rest, PUBLIC_SMS_OFF: '1' };
  }
  return env;
}

export function createAlertService({ env: rawEnv = process.env, fetchImpl = globalThis.fetch, now = () => Date.now(), rateMs = RATE_MS } = {}) {
  const env = smsEnv(rawEnv);
  const byId = new Map();          // alertId -> Promise<result>
  const lastSent = new Map();      // tripId -> ms of the last SMS (or reservation)
  const helpBypassUsed = new Set(); // tripIds that used their one "madad" bypass
  const tripContact = new Map();   // tripId -> contact pinned on first alert
  let globalSends = [];            // ms of recent sends / reservations, server-wide
  const ipSends = new Map();       // ip -> [ms]
  const inFlight = new Set();      // tripIds with a send in progress

  async function post(to, text) {
    const sid = env.TWILIO_ACCOUNT_SID;
    const body = new URLSearchParams({ To: to, From: env.TWILIO_FROM, Body: text });
    const res = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${sid}:${env.TWILIO_AUTH_TOKEN}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
      signal: AbortSignal.timeout(8000),
    });
    let json = {};
    try { json = await res.json(); } catch { /* non-JSON body */ }
    return { ok: res.ok, status: res.status, code: json.code, sid: json.sid };
  }

  // Synchronous check-and-reserve: no await between the check and the reservation.
  function reserve(a, ip) {
    const t = now();
    if (inFlight.has(a.tripId)) return { error: 'An SMS for this trip is already being sent', inflight: true };
    globalSends = globalSends.filter((x) => t - x < GLOBAL_WINDOW_MS);
    const mine = (ipSends.get(ip) || []).filter((x) => t - x < GLOBAL_WINDOW_MS);
    if (globalSends.length >= GLOBAL_MAX) return { error: 'SMS limit for this server reached (3 per 10 minutes)', limit: true };
    if (mine.length >= IP_MAX) return { error: 'SMS limit for this server address reached (2 per 10 minutes)', limit: true };
    const last = lastSent.get(a.tripId);
    let usedBypass = false;
    if (last != null && t - last < rateMs) {
      if (a.reason === 'help' && !helpBypassUsed.has(a.tripId)) usedBypass = true;
      else return { error: 'An SMS was already sent for this trip in the last 5 minutes', lastSentAt: last };
    }
    const prevLast = last;
    globalSends.push(t);
    mine.push(t); ipSends.set(ip, mine); trim(ipSends);
    lastSent.set(a.tripId, t); trim(lastSent);
    if (usedBypass) helpBypassUsed.add(a.tripId);
    return {
      release() {
        globalSends.splice(globalSends.indexOf(t), 1);
        const m = ipSends.get(ip) || []; const i = m.indexOf(t); if (i >= 0) m.splice(i, 1);
        if (prevLast == null) lastSent.delete(a.tripId); else lastSent.set(a.tripId, prevLast);
        if (usedBypass) helpBypassUsed.delete(a.tripId);
      },
    };
  }

  async function run(a, ip) {
    const text = alertText(a);
    // The demo profile's number (9876543210) is a valid-format number that belongs to a stranger.
    // A demo alert only ever goes to DEMO_CONTACT (the presenter's own verified phone); without it, no SMS.
    const isDemo = a.demo || toE164(a.contact) === toE164(DEMO_PROFILE_NUMBER);
    if (isDemo && !toE164(env.DEMO_CONTACT || '')) return { state: 'demo-off', reason: 'Demo: SMS off — set DEMO_CONTACT', text };
    if (!twilioConfigured(env)) return { state: 'key-not-set', reason: 'SMS not set up', text };
    const to = isDemo ? toE164(env.DEMO_CONTACT) : toE164(a.contact);
    if (!to) return { state: 'failed', reason: 'Contact number is not a valid Indian mobile', text };
    const pinned = tripContact.get(a.tripId);
    if (pinned && pinned !== to) return { state: 'failed', reason: 'Contact does not match the number set for this trip', text };
    const r0 = reserve(a, ip);
    // a trip that never sent must not be told "already sent": server/device limits are their own state
    if (r0.error) return { state: r0.inflight ? 'in-flight' : r0.limit ? 'limit' : 'rate-limited', reason: r0.error, lastSentAt: r0.lastSentAt, text };
    if (!pinned) { tripContact.set(a.tripId, to); trim(tripContact); }
    inFlight.add(a.tripId);
    let attempt = 0, r = null;
    while (attempt < 2) {
      attempt++;
      try {
        r = await post(to, text);
        if (r.ok || r.status < 500) break; // 4xx: retrying will not help
      } catch {
        r = { ok: false, network: true };
      }
    }
    inFlight.delete(a.tripId);
    if (r.ok) return { state: 'sent', sidLast4: String(r.sid || '').slice(-4), sentAt: now(), attempts: attempt, text };
    r0.release();
    if (!pinned) tripContact.delete(a.tripId); // a failed first send does not lock the number
    return { state: 'failed', reason: r.network ? 'Could not reach Twilio (network)' : twilioReason(r.code, r.status), code: r.code || null, attempts: attempt, text };
  }

  return {
    // body: parsed JSON from the client; ip: the caller's address
    async send(body, ip = 'local') {
      const a = validateAlert(body, now());
      if (!a) return { state: 'invalid', reason: 'Invalid alert' };
      if (byId.has(a.alertId)) return { ...(await byId.get(a.alertId)), duplicate: true };
      const p = run(a, ip);
      byId.set(a.alertId, p); trim(byId);
      const out = await p;
      // a failed alert may be re-sent with the same id (e.g. after fixing the number); a sent one never
      if (out.state !== 'sent') byId.delete(a.alertId);
      return out;
    },
  };
}
