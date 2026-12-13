// The SMS text his contact receives, for the on-screen preview card. A byte-for-byte copy of
// alertText() in alerts.js (the server builds the real one); tests/contact-card.test.js checks they agree.
// Display only: nothing here sends anything.

const REASON_TEXT = {
  'no-answer': 'ne check-in par jawab nahi diya / did not answer the check-in',
  'red-level': 'ke jawab trip ki shuruaat se kaafi dheere hain / answers much slower than at trip start',
  help: 'ne madad maangi / asked for help',
};
// eslint-disable-next-line no-misleading-character-class -- ZWNJ/ZWJ are kept on purpose as separate allowed characters (Indic conjuncts)
const clean = (s, n) => [...String(s || '').replace(/[^\p{L}\p{M}\p{N}‌‍ ()→\-.,]/gu, '')].slice(0, n).join('');
const cutRoute = (r) => { const cp = [...r]; if (cp.length <= 60) return r; const cut = cp.slice(0, 59).join(''); return (cut.replace(/\s+\S*$/, '') || cut) + '…'; };

export function alertText(a) {
  const d = new Date(a.time);
  const when = Number.isFinite(d.getTime()) ? d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }) + ' IST' : '';
  const routeClean = cutRoute(clean(a.route, 200)).trim();
  const route = /[\p{L}\p{N}]/u.test(routeClean) ? ` Route: ${routeClean}${Number.isFinite(a.km) && Math.round(a.km) > 0 ? `, approx km ${Math.round(a.km)}` : ''}.` : '';
  const why = REASON_TEXT[a.reason] || REASON_TEXT['no-answer'];
  const parts = [`Jaagte Raho: ${clean(typeof a.name === 'string' ? a.name : '', 30) || 'Driver'} ${why}.`, when && `${when}.`, route.trim(), `Please call ${clean(typeof a.name === 'string' ? a.name : '', 30) || 'the driver'} now / abhi phone karein.`];
  return parts.filter(Boolean).join(' ').slice(0, 320);
}
