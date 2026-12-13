// Navigation glue: the desktop top bar (>= 1024 px) and the grouped ☰ menu (< 1024 px).
// No logic of its own: every item forwards a click to the control that already does the job
// (#tripsBtn, #logBtn, #authBtn, #endTripLive, #langPill, #settingsBtn, #openFleetBtn), so the
// app, tara.js and auth.js stay the single owners of what happens. Labels come from the same
// strings those controls already show, or lines.json "ui" / "memory" / "auth" (en fallback).
const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const lang = () => root.lang || 'en';
let L = {};
const pick = (sec, k) => L[sec]?.[lang()]?.[k] ?? L[sec]?.en?.[k] ?? '';
const press = (id) => $(id)?.click();
const sheetOpen = () => $('settingsSheet') && !$('settingsSheet').hidden;
const closeMenu = () => { if (sheetOpen()) press('settingsClose'); };
const logOpen = () => $('logBtn')?.getAttribute('aria-expanded') === 'true';

function openLog(scrollTo) {
  closeMenu();
  if (!logOpen()) press('logBtn');
  if (scrollTo) requestAnimationFrame(() => $(scrollTo)?.scrollIntoView({ block: 'start' }));
}
function home() {
  closeMenu();
  const t = $('trips'); if (t && !t.hidden) t.querySelector('.trips-close')?.click();
  const f = $('fleetView'); if (f && !f.hidden) f.querySelector('.trips-close, button')?.click();
  if (logOpen()) press('logBtn');
  scrollTo({ top: 0 });
  ($('startBtn') && !$('screenStart')?.hidden ? $('startBtn') : $('demoDriverBtn'))?.focus?.();
}
const trips = () => { closeMenu(); press('tripsBtn'); };
const fleet = () => { closeMenu(); press('openFleetBtn'); };
const signedIn = () => Boolean($('authWho') && !$('authWho').hidden);
const account = () => (signedIn() ? openLog('myData') : (closeMenu(), press('authBtn')));

function sync() {
  const l = lang();
  const set = (id, text) => { const el = $(id); if (el && text) { el.textContent = text; el.lang = l; } };
  const tripsLabel = $('tripsBtn')?.textContent?.trim();
  const fleetLabel = $('openFleetBtn')?.textContent?.trim() || pick('auth', 'fleetTitle');
  const ears = L.ui?.[l]?.ears?.title || L.ui?.en?.ears?.title;
  const settings = pick('ui', 'settingsTitle');
  set('navHome', pick('ui', 'navHome')); set('navTrips', tripsLabel); set('navFleet', fleetLabel);
  set('navEars', ears); set('navTests', pick('ui', 'navTests')); set('navSettings', settings);
  set('ssgTrip', pick('ui', 'trip')); set('ssgData', pick('memory', 'myData')); set('ssgSettings', settings); set('ssgAbout', pick('ui', 'navAbout'));
  set('ssTrips', tripsLabel); set('ssMyData', pick('memory', 'myData')); set('ssFleet', fleetLabel);
  set('ssEars', ears); set('ssTests', pick('ui', 'navTests'));
  // Install app (About group): shown while install.js can install here (prompt ready or iOS Safari)
  const si = $('ssInstall');
  if (si) { si.hidden = !window.jrInstall?.available?.(); set('ssInstall', L.ui?.[l]?.install?.menu || L.ui?.en?.install?.menu); }
  const owner = Boolean($('openFleetBtn'));
  for (const id of ['navFleet', 'ssFleet']) if ($(id)) $(id).hidden = !owner;
  // End trip in the menu mirrors the driver screen's own End trip (same two-tap arming text)
  const el = $('endTripLive'), se = $('ssEndTrip');
  if (se) { se.hidden = !el || el.hidden; if (el) set('ssEndTrip', $('endTripLiveText')?.textContent?.trim()); }
  set('navLang', $('langPillText')?.textContent?.trim());
  const who = $('authWho')?.querySelector('span')?.textContent?.trim();
  const name = signedIn() && who ? who.replace(/^[^:]*:\s*/, '') : $('authBtn')?.textContent?.trim();
  set('navAccount', signedIn() ? (name || pick('memory', 'myData')) : (pick('auth', 'signIn') || $('authBtn')?.textContent));
  // the driving screens keep only the logo in the top bar
  const driving = Boolean(($('screenLive') && !$('screenLive').hidden) || ($('alarm') && !$('alarm').hidden));
  document.body.classList.toggle('nav-driving', driving);
}

function wire() {
  $('navHome')?.addEventListener('click', home);
  $('navTrips')?.addEventListener('click', trips);
  $('navFleet')?.addEventListener('click', fleet);
  $('navSettings')?.addEventListener('click', () => press('settingsBtn'));
  $('navLang')?.addEventListener('click', () => press('langPill'));
  $('navAccount')?.addEventListener('click', account);
  $('ssTrips')?.addEventListener('click', trips);
  $('ssMyData')?.addEventListener('click', () => openLog('myData'));
  $('ssFleet')?.addEventListener('click', fleet);
  $('ssEndTrip')?.addEventListener('click', () => { press('endTripLive'); requestAnimationFrame(sync); });
  $('ssInstall')?.addEventListener('click', () => { closeMenu(); window.jrInstall?.open?.(); });
  addEventListener('jr:installable', sync);
  addEventListener('appinstalled', () => requestAnimationFrame(sync));
  const watch = (id, opts) => { if ($(id)) new MutationObserver(sync).observe($(id), opts); };
  const all = { attributes: true, attributeFilter: ['hidden'], childList: true, characterData: true, subtree: true };
  for (const id of ['screenLive', 'alarm', 'endTripLive', 'authWho', 'authBtn', 'tripsBtn', 'langPillText']) watch(id, all);
  new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['lang'] });
  sync();
}

fetch('lines.json').then((r) => r.json()).then((d) => { L = { ui: d.ui || {}, memory: d.memory || {}, auth: d.auth || {} }; sync(); }).catch(() => {});
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
