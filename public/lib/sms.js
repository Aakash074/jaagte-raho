// What the screen says about the SMS to the emergency contact, for each state.
// Honest wording only: never claims a call or SMS that did not happen.

export const maskPhone = (d) => (d && d.length >= 10 ? `${d.slice(0, 2)}xxxxxx${d.slice(-2)}` : d || '');

const EN = {
  sending: 'Sending SMS…', to: 'to {who}', sent: 'SMS sent to {who} at {time}', sentDetail: 'Twilio message …{sid}',
  keyNotSet: 'SMS not set up: no SMS was sent', offline: "SMS can't be sent offline — call if you can", demoOff: 'Demo: SMS off — set DEMO_CONTACT', demoPreview: "Demo — this SMS would go to {name}'s contact:", demoWho: 'demo contact', callYourself: 'Call or text {who} yourself:',
  rateLimited: 'SMS already sent in the last 5 min', callInstead: 'Not sent again. Call instead:', limit: 'SMS limit reached — call directly', callDirect: 'No SMS was sent. Call:', failed: 'SMS not sent', unknown: 'Unknown error',
  call: 'Call', text: 'SMS', inFlight: 'SMS already being sent', queued: 'Will send when back online',
};
const fmt = (t, v) => String(t).replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');

// strings: optional localised copy (lines.json ui.<lang>.sms); English by default.
export function smsView(esc, contact, { timeZone, strings, name } = {}) {
  if (!esc) return null;
  const s = { ...EN, ...(strings || {}) };
  const who = contact ? maskPhone(contact) : s.demoWho;
  const time = esc.sentAt ? new Date(esc.sentAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }) : '';
  switch (esc.state) {
    case 'sending':
      return { tone: 'info', title: s.sending, detail: fmt(s.to, { who }), links: false };
    case 'sent':
      return { tone: 'ok', title: fmt(s.sent, { who, time }), detail: fmt(s.sentDetail, { sid: esc.sidLast4 || '????' }), links: true };
    case 'key-not-set':
      return { tone: 'warn', title: s.keyNotSet, detail: fmt(s.callYourself, { who }), links: true };
    case 'offline':
      return { tone: 'bad', title: s.offline, detail: s.queued, links: true }; // queued: retried with the same alert id on reconnect
    case 'demo-off':
      // demo without DEMO_CONTACT: show the exact SMS that would go, as a preview (nothing was sent)
      return { tone: 'info', title: fmt(s.demoPreview, { name: name || '' }), detail: esc.text || '', links: false, preview: true };
    case 'in-flight':
      return { tone: 'info', title: s.inFlight || 'SMS already being sent', detail: fmt(s.to, { who }), links: true };
    case 'limit':
      return { tone: 'warn', title: s.limit, detail: s.callDirect, links: true };
    case 'rate-limited':
      return { tone: 'warn', title: s.rateLimited, detail: s.callInstead, links: true };
    case 'failed':
    default:
      return { tone: 'bad', title: s.failed, detail: esc.reason || s.unknown, links: true };
  }
}

export function contactLinks(contact, text) {
  const d = String(contact || '').replace(/\D/g, '');
  if (!/^[6-9]\d{9}$/.test(d)) return null;
  return { tel: `tel:+91${d}`, sms: `sms:+91${d}?body=${encodeURIComponent(text || 'Jaagte Raho: please call me now.')}` };
}
