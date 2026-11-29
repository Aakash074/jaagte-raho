// SMS escalation to the emergency contact via Twilio's REST API.
// States: key-not-set | sent | failed | rate-limited  (the browser adds "sending").
// - Idempotent per alertId: the same alert never sends two SMS.
// - At most one retry, and only for network errors / Twilio 5xx.
// - Rate limit: one SMS per trip per 5 minutes.
// - Errors shown to the user come only from Twilio's numeric error code, never from raw
//   responses, and never contain credentials. Message text carries no audio or transcripts.

export const RATE_MS = 5 * 60_000;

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

const clean = (s, n) => String(s || '').replace(/[^\p{L}\p{N} ()→\-.,]/gu, '').slice(0, n);

export function alertText(a) {
  const when = a.time ? new Date(a.time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }) + ' IST' : '';
  const route = a.route ? ` Route: ${clean(a.route, 60)}${Number.isFinite(a.km) ? `, approx km ${Math.round(a.km)}` : ''}.` : '';
  const why = REASON_TEXT[a.reason] || REASON_TEXT['no-answer'];
  const parts = [`Jaagte Raho: ${clean(a.name, 30) || 'Driver'} ${why}.`, when && `${when}.`, route.trim(), 'Please call him now / abhi phone karein.'];
  return parts.filter(Boolean).join(' ').slice(0, 320);
}

export function createAlertService({ env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now(), rateMs = RATE_MS } = {}) {
  const byId = new Map();      // alertId -> Promise<result>
  const lastSent = new Map();  // tripId -> ms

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

  async function run(a) {
    const text = alertText(a);
    if (!twilioConfigured(env)) return { state: 'key-not-set', reason: 'SMS key not set', text };
    const to = toE164(a.contact);
    if (!to) return { state: 'failed', reason: 'Contact number is not a valid Indian mobile', text };
    const tripId = String(a.tripId || 'none');
    const last = lastSent.get(tripId);
    if (last != null && now() - last < rateMs) {
      return { state: 'rate-limited', reason: 'An SMS was already sent for this trip in the last 5 minutes', lastSentAt: last, text };
    }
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
    if (r.ok) {
      lastSent.set(tripId, now());
      return { state: 'sent', sidLast4: String(r.sid || '').slice(-4), sentAt: now(), attempts: attempt, text };
    }
    return { state: 'failed', reason: r.network ? 'Could not reach Twilio (network)' : twilioReason(r.code, r.status), code: r.code || null, attempts: attempt, text };
  }

  return {
    async send(a) {
      const id = String(a.alertId || '');
      if (id && byId.has(id)) return { ...(await byId.get(id)), duplicate: true };
      const p = run(a);
      if (id) byId.set(id, p);
      const out = await p;
      // a failed alert may be re-sent with the same id (e.g. after fixing the number); a sent one never
      if (id && out.state !== 'sent') byId.delete(id);
      return out;
    },
  };
}
