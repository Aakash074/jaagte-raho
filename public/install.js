// Install prompt (web.dev "Patterns for promoting PWA installation"): a small bottom sheet on phones,
// a permanent "Install app" item in the ☰ menu's About group and, on desktop, a link on the landing.
// Android / Chrome: the sheet's button calls the prompt pwa.js stashed (window.jrPwa).
// iOS Safari: there is no prompt, so the same sheet shows the two Share → Add to Home Screen steps.
// Never while installed, inside an in-app browser, during a trip or the alarm, or for 7 days after "Later".
// decide() is pure so tests/install.test.js can check every rule without a browser.

export const DISMISS_KEY = 'jr.installDismissedAt';
export const INSTALLED_KEY = 'jr.installedAt';
export const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;
export const FIRST_DELAY_MS = 2000;

export const isInAppBrowser = (ua = '') => /FBAN|FBAV|Instagram|\bLine\/|\bwv\b/i.test(ua);
export const isIosSafari = (ua = '', platform = '', maxTouchPoints = 0) =>
  (/iPhone|iPad|iPod/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1)) &&
  !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua) && !isInAppBrowser(ua);

// env: { standalone, installed, ua, platform, maxTouchPoints, mobile, driving, promptReady, dismissedAt, now, manual }
// -> { show, variant: 'android' | 'ios' | null, reason }
export function decide(env = {}) {
  const no = (reason) => ({ show: false, variant: null, reason });
  if (env.standalone) return no('standalone');
  if (env.installed) return no('installed');
  if (isInAppBrowser(env.ua)) return no('in-app');
  if (env.driving) return no('driving');
  const variant = env.promptReady ? 'android' : isIosSafari(env.ua, env.platform, env.maxTouchPoints) ? 'ios' : null;
  if (!variant) return no('unavailable');
  if (!env.manual) {
    if (!env.mobile) return no('desktop');
    const at = Number(env.dismissedAt) || 0;
    if (at && (env.now ?? Date.now()) - at < SNOOZE_MS) return no('dismissed');
  }
  return { show: true, variant, reason: 'ok' };
}

// ---- browser wiring (skipped when imported by node tests) ----
const LANGS = ['en', 'hi', 'pa', 'ta', 'kn'];
const FALLBACK = { title: 'Install the Jaagte Raho app', benefit: 'Opens straight from your home screen · works without network', install: 'Install', later: 'Later', iosStep1: 'Tap Share ⬆ in the browser bar', iosStep2: 'Then pick “Add to Home Screen”', ok: 'OK', label: 'Install Jaagte Raho', menu: 'Install app' };
const SHARE_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 10H6a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1h-2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const ADD_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><rect x="4" y="4" width="16" height="16" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 8.5v7M8.5 12h7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

function browser() {
  const $ = (id) => document.getElementById(id);
  let strings = null;
  let ready = false; // the 2 s after load have passed
  let autoShown = false; // auto-show at most once per page view
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode: snooze lasts this page only */ } },
  };
  let memDismissed = 0;
  const lang = () => { const l = (document.documentElement.lang || 'en').slice(0, 2); return LANGS.includes(l) ? l : 'en'; };
  const t = (k) => strings?.[lang()]?.install?.[k] || strings?.en?.install?.[k] || FALLBACK[k];
  const visible = (id) => { const el = $(id); return Boolean(el && !el.hidden); };
  const env = (manual = false) => ({
    standalone: matchMedia('(display-mode: standalone)').matches || navigator.standalone === true,
    installed: Boolean(store.get(INSTALLED_KEY)),
    ua: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints || 0,
    mobile: matchMedia('(pointer: coarse)').matches || innerWidth <= 768,
    driving: visible('screenLive') || visible('alarm'),
    promptReady: Boolean(window.jrPwa?.available()),
    dismissedAt: Number(store.get(DISMISS_KEY)) || memDismissed,
    now: Date.now(),
    manual,
  });

  function sheet() {
    let s = $('installSheet');
    if (s) return s;
    s = document.createElement('div');
    s.id = 'installSheet';
    s.className = 'install-sheet';
    s.hidden = true;
    s.tabIndex = -1;
    s.setAttribute('role', 'dialog');
    s.setAttribute('aria-modal', 'false');
    s.setAttribute('aria-describedby', 'installBenefit');
    s.innerHTML = '<img class="install-icon" src="/icon.svg" alt="" width="40" height="40">' +
      '<div class="install-body"><p id="installTitle" class="install-title"></p>' +
      '<p id="installBenefit" class="install-benefit"></p>' +
      `<ol class="install-steps"><li><span class="install-glyph">${SHARE_SVG}</span><span id="installStep1"></span></li>` +
      `<li><span class="install-glyph">${ADD_SVG}</span><span id="installStep2"></span></li></ol></div>` +
      '<div class="install-actions"><button id="installLater" class="install-later" type="button"></button>' +
      '<button id="installGo" class="install-primary" type="button"></button></div>';
    s.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); dismiss(); } });
    s.querySelector('#installLater').addEventListener('click', dismiss);
    s.querySelector('#installGo').addEventListener('click', async () => {
      if (s.dataset.variant === 'ios') { dismiss(); return; } // "OK": the steps happen in Safari's own UI
      hide();
      const outcome = await window.jrPwa?.prompt();
      if (outcome === 'dismissed') snooze();
    });
    document.body.append(s);
    return s;
  }

  function render() {
    const s = $('installSheet');
    if (s) {
      const ios = s.dataset.variant === 'ios';
      const l = lang();
      s.lang = l;
      s.setAttribute('aria-label', t('label'));
      s.querySelector('#installTitle').textContent = t('title');
      s.querySelector('#installBenefit').textContent = t('benefit');
      s.querySelector('#installBenefit').hidden = ios;
      s.querySelector('.install-steps').hidden = !ios;
      s.querySelector('#installStep1').textContent = t('iosStep1');
      s.querySelector('#installStep2').textContent = t('iosStep2');
      s.querySelector('#installLater').textContent = t('later');
      s.querySelector('#installLater').hidden = ios;
      s.querySelector('#installGo').textContent = ios ? t('ok') : t('install');
    }
    const link = $('landingInstall');
    if (link) {
      const e = env(true);
      link.hidden = e.mobile || decide(e).variant !== 'android';
      link.textContent = t('menu');
      link.lang = lang();
    }
  }

  function show(variant, focus) {
    const s = sheet();
    s.dataset.variant = variant;
    render();
    s.hidden = false;
    document.body.classList.add('has-install-sheet');
    if (focus) s.focus();
  }
  function hide() {
    const s = $('installSheet');
    if (s) s.hidden = true;
    document.body.classList.remove('has-install-sheet');
  }
  function snooze() { memDismissed = Date.now(); store.set(DISMISS_KEY, String(memDismissed)); }
  function dismiss() { snooze(); hide(); }

  function maybeAuto() {
    if (!ready || autoShown) return;
    const d = decide(env());
    if (d.show) { autoShown = true; show(d.variant, false); }
  }
  // menu / landing: opens the sheet (or on desktop goes straight to Chrome's own prompt)
  function open() {
    const e = env(true);
    const d = decide(e);
    if (!d.show) return false;
    if (d.variant === 'android' && !e.mobile) { window.jrPwa?.prompt(); return true; }
    show(d.variant, true);
    return true;
  }
  const available = () => decide(env(true)).show;

  window.jrInstall = { open, available, decide: (manual) => decide(env(manual)), syncLanding: render, hide };

  addEventListener('jr:installable', () => {
    if (!window.jrPwa?.available() && $('installSheet')?.dataset.variant === 'android') hide();
    render();
    maybeAuto();
  });
  addEventListener('appinstalled', () => { store.set(INSTALLED_KEY, String(Date.now())); hide(); render(); });
  // a trip or the alarm takes over: the sheet steps aside (not a dismissal)
  const onDriving = () => { if (env().driving) hide(); };
  for (const id of ['screenLive', 'alarm']) if ($(id)) new MutationObserver(onDriving).observe($(id), { attributes: true, attributeFilter: ['hidden'] });
  new MutationObserver(render).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  fetch('lines.json').then((r) => r.json()).then((d) => { strings = d.ui; render(); }).catch(() => {});
  const arm = () => setTimeout(() => { ready = true; maybeAuto(); }, FIRST_DELAY_MS);
  if (document.readyState === 'complete') arm(); else addEventListener('load', arm, { once: true });
  render();
  dispatchEvent(new CustomEvent('jr:installable', { detail: { available: Boolean(window.jrPwa?.available()) } })); // nav.js re-syncs its menu item
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') browser();
