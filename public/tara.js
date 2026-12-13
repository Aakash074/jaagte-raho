// Theme glue (mix of directions C and D). Presentation only: no trip logic, timers or intents live here.
// - Tara's decorative orbs on the start and alarm screens (canvas, same orb.js as the live orb).
// - The settings sheet behind ☰: language (clicks the app's own #langPick), dark screen (clicks #themeBtn),
//   trip log (clicks #logBtn).
// - Tara's start question and the language chip in the driver's script.
// - The alarm SMS bar: reads the number app.js already writes into #alarmSmsLine and sets a scale.
import { createOrb } from './orb.js';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const rm = matchMedia('(prefers-reduced-motion: reduce)');
const NAMES = { en: 'English', hi: 'हिन्दी', pa: 'ਪੰਜਾਬੀ', ta: 'தமிழ்' };
const TXT = {
  en: { settings: 'Settings', close: 'Close', lang: 'Language', dark: 'Dark screen', log: 'Trip log and details', tara: 'Tara', end: 'End trip' },
  hi: { settings: 'सेटिंग', close: 'बंद करो', lang: 'भाषा', dark: 'काली स्क्रीन', log: 'सफ़र की पूरी जानकारी', tara: 'तारा', end: 'सफ़र खत्म करो' },
  pa: { settings: 'ਸੈਟਿੰਗ', close: 'ਬੰਦ ਕਰੋ', lang: 'ਭਾਸ਼ਾ', dark: 'ਕਾਲੀ ਸਕਰੀਨ', log: 'ਸਫ਼ਰ ਦੀ ਪੂਰੀ ਜਾਣਕਾਰੀ', tara: 'ਤਾਰਾ', end: 'ਸਫ਼ਰ ਖਤਮ ਕਰੋ' },
  ta: { settings: 'அமைப்பு', close: 'மூடு', lang: 'மொழி', dark: 'இருண்ட திரை', log: 'பயண விவரம்', tara: 'தாரா', end: 'பயணத்தை முடி' },
};
const isDark = () => root.dataset.theme === 'night' || root.dataset.theme === 'dim';
const lang = () => (TXT[root.lang] ? root.lang : 'en');

const startOrb = $('startOrb') ? createOrb($('startOrb'), { reducedMotion: rm.matches }) : null;
const alarmOrb = $('alarmOrb') ? createOrb($('alarmOrb'), { reducedMotion: rm.matches }) : null;
alarmOrb?.setState('alarm');
rm.addEventListener?.('change', (e) => { startOrb?.setReducedMotion(e.matches); alarmOrb?.setReducedMotion(e.matches); });

// Tara's question, from the same lines the voice speaks (lines.json "langAsk"); Latin Hinglish only before any choice
let asks = null;
fetch('lines.json').then((r) => r.json()).then((d) => { asks = Object.fromEntries(Object.entries(d.lines || {}).map(([k, v]) => [k, v.langAsk])); sync(); }).catch(() => {});

const sheet = $('settingsSheet'), btn = $('settingsBtn');
function sync() {
  const l = lang(), t = TXT[l];
  const pt = $('langPillText'); if (pt) { pt.textContent = NAMES[l] || l; pt.lang = l; }
  $('langPill')?.setAttribute('aria-label', `${t.lang}: ${NAMES[l] || l}`);
  const nm = document.querySelector('#taraAsk .tara-name'); if (nm) { nm.textContent = t.tara; nm.lang = l; }
  const at = $('taraAskText'); if (at && asks?.[l]) { at.textContent = asks[l]; at.lang = l; }
  $('settingsTitle').textContent = t.settings; $('settingsClose').textContent = t.close;
  $('ssLangLabel').textContent = t.lang; $('ssDarkLabel').textContent = t.dark; $('ssLog').textContent = t.log;
  for (const id of ['settingsTitle', 'settingsClose', 'ssLangLabel', 'ssDarkLabel', 'ssLog']) $(id).lang = l;
  // End trip: shown while a trip runs; it presses the app's own End trip (tap twice within 5 s to confirm)
  const eb = $('endTripBtn'), se = $('ssEnd');
  if (se && eb) { se.hidden = eb.hidden; se.textContent = eb.dataset.label && eb.textContent !== eb.dataset.label ? eb.textContent : t.end; se.lang = l; }
  btn?.setAttribute('aria-label', t.settings);
  sheet.querySelectorAll('#ssLang [data-lang]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.lang === l)));
  $('themeToggle').checked = isDark();
  startOrb?.setTheme(isDark() ? 'night' : 'day'); alarmOrb?.setTheme(isDark() ? 'night' : 'day');
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = isDark() ? '#0B100D' : '#F7F4EE';
}
function open(on) {
  sheet.hidden = !on; btn?.setAttribute('aria-expanded', String(on));
  if (on) { sync(); sheet.querySelector('[aria-checked="true"]')?.focus(); } else btn?.focus();
}
btn?.addEventListener('click', () => open(sheet.hidden));
$('settingsClose').addEventListener('click', () => open(false));
sheet.addEventListener('click', (e) => { if (e.target === sheet) open(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheet.hidden) open(false); });
sheet.querySelectorAll('#ssLang [data-lang]').forEach((b) => b.addEventListener('click', () => {
  document.querySelector(`#langPick [data-lang="${b.dataset.lang}"]`)?.click(); // the app's own setter
}));
$('themeToggle').addEventListener('change', (e) => {
  if (e.target.checked !== isDark()) $('themeBtn').click(); // the app's own toggle (day <-> night)
});
$('ssLog').addEventListener('click', () => { open(false); $('logBtn')?.click(); });
$('ssEnd')?.addEventListener('click', () => { $('endTripBtn')?.click(); sync(); });
if ($('endTripBtn')) new MutationObserver(sync).observe($('endTripBtn'), { attributes: true, attributeFilter: ['hidden'], childList: true, characterData: true, subtree: true });
new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['data-theme', 'lang'] });

// alarm: the countdown line already says "13 सेकंड में मुन्नी को मैसेज जाएगा"; the bar shows the same number as a length
let smsMax = 0;
const smsLine = $('alarmSmsLine'), smsBar = $('smsBar');
if (smsLine && smsBar) new MutationObserver(() => {
  const n = Number((smsLine.textContent.match(/\d+/) || [])[0]);
  if (!smsLine.textContent || !Number.isFinite(n)) { smsMax = 0; smsBar.hidden = true; return; }
  if (n > smsMax) smsMax = n;
  smsBar.hidden = false;
  smsBar.style.setProperty('--left', String(smsMax ? n / smsMax : 1));
}).observe(smsLine, { childList: true, characterData: true, subtree: true });
$('alarm') && new MutationObserver(() => { if ($('alarm').hidden) smsMax = 0; }).observe($('alarm'), { attributes: true, attributeFilter: ['hidden'] });

setTimeout(sync, 0);
