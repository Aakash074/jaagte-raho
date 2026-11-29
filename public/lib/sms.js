// What the screen says about the SMS to the emergency contact, for each state.
// Honest wording only: never claims a call or SMS that did not happen.

export const maskPhone = (d) => (d && d.length >= 10 ? `${d.slice(0, 2)}xxxxxx${d.slice(-2)}` : d || '');

export function smsView(esc, contact, { timeZone } = {}) {
  if (!esc) return null;
  const who = maskPhone(contact);
  const time = esc.sentAt ? new Date(esc.sentAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }) : '';
  switch (esc.state) {
    case 'sending':
      return { tone: 'info', title: 'Sending SMS…', detail: `to ${who}`, links: false };
    case 'sent':
      return { tone: 'ok', title: `SMS sent to ${who} at ${time}`, detail: `Twilio message …${esc.sidLast4 || '????'}`, links: true };
    case 'key-not-set':
      return { tone: 'warn', title: 'SMS key not set: no SMS was sent', detail: `Call or text ${who} yourself:`, links: true };
    case 'rate-limited':
      return { tone: 'warn', title: 'SMS already sent in the last 5 min', detail: 'Not sent again. Call instead:', links: true };
    case 'failed':
    default:
      return { tone: 'bad', title: 'SMS not sent', detail: esc.reason || 'Unknown error', links: true };
  }
}

export function contactLinks(contact, text) {
  const d = String(contact || '').replace(/\D/g, '');
  if (!/^[6-9]\d{9}$/.test(d)) return null;
  return { tel: `tel:+91${d}`, sms: `sms:+91${d}?body=${encodeURIComponent(text || 'Jaagte Raho: please call me now.')}` };
}
