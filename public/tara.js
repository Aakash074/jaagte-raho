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
const NAMES = { en: 'English', hi: 'हिंदी', pa: 'ਪੰਜਾਬੀ', ta: 'தமிழ்', kn: 'ಕನ್ನಡ' };
const TXT = {
  en: { settings: 'Settings', close: 'Close', lang: 'Language', dark: 'Dark screen', log: 'Trip log and details', tara: 'Tara', end: 'End trip' },
  hi: { settings: 'विकल्प', close: 'बंद करो', lang: 'भाषा', dark: 'काली स्क्रीन', log: 'सफ़र की पूरी जानकारी', tara: 'तारा', end: 'सफ़र खत्म करो' },
  pa: { settings: 'ਵਿਕਲਪ', close: 'ਬੰਦ ਕਰੋ', lang: 'ਭਾਸ਼ਾ', dark: 'ਕਾਲੀ ਸਕਰੀਨ', log: 'ਸਫ਼ਰ ਦੀ ਪੂਰੀ ਜਾਣਕਾਰੀ', tara: 'ਤਾਰਾ', end: 'ਸਫ਼ਰ ਖਤਮ ਕਰੋ' },
  kn: { settings: 'ಆಯ್ಕೆಗಳು', close: 'ಮುಚ್ಚಿ', lang: 'ಭಾಷೆ', dark: 'ಕಪ್ಪು ಪರದೆ', log: 'ಪ್ರಯಾಣದ ಪೂರ್ತಿ ವಿವರ', tara: 'ತಾರಾ', end: 'ಪ್ರಯಾಣ ಮುಗಿಸಿ' },
  ta: { settings: 'அமைப்பு', close: 'மூடு', lang: 'மொழி', dark: 'இருண்ட திரை', log: 'பயண விவரம்', tara: 'தாரா', end: 'பயணத்தை முடி' },
};
const isDark = () => root.dataset.theme === 'night' || root.dataset.theme === 'dim';
const lang = () => (TXT[root.lang] ? root.lang : 'en');

const SPEAKER = { d: 'M4 9h4l5-4v14l-5-4H4z', stroke: 'M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12', color: '#C8102E' };
const startOrb = $('startOrb') ? createOrb($('startOrb'), { reducedMotion: rm.matches, palette: 'tara' }) : null;
const alarmOrb = $('alarmOrb') ? createOrb($('alarmOrb'), { reducedMotion: rm.matches, glyph: SPEAKER }) : null;
// the start orb shows Tara's real voice state (she asks the language aloud on first open)
const gauge = $('gauge');
if (gauge && startOrb) new MutationObserver(() => { const st = gauge.dataset.state; startOrb.setState(st === 'speaking' || st === 'listening' || st === 'thinking' ? st : 'idle'); })
  .observe(gauge, { attributes: true, attributeFilter: ['data-state'] });
alarmOrb?.setState('alarm');
rm.addEventListener?.('change', (e) => { startOrb?.setReducedMotion(e.matches); alarmOrb?.setReducedMotion(e.matches); });

// Tara's question, from the same lines the voice speaks (lines.json "langAsk"); Latin Hinglish only before any choice
// screen words the theme adds (state words, voice hint, End trip) also come from lines.json "ui", owned by the copy lane
let asks = null, ui = {};
fetch('lines.json').then((r) => r.json()).then((d) => { asks = Object.fromEntries(Object.entries(d.lines || {}).map(([k, v]) => [k, v.langAsk])); ui = d.ui || {}; sync(); }).catch(() => {});
const U = (k) => ui[lang()]?.[k] ?? ui.en?.[k] ?? '';
const isDemo = () => $('demoBadge') && !$('demoBadge').hidden;

const sheet = $('settingsSheet'), btn = $('settingsBtn');
function sync() {
  const l = lang(), t = TXT[l];
  const pt = $('langPillText'); if (pt) { pt.textContent = NAMES[l] || l; pt.lang = l; }
  $('langPill')?.setAttribute('aria-label', `${t.lang}: ${NAMES[l] || l}`);
  const nm = document.querySelector('#taraAsk .tara-name'); if (nm) { nm.textContent = t.tara; nm.lang = l; }
  const asking = document.body.classList.contains('lang-asking');
  const at = $('taraAskText'); if (at && (U('heroSub') || asks?.[l])) { at.textContent = asking ? (U('langAskShort') || asks?.[l]) : (U('heroSub') || asks[l]); at.lang = l; }
  $('settingsTitle').textContent = U('settingsTitle') || t.settings; $('settingsClose').textContent = U('close') || t.close;
  $('ssLangLabel').textContent = U('settingsLang') || t.lang; $('ssDarkLabel').textContent = U('settingsDark') || t.dark; $('ssLog').textContent = U('settingsLog') || t.log;
  for (const id of ['settingsTitle', 'settingsClose', 'ssLangLabel', 'ssDarkLabel', 'ssLog']) $(id).lang = l;
  // End trip on the driver screen: presses the app's own End trip (tap twice within 5 s; its "tap again" text shows here)
  const eb = $('endTripBtn'), el = $('endTripLive');
  if (eb && el) { el.hidden = eb.hidden; const armed = eb.dataset.label && eb.textContent !== eb.dataset.label; $('endTripLiveText').textContent = armed ? eb.textContent : (U('endTripLabel') || t.end); el.classList.toggle('armed', Boolean(armed)); el.lang = l; }
  const lw = $('levelWord'); if (lw) { lw.dataset.ok = U('stateOk'); lw.dataset.firm = U('stateFirm'); }
  const hint = $('taraHint'); if (hint) { hint.textContent = ''; }
  const ah = $('alarmHelp'); if (ah) { $('alarmHelpText').textContent = `${U('helpBtn') || 'Help'} · 112`; ah.lang = l; if (isDemo()) ah.removeAttribute('href'); else ah.href = 'tel:112'; }
  const ab = $('authBtn'), sa = $('ssAuth'); if (ab && sa) { sa.hidden = false; sa.textContent = ab.textContent; sa.lang = l; }
  btn?.setAttribute('aria-label', t.settings);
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
$('themeToggle').addEventListener('change', (e) => {
  if (e.target.checked !== isDark()) $('themeBtn').click(); // the app's own toggle (day <-> night)
});
$('ssLog').addEventListener('click', () => { open(false); $('logBtn')?.click(); });
// app.js owns the tap-twice confirm (endTripLive.onclick); clicking endTripBtn here too made ONE tap end the trip
$('endTripLive')?.addEventListener('click', () => setTimeout(sync, 0));
$('ssAuth')?.addEventListener('click', () => { open(false); $('authBtn')?.click(); });
if ($('alarm')) new MutationObserver(sync).observe($('alarm'), { attributes: true, attributeFilter: ['hidden'] });
if ($('authBtn')) new MutationObserver(sync).observe($('authBtn'), { childList: true, characterData: true, subtree: true });
if ($('endTripBtn')) new MutationObserver(sync).observe($('endTripBtn'), { attributes: true, attributeFilter: ['hidden'], childList: true, characterData: true, subtree: true });
new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['data-theme', 'lang'] });
new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ['class'] });

// alarm: the countdown line already says "13 सेकंड में सुनीता को मैसेज जाएगा"; the bar shows the same number as a length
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

// AUTO dark on the driving screens only (live check-in and alarm): 19:00-06:00 local or a dark OS setting.
// Landing, setup and start stay light; a theme the driver chose himself (jr.theme saved) always wins.
const darkMQ = matchMedia('(prefers-color-scheme: dark)');
const chosenTheme = () => { try { return localStorage.getItem('jr.theme'); } catch { return null; } };
export const nightNow = (d = new Date()) => d.getHours() >= 19 || d.getHours() < 6;
function autoDark() {
  const driving = ($('screenLive') && !$('screenLive').hidden) || ($('alarm') && !$('alarm').hidden);
  if (chosenTheme()) { delete root.dataset.autoDark; return; }
  const want = driving && (nightNow() || darkMQ.matches);
  if (want && root.dataset.theme !== 'night') { root.dataset.theme = 'night'; root.dataset.autoDark = '1'; }
  else if (!want && root.dataset.autoDark) { delete root.dataset.autoDark; root.dataset.theme = 'day'; }
}
for (const id of ['screenLive', 'alarm']) if ($(id)) new MutationObserver(autoDark).observe($(id), { attributes: true, attributeFilter: ['hidden'] });
darkMQ.addEventListener?.('change', autoDark);
setInterval(autoDark, 60_000);
autoDark();
