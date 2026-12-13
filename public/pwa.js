// Jaagte Raho as an installable app: registers sw.js, offers "Install app" on the start screen
// (Android / desktop Chrome) or a one-line Share hint (iOS Safari), and shows a tap-to-reload
// toast when a new version takes over. It never reloads by itself, so a trip is never cut.
// Kept apart from app.js on purpose; it only reads the UI language from <html lang>.

const LANGS = ['en', 'hi', 'pa', 'ta', 'kn'];
const FALLBACK = { installApp: 'Install app', installIos: 'Install: Share → Add to Home Screen', newVersion: 'New version, tap to reload' };
let ui = null;
let deferred = null;

const standalone = () =>
  matchMedia('(display-mode: standalone)').matches || navigator.standalone === true ||
  new URLSearchParams(location.search).get('source') === 'pwa';
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const lang = () => { const l = (document.documentElement.lang || 'en').slice(0, 2); return LANGS.includes(l) ? l : 'en'; };
const t = (k) => (ui && ui[lang()] && ui[lang()][k]) || FALLBACK[k];

function installBtn() { return document.getElementById('installBtn'); }

function hint() {
  let p = document.getElementById('installHint');
  const btn = installBtn();
  if (!p && btn) {
    p = document.createElement('p');
    p.id = 'installHint';
    p.className = 'fine install-hint';
    p.hidden = true;
    btn.after(p);
  }
  return p;
}

function render() {
  const btn = installBtn();
  if (!btn) return;
  const inApp = standalone();
  btn.hidden = inApp || !deferred;
  btn.textContent = t('installApp');
  btn.lang = lang();
  const p = hint();
  if (p) {
    p.hidden = inApp || Boolean(deferred) || !isIos();
    p.textContent = t('installIos');
    p.lang = lang();
  }
  const toast = document.getElementById('pwaToast');
  if (toast) { toast.textContent = t('newVersion'); toast.lang = lang(); }
}

function showUpdateToast() {
  if (document.getElementById('pwaToast')) return;
  const b = document.createElement('button');
  b.id = 'pwaToast';
  b.type = 'button';
  b.className = 'toast pwa-toast';
  b.addEventListener('click', () => location.reload());
  document.body.append(b);
  render();
}

// install.js (the bottom sheet, the menu item, the landing link) reads the stashed prompt
// through window.jrPwa and hears 'jr:installable' whenever it appears or is used up.
const notify = () => dispatchEvent(new CustomEvent('jr:installable', { detail: { available: Boolean(deferred) } }));
async function promptInstall() {
  if (!deferred) return null;
  const d = deferred;
  deferred = null;
  render(); notify();
  try { await d.prompt(); return (await d.userChoice)?.outcome || null; } catch { return null; /* dismissed */ }
}
window.jrPwa = { available: () => Boolean(deferred), prompt: promptInstall };

addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferred = e;
  render(); notify();
});

addEventListener('appinstalled', () => { deferred = null; render(); notify(); });

// Own small styles so styles.css stays untouched. The header clears the iOS status bar
// (black-translucent draws the page under it); the inset is 0 in a normal browser tab.
function addStyles() {
  const style = document.createElement('style');
  style.textContent = '.bar.bar.bar{padding-top:calc(var(--s2) + env(safe-area-inset-top,0px))}' +
    '.pwa-toast{opacity:1;pointer-events:auto;cursor:pointer;transform:translate(-50%,0);top:auto;bottom:calc(16px + env(safe-area-inset-bottom,0px));min-height:44px;z-index:60;font:inherit;font-size: var(--fs-sm)}';
  document.head.append(style);
}

function wire() {
  addStyles();
  const btn = installBtn();
  if (btn) btn.addEventListener('click', () => { promptInstall(); });
  new MutationObserver(render).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  fetch('lines.json').then((r) => r.json()).then((d) => { ui = d.ui; render(); }).catch(() => {});
  render();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  // A new release took control. Off-trip, reload once so nobody sees a stale build; during a live
  // trip never reload (Tara is mid-check-in): show the toast and reload when the live screen closes.
  let reloaded = false;
  const liveOpen = () => { const l = document.getElementById('screenLive'); return Boolean(l && !l.hidden); };
  const reloadOnce = () => { if (reloaded) return; reloaded = true; location.reload(); };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    if (!liveOpen()) { reloadOnce(); return; }
    showUpdateToast();
    const l = document.getElementById('screenLive');
    new MutationObserver((_, mo) => { if (!liveOpen()) { mo.disconnect(); reloadOnce(); } }).observe(l, { attributes: true, attributeFilter: ['hidden'] });
  });
  addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {});
  });
}
