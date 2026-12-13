// Cold-visit landing (no session): the routes background, Tara's golden orb, one headline, one Hindi line,
// "Try Tara now" (the sheet's demo login, then straight into the demo) and "Sign in" (the existing sheet).
// English by default. Presentation only: auth.js owns the session and passes the actions in.
import { createOrb } from '../orb.js';

let orb = null;
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === 'text') n.textContent = v; else if (k.startsWith('on')) n[k] = v; else n.setAttribute(k, v); }
  n.append(...kids);
  return n;
};

export function landingShown() { const l = document.getElementById('landing'); return Boolean(l && !l.hidden); }

export function hideLanding() {
  const l = document.getElementById('landing');
  if (!l || l.hidden) return;
  l.hidden = true;
  document.body.classList.remove('has-landing');
  orb?.setPaused?.(true);
}

// actions: { onTry, onSignIn, onFleet } (all from auth.js)
export function showLanding({ onTry, onSignIn, onFleet }) {
  let l = document.getElementById('landing');
  if (!l) {
    let busy = false;
    const tryBtn = el('button', { id: 'landingTry', class: 'primary landing-try', type: 'button', text: 'Try Tara now',
      onclick: async () => { if (busy) return; busy = true; tryBtn.disabled = true; try { await onTry(); } finally { busy = false; tryBtn.disabled = false; } } });
    const cv = el('canvas', { id: 'landingOrb', class: 'tara-orb landing-orb-cv' });
    l = el('section', { id: 'landing', class: 'landing', lang: 'en', 'aria-labelledby': 'landingTitle' },
      el('p', { class: 'landing-brand', text: 'JAAGTE RAHO' }),
      el('div', { class: 'landing-orb', 'aria-hidden': 'true' }, cv),
      el('h1', { id: 'landingTitle', class: 'landing-title', text: 'Tara keeps him talking.' }),
      el('p', { class: 'landing-hi', lang: 'hi', text: 'हर पड़ाव तक, आपके साथ' }),
      el('div', { class: 'landing-actions' }, tryBtn,
        el('button', { id: 'landingSignIn', class: 'secondary landing-signin', type: 'button', text: 'Sign in', onclick: () => onSignIn() })),
      el('p', { class: 'landing-links' },
        el('button', { id: 'landingFleet', class: 'link-btn', type: 'button', text: 'For fleet owners', onclick: () => onFleet() }),
        el('a', { id: 'landingEval', class: 'link-btn', href: '/eval.html', text: 'Run the tests' }),
        // desktop only, and only while Chrome's install prompt is ready (install.js decides and labels it)
        el('button', { id: 'landingInstall', class: 'link-btn', type: 'button', hidden: '', text: 'Install app', onclick: () => window.jrInstall?.open?.() })));
    document.body.append(l);
    try {
      const rm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      orb = createOrb(cv, { reducedMotion: rm, palette: 'tara' });
      orb.setState?.('idle');
    } catch { orb = null; /* the page works without the orb */ }
  }
  l.hidden = false;
  window.jrInstall?.syncLanding?.();
  document.body.classList.add('has-landing');
  orb?.setPaused?.(false);
  return l;
}
