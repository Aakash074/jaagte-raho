// How the app's voice sounds: which installed voice to use and how fast it talks. Pure, so
// tests can check it without a browser.

// Normal check-ins at a normal human pace. Hindi, Punjabi and Tamil voices sound natural a
// touch faster than English. Loud lines (re-ask, alarm, red warning, help) stay at 1.0 so
// every word is clear.
export const RATES = { en: 1.08, hi: 1.12, pa: 1.1, ta: 1.1 };
export const LOUD_RATE = 1.0;
export const DEFAULT_RATE = 1.08;

const base = (langCode) => String(langCode || '').replace('_', '-').toLowerCase().split('-')[0];

export function speechRate(langCode, { loud = false } = {}) {
  if (loud) return LOUD_RATE;
  return RATES[base(langCode)] ?? DEFAULT_RATE;
}

// Voices that sound less robotic: Google first, then names that mark a higher-quality voice.
const NATURAL = /natural|neural|premium|enhanced/i;

export function pickVoiceFrom(voices, langCode) {
  const norm = (l) => String(l || '').replace('_', '-').toLowerCase();
  const want = norm(langCode);
  const b = want.split('-')[0];
  const list = voices || [];
  return list.find((v) => norm(v.lang) === want && /google/i.test(v.name))
    || list.find((v) => norm(v.lang) === want && NATURAL.test(v.name))
    || list.find((v) => norm(v.lang) === want)
    || list.find((v) => norm(v.lang).startsWith(b + '-'))
    || null;
}
