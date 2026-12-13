// Sign-in sheet and fleet view. Self-contained like trips.js: no app.js changes, never a wall.
// Opens from the header "Sign in" and the start screen; "Skip" closes it. Logic in lib/auth.js,
// copy in lines.json "auth" (en fallback). The fleet view reuses the My trips sample week.

import { createAuth, normalizeMobile, formatMobile, DEMO } from './lib/auth.js';
import { sampleWeek, aggregate, F_MISSED } from './lib/analytics.js';
import { fill } from './lib/intent.js';

const $ = (id) => document.getElementById(id);
let ls = null;
try { ls = window.localStorage; } catch { /* storage blocked */ }
const auth = createAuth({ storage: ls });
const st = { lines: null, demoName: null, step: 'number', number: '', error: '', opener: null, loading: null };

function load() {
  st.loading ||= fetch('lines.json').then((r) => r.json())
    .then((l) => { st.lines = l.auth || {}; st.demoName = l.demoName || {}; })
    .catch(() => { st.lines = {}; st.demoName = {}; });
  return st.loading;
}
const lang = () => (['en', 'hi', 'pa', 'ta'].includes(document.documentElement.lang) ? document.documentElement.lang : 'en');
const T = (k) => st.lines?.[lang()]?.[k] ?? st.lines?.en?.[k] ?? k;

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k.startsWith('on')) el[k] = v; else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c);
  return el;
}
const tag = (text) => h('span', { class: 'tag tag-warn', text });
const closeBtn = (onclick) => h('button', { class: 'trips-close', type: 'button', 'aria-label': T('close'), onclick },
  h('span', { 'aria-hidden': 'true', text: '✕' }));

function root(id, label) {
  let el = $(id);
  if (!el) { el = h('aside', { id, class: 'trips auth', hidden: true, role: 'dialog', 'aria-labelledby': label }); document.body.append(el); }
  return el;
}

// ---------------------------------------------------------------- sheet
export async function openSignIn() {
  await load();
  st.opener = document.activeElement;
  st.step = 'number'; st.error = '';
  const el = root('authSheet', 'authTitle');
  renderSheet();
  el.hidden = false;
  el.querySelector('input')?.focus();
}
function closeSheet() {
  const el = $('authSheet');
  if (!el || el.hidden) return;
  el.hidden = true;
  (st.opener && document.contains(st.opener) ? st.opener : $('demoDriverBtn'))?.focus?.();
}

function errorText(r) {
  if (r.error === 'wrongPin') return fill(T('wrongPin'), { n: r.left });
  if (r.error === 'locked') return fill(T('locked'), { s: Math.ceil(r.waitMs / 1000) });
  return T(r.error === 'exists' || r.error === 'unknown' ? 'badNumber' : r.error);
}

async function done(r) {
  if (!r.ok) { st.error = errorText(r); renderSheet(); return; }
  closeSheet();
  refresh();
  if (r.session.role === 'fleet') openFleet();
}

function pinInput(id, label) {
  return h('label', { class: 'auth-field' }, h('span', { class: 'tr-label', text: label }),
    h('input', { id, class: 'typed-input', type: 'password', inputmode: 'numeric', pattern: '[0-9]*', maxlength: '4', autocomplete: 'off', required: true }));
}

function renderSheet() {
  const el = $('authSheet');
  el.lang = lang();
  const err = h('p', { id: 'authError', class: 'auth-error', role: 'alert', text: st.error || '' });
  let form;
  if (st.step === 'number') {
    form = h('form', { class: 'auth-form', novalidate: true, onsubmit: (e) => {
      e.preventDefault();
      const v = $('authNumber').value;
      const kind = auth.lookup(v);
      if (!kind) { st.error = T('badNumber'); renderSheet(); return; }
      st.number = normalizeMobile(v); st.step = kind === 'known' ? 'pin' : 'create'; st.error = '';
      renderSheet(); $('authPin')?.focus();
    } },
    h('label', { class: 'auth-field' }, h('span', { class: 'tr-label', text: T('mobile') }),
      h('span', { class: 'auth-row' }, h('span', { class: 'auth-cc', text: '+91' }),
        h('input', { id: 'authNumber', class: 'typed-input', type: 'tel', inputmode: 'tel', autocomplete: 'tel-national', maxlength: '16', placeholder: '98765 43210', value: st.number ? formatMobile(st.number) : null }))),
    err,
    h('button', { class: 'primary', type: 'submit', text: T('next') }));
  } else {
    const create = st.step === 'create';
    form = h('form', { class: 'auth-form', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
      const r = create ? await auth.create(st.number, $('authPin').value, $('authPin2').value) : await auth.signIn(st.number, $('authPin').value);
      await done(r);
    } },
    h('p', { class: 'auth-num' }, h('span', { text: `+91 ${formatMobile(st.number)}` }),
      h('button', { class: 'link-btn', type: 'button', text: T('changeNum'), onclick: () => { st.step = 'number'; st.error = ''; renderSheet(); $('authNumber')?.focus(); } })),
    pinInput('authPin', create ? T('newPin') : T('pin')),
    create ? pinInput('authPin2', T('pinAgain')) : null,
    err,
    h('button', { class: 'primary', type: 'submit', text: create ? T('create') : T('go') }));
  }

  const demoBtn = (kind, label) => h('div', { class: 'auth-demo' },
    h('button', { id: kind === 'driver' ? 'authDemoDriver' : 'authDemoFleet', class: 'secondary', type: 'button', text: label, onclick: async () => done(await auth.demo(kind)) }),
    h('small', { class: 'auth-creds', lang: 'en', text: `${formatMobile(DEMO[kind].number)} · PIN ${DEMO[kind].pin}` }));

  el.replaceChildren(
    h('div', { class: 'trips-head' },
      h('div', { class: 'th-text' }, h('h2', { id: 'authTitle', text: st.step === 'create' ? T('createTitle') : T('title') })),
      h('div', { class: 'th-right' }, h('button', { id: 'authSkip', class: 'link-btn', type: 'button', text: T('skip'), onclick: closeSheet }), closeBtn(closeSheet))),
    h('div', { class: 'trips-wrap auth-wrap' },
      h('section', { class: 'trips-card' }, form,
        h('p', { class: 'trips-foot', text: T('otpLater') })),
      h('section', { class: 'trips-card' },
        h('div', { class: 'tc-head' }, h('p', { class: 'tr-label', text: T('demoTitle') }), tag('DEMO')),
        demoBtn('driver', T('demoDriver')), demoBtn('fleet', T('demoFleet'))),
      h('p', { class: 'trips-foot', text: T('onPhone') }),
      auth.storageWorks() ? null : h('p', { class: 'trips-foot', text: T('noStorage') })));
}

// ---------------------------------------------------------------- fleet view (SAMPLE DATA)
// three sample drivers, each a share of the My trips sample week, summed by the same aggregate()
const DRIVERS = [[1, 3, 0], [2, 4], [5, 6]];
function startOfToday() { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }
export function fleetRows(anchor = startOfToday()) {
  const week = sampleWeek(anchor);
  return DRIVERS.map((ix, i) => {
    const trips = ix.map((k) => week[k]).sort((a, b) => a.start - b.start);
    const a = aggregate(trips);
    const reds = trips.reduce((n, t) => n + t.pts.filter((p) => p[3] === 'r' || p[4] & F_MISSED).length, 0);
    return { n: i + 1, nights: trips.length, alarms: reds, nightHours: a.nightHours, answeredPct: a.answeredPct, sample: trips.every((t) => t.sample) };
  }).sort((x, y) => y.alarms - x.alarms);
}

export async function openFleet() {
  await load();
  const el = root('fleetView', 'fleetTitle');
  el.classList.add('is-sample');
  el.lang = lang();
  const flag = T('sampleData');
  const cols = T('cols');
  const num = (x) => (x == null ? '–' : Number(x).toFixed(1).replace(/\.0$/, ''));
  el.replaceChildren(
    h('div', { class: 'trips-head' },
      h('div', { class: 'th-text' }, h('p', { class: 'tr-label th-eyebrow', text: T('fleetRole') }), h('h2', { id: 'fleetTitle', text: T('fleetTitle') })),
      h('div', { class: 'th-right' }, tag(flag), closeBtn(() => { el.hidden = true; $('demoDriverBtn')?.focus(); }))),
    h('div', { class: 'trips-wrap' },
      h('section', { class: 'trips-card trips-fleet' },
        h('div', { class: 'tc-head' }, h('p', { class: 'tr-label', text: T('fleetSub') }), tag(flag)),
        h('table', { class: 'tfl-table' },
          h('thead', {}, h('tr', {}, (Array.isArray(cols) ? cols : []).map((c) => h('th', { scope: 'col', text: c })))),
          h('tbody', {}, fleetRows().map((r) => h('tr', {},
            h('td', { text: fill(T('driverN'), { n: r.n }) }),
            h('td', { class: 'num', text: String(r.nights) }),
            h('td', { class: 'num', text: String(r.alarms) }),
            h('td', { class: 'num', text: num(r.nightHours) }),
            h('td', { class: 'num', text: r.answeredPct == null ? '–' : `${r.answeredPct}%` })))))),
      h('p', { class: 'trips-foot', text: T('fleetFoot') })));
  el.hidden = false;
  el.querySelector('.trips-close')?.focus();
}

// ---------------------------------------------------------------- header + start screen state
function refresh() {
  const s = auth.current();
  const hb = $('authBtn'), sb = $('signInBtn'), who = $('authWho');
  if (hb) hb.textContent = s ? T('signOut') : T('signIn');
  if (sb) { sb.hidden = Boolean(s); sb.textContent = T('signIn'); }
  if (who) {
    let text = '';
    if (s?.role === 'fleet') text = `${T('fleetRole')} · ${formatMobile(s.number)}`;
    else if (s?.demo) text = `${st.demoName?.[lang()] || 'Raju'} · ${T('driverRole')}`;
    else if (s) text = [s.name, `+91 ${formatMobile(s.number)}`].filter(Boolean).join(' · ');
    who.replaceChildren(text ? h('span', { text: fill(T('signedAs'), { name: text }) }) : '',
      s?.role === 'fleet' ? h('button', { id: 'openFleetBtn', class: 'link-btn', type: 'button', text: T('fleetTitle'), onclick: () => openFleet() }) : '');
    who.hidden = !s;
  }
}

function signOut() {
  auth.signOut();
  if ($('fleetView')) $('fleetView').hidden = true;
  refresh();
}

function wire() {
  const hb = $('authBtn');
  if (hb) hb.onclick = () => (auth.current() ? signOut() : openSignIn());
  const sb = $('signInBtn');
  if (sb) sb.onclick = () => openSignIn();
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    for (const id of ['authSheet', 'fleetView']) if ($(id) && !$(id).hidden) { e.stopPropagation(); if (id === 'authSheet') closeSheet(); else $(id).hidden = true; return; }
  }, true);
  new MutationObserver(() => {
    refresh();
    if ($('authSheet') && !$('authSheet').hidden) renderSheet();
    if ($('fleetView') && !$('fleetView').hidden) openFleet();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  load().then(refresh);
  const q = new URLSearchParams(location.search).get('auth'); // direct links for review screenshots
  if (q === '1') openSignIn();
  if (q === 'fleet') openFleet();
}
if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire(); }
