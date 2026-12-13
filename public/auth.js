// Sign-in sheet and fleet view. Self-contained like trips.js: no app.js changes, never a wall.
// Opens from the header "Sign in" and the start screen; "Skip" closes it. Logic in lib/auth.js,
// copy in lines.json "auth" (en fallback). The fleet view reuses the My trips sample week.

import { createAuth, normalizeMobile, formatMobile, DEMO } from './lib/auth.js';
import { sampleWeek, aggregate, F_MISSED } from './lib/tripstats.js';
import { fill, parsePhone } from './lib/intent.js';
import { memory } from './memory-client.js';
import { dbSync } from './db-client.js';

const $ = (id) => document.getElementById(id);
let ls = null;
try { ls = window.localStorage; } catch { /* storage blocked */ }
const auth = createAuth({ storage: ls });

// Hooks for other lanes: onSignedIn(({ phone, pin, role }) => ...) after a verified PIN (demo logins
// included), onSignedOut(() => ...). Each returns an unsubscribe. Also on window.jrAuth for plain scripts.
export const onSignedIn = (fn) => auth.onSignedIn(fn);
export const onSignedOut = (fn) => auth.onSignedOut(fn);
// Mem0 memory lane: background only, never awaited, never blocks sign-in or sign-out
onSignedIn(({ phone, pin }) => { try { memory.signIn(phone, pin).catch(() => {}); } catch { /* this phone only */ } });
onSignedOut(() => { try { memory.signOut(); } catch { /* ignore */ } });
const CONSENT_KEY = 'jr.memConsentSeen';
let memNote = ''; // one line under "Signed in": consent once on the first sign-in, or "forgotten"
onSignedIn(() => { try { if (!localStorage.getItem(CONSENT_KEY)) { localStorage.setItem(CONSENT_KEY, '1'); memNote = 'consent'; } } catch { memNote = 'consent'; } });
function forgetMemory() {
  memNote = '';
  try { dbSync.forget().catch(() => false); } catch { /* phone only */ } // his account rows: DELETE /api/db/me
  try { memory.forget().catch(() => false).then(() => { memNote = 'forgotten'; refresh(); }); } catch { memNote = 'forgotten'; }
  refresh();
}
const M = (k) => st.mem?.[lang()]?.[k] ?? st.mem?.en?.[k] ?? '';
if (typeof window !== 'undefined') window.jrAuth = { onSignedIn, onSignedOut, open: () => openSignIn(), current: () => auth.current() };
// The account server (/api/db): used when it answers configured:true; otherwise (503, no signal, error)
// sign-in stays on this phone exactly as before. A wrong PIN or a lockout from the server is final.
let dbOn = null;
const dbReady = () => (dbOn ||= dbSync.status().then((x) => x === true, () => false));
async function serverAuth(fn) {
  try { if (!(await dbReady())) return null; return await fn(); } catch { return null; }
}
const st = { lines: null, demoName: null, langs: null, step: 'number', number: '', entry: '', pin1: '', error: '', listening: false, opener: null, loading: null };

function load() {
  st.loading ||= fetch('lines.json').then((r) => r.json())
    .then((l) => { st.lines = l.auth || {}; st.demoName = l.demoName || {}; st.langs = l.langs || {}; st.mem = l.memory || {}; st.fleet = l.fleetDrivers || []; st.company = l.fleetCompany || ''; })
    .catch(() => { st.lines = {}; st.demoName = {}; });
  return st.loading;
}
const lang = () => (['en', 'hi', 'pa', 'ta', 'kn'].includes(document.documentElement.lang) ? document.documentElement.lang : 'en');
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
  st.step = 'number'; st.entry = ''; st.pin1 = ''; st.error = '';
  const el = root('authSheet', 'authTitle');
  renderSheet();
  el.hidden = false;
  el.querySelector('.auth-key')?.focus();
}
// Skip (for mentors): remembered on this phone, like a session
const SKIP_KEY = 'jr.authSkip';
function skip() { try { localStorage.setItem(SKIP_KEY, '1'); } catch { /* this visit only */ } closeSheet(); }
const skipped = () => { try { return localStorage.getItem(SKIP_KEY) === '1'; } catch { return false; } };

// First cold visit: the sign-in screen is the landing, once the start screen is up (never over a
// live or resumed trip). A remembered session or an earlier Skip goes straight to the start screen.
export function shouldLand({ session, skipped: sk, params, startShown }) {
  if (session || sk || !startShown) return false;
  return !['trips', 'auth'].some((k) => params.get(k));
}
function landWhenReady(tries = 0) {
  const start = $('screenStart');
  const startShown = Boolean(start && !start.hidden);
  if (!startShown && tries < 40) { setTimeout(() => landWhenReady(tries + 1), 100); return; }
  if (shouldLand({ session: auth.current(), skipped: skipped(), params: new URLSearchParams(location.search), startShown })) openSignIn();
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

// ---------------------------------------------------------------- big keypad (no small inputs)
const MAXLEN = { number: 10, pin: 4, create: 4, confirm: 4 };
function press(k) {
  if (busy) return;
  const max = MAXLEN[st.step];
  if (k === 'del') st.entry = st.entry.slice(0, -1);
  else if (/^\d$/.test(k) && st.entry.length < max) st.entry += k;
  else return;
  st.error = '';
  renderSheet();
  if (st.step !== 'number' && st.entry.length === 4) submit(); // a full PIN goes by itself
}
let busy = false;
async function submit() {
  if (busy) return;
  if (st.step === 'number') {
    let kind = auth.lookup(st.entry);
    if (kind) { busy = true; const k = await serverAuth(() => dbSync.lookup(normalizeMobile(st.entry))); busy = false; if (k) kind = k; }
    if (!kind) { st.error = T('badNumber'); renderSheet(); return; }
    st.number = normalizeMobile(st.entry); st.step = kind === 'known' ? 'pin' : 'create'; st.entry = ''; st.error = '';
    renderSheet(); return;
  }
  if (st.step === 'create') { st.pin1 = st.entry; st.step = 'confirm'; st.entry = ''; renderSheet(); return; }
  busy = true;
  const r = await signInVia(st.step === 'confirm' ? 'create' : 'pin', st.number, st.entry, st.pin1);
  busy = false;
  if (!r.ok && r.error === 'noMatch') { st.step = 'create'; st.pin1 = ''; }
  st.entry = '';
  await done(r);
}

// server first (when configured), else this phone; the server's answer is mapped to the same shape
async function signInVia(step, number, pin, pin1) {
  if (step === 'create' && pin !== pin1) return auth.create(number, pin1, pin); // 'noMatch' locally
  const sr = await serverAuth(() => (step === 'create' ? dbSync.signUp(number, pin, { lang: lang() }) : dbSync.signIn(number, pin)));
  if (sr?.ok) return auth.adopt(number, sr, pin);
  if (sr) return sr;
  return step === 'create' ? auth.create(number, pin1, pin) : auth.signIn(number, pin);
}

// say the number: one listen with the browser recogniser, parsed by setup's parsePhone
function sayNumber() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  const rec = new SR();
  rec.lang = st.langs?.[lang()]?.code || 'en-IN';
  rec.interimResults = false; rec.maxAlternatives = 3;
  st.listening = true; st.error = ''; renderSheet();
  let got = false;
  rec.onresult = (e) => {
    const alts = [...(e.results[0] || [])].map((a) => a.transcript);
    const hit = alts.map(parsePhone).find((p) => p.ok);
    got = true;
    if (hit) { st.entry = hit.digits; st.error = ''; } else st.error = T('notHeard');
  };
  rec.onerror = () => { if (!got) st.error = T('notHeard'); };
  rec.onend = () => { st.listening = false; if (!got && !st.error) st.error = T('notHeard'); renderSheet(); };
  try { rec.start(); } catch { st.listening = false; st.error = T('notHeard'); renderSheet(); }
}
const canSay = () => typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

function keypad() {
  const key = (k, label, aria) => h('button', { class: `secondary auth-key${k === 'del' ? ' auth-key-del' : ''}`, type: 'button', 'data-key': k, 'aria-label': aria || label, text: label, onclick: () => press(k) });
  return h('div', { class: 'auth-pad', role: 'group', 'aria-label': T('keypad') },
    ...'123456789'.split('').map((d) => key(d, d)),
    h('span', { 'aria-hidden': 'true' }), key('0', '0'), key('del', '⌫', T('delete')));
}

function display() {
  if (st.step === 'number') {
    const e = st.entry;
    const shown = e.length > 5 ? `${e.slice(0, 5)} ${e.slice(5)}` : e;
    return h('p', { id: 'authDisplay', class: 'auth-display', 'aria-live': 'polite' },
      h('span', { class: 'auth-cc', text: '+91' }), h('span', { class: e ? '' : 'auth-ph', text: shown || '_____ _____' }));
  }
  return h('p', { id: 'authDisplay', class: 'auth-display auth-dots', 'aria-live': 'polite', 'aria-label': `${st.entry.length}/4` },
    ...[0, 1, 2, 3].map((i) => h('span', { class: `auth-dot${i < st.entry.length ? ' on' : ''}` })));
}

function renderSheet() {
  const el = $('authSheet');
  if (!el) return;
  el.lang = lang();
  const fk = el.contains(document.activeElement) ? document.activeElement.dataset?.key || document.activeElement.id : null;
  const step = st.step;
  const label = { number: T('mobile'), pin: T('enterPin'), create: T('newPin'), confirm: T('pinAgain') }[step];
  const top = step === 'number'
    ? (canSay() ? h('button', { id: 'authSay', class: 'secondary auth-say', type: 'button', disabled: st.listening || null, text: st.listening ? T('listening') : T('sayNumber'), onclick: sayNumber }) : null)
    : h('p', { class: 'auth-num' }, h('span', { text: `+91 ${formatMobile(st.number)}` }),
      h('button', { class: 'link-btn', type: 'button', text: T('changeNum'), onclick: () => { st.step = 'number'; st.entry = st.number; st.error = ''; renderSheet(); } }));
  const entry = h('section', { class: 'trips-card auth-entry' },
    h('p', { class: 'tr-label', text: label }),
    display(),
    h('p', { id: 'authError', class: 'auth-error', role: 'alert', text: st.error || '' }),
    keypad(),
    step === 'number' ? h('button', { id: 'authNext', class: 'primary auth-next', type: 'button', disabled: st.entry.length !== 10 || null, text: T('next'), onclick: submit }) : null,
    top,
    h('p', { class: 'trips-foot', text: T('otpLater') }));

  const creds = (kind) => h('small', { class: 'auth-creds', lang: 'en', text: `${formatMobile(DEMO[kind].number)} · PIN ${DEMO[kind].pin}` });
  const demo = (kind) => async () => { if (busy) return; busy = true; try { done(await signInVia('pin', DEMO[kind].number, DEMO[kind].pin)); } finally { busy = false; } };

  // landing for new users: "Demo login" is as big as the keypad path; fleet demo and Skip stay quiet
  el.replaceChildren(
    h('div', { class: 'trips-head' },
      h('div', { class: 'th-text' }, h('p', { class: 'tr-label th-eyebrow', text: 'JAAGTE RAHO' }), h('h2', { id: 'authTitle', text: step === 'create' || step === 'confirm' ? T('createTitle') : T('title') })),
      h('div', { class: 'th-right' }, h('button', { id: 'authSkip', class: 'link-btn', type: 'button', text: T('skip'), onclick: skip }))),
    h('div', { class: 'trips-wrap auth-wrap' },
      h('section', { class: 'trips-card auth-demo' },
        h('button', { id: 'authDemoDriver', class: 'primary', type: 'button', text: T('demoDriver'), onclick: demo('driver') }),
        creds('driver')),
      entry,
      h('p', { class: 'auth-demo' },
        h('button', { id: 'authDemoFleet', class: 'link-btn', type: 'button', text: T('demoFleet'), onclick: demo('fleet') }),
        creds('fleet')),
      h('p', { class: 'trips-foot', text: T('onPhone') }),
      auth.storageWorks() ? null : h('p', { class: 'trips-foot', text: T('noStorage') })));
  if (fk) (el.querySelector(`[data-key="${fk}"]`) || $(fk) || el.querySelector('.auth-key'))?.focus(); // keep focus on the key just pressed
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

// The fleet owner's drivers from the database when there are rows (GET /api/db/fleet); the demo
// fleet there is seeded server-side and flagged sample, so the SAMPLE tag stays. Otherwise the
// on-phone sample week, as before. The fetch is background: the sample table shows first.
let fleetLive = null;
export async function openFleet({ fromServer = false } = {}) {
  await load();
  const el = root('fleetView', 'fleetTitle');
  const live = fleetLive && fleetLive.drivers.length ? fleetLive : null;
  const isSample = !live || live.sample;
  el.classList.toggle('is-sample', isSample);
  el.lang = lang();
  const flag = T('sampleData');
  const cols = Array.isArray(T('cols')) ? T('cols') : [];
  const num = (x) => (x == null ? '–' : Number(x).toFixed(1).replace(/\.0$/, ''));
  const rows = live
    ? live.drivers.map((r) => h('tr', {},
      h('td', { text: r.name || '–' }),
      h('td', { class: 'num', text: String(r.nights) }),
      h('td', { class: 'num', text: String(r.alarms) }),
      h('td', { class: 'num', text: num(r.hours) })))
    : fleetRows().map((r) => h('tr', {},
      h('td', { text: st.fleet?.[r.n - 1] || fill(T('driverN'), { n: r.n }) }),
      h('td', { class: 'num', text: String(r.nights) }),
      h('td', { class: 'num', text: String(r.alarms) }),
      h('td', { class: 'num', text: num(r.nightHours) }),
      h('td', { class: 'num', text: r.answeredPct == null ? '–' : `${r.answeredPct}%` })));
  const sub = live ? T('fleetSub').replace(/\d+/, String(live.drivers.length)) : T('fleetSub');
  el.replaceChildren(
    h('div', { class: 'trips-head' },
      h('div', { class: 'th-text' }, h('p', { class: 'tr-label th-eyebrow', text: [T('fleetRole'), live?.fleet || st.company].filter(Boolean).join(' · ') }), h('h2', { id: 'fleetTitle', text: T('fleetTitle') })),
      h('div', { class: 'th-right' }, isSample ? tag(flag) : null, closeBtn(() => { el.hidden = true; $('demoDriverBtn')?.focus(); }))),
    h('div', { class: 'trips-wrap' },
      h('section', { class: 'trips-card trips-fleet', 'data-source': live ? 'db' : 'phone' },
        h('div', { class: 'tc-head' }, h('p', { class: 'tr-label', text: sub }), isSample ? tag(flag) : null),
        h('table', { class: 'tfl-table' },
          h('thead', {}, h('tr', {}, (live ? cols.slice(0, 4) : cols).map((c) => h('th', { scope: 'col', text: c })))),
          h('tbody', {}, rows))),
      isSample ? h('p', { class: 'trips-foot', text: T('fleetFoot') }) : null));
  const wasHidden = el.hidden;
  el.hidden = false;
  if (wasHidden || !fromServer) el.querySelector('.trips-close')?.focus();
  if (!fromServer && auth.current()?.role === 'fleet' && dbSync.signed()) {
    dbSync.fleet().then((data) => {
      if (!data || !data.drivers.length) return;
      fleetLive = data;
      if (!el.hidden) openFleet({ fromServer: true });
    }).catch(() => {});
  }
}

// ---------------------------------------------------------------- header + start screen state
function refresh() {
  const s = auth.current();
  const hb = $('authBtn'), who = $('authWho');
  if (hb) hb.textContent = s ? T('signOut') : T('signIn');
  if (who) {
    let text = '';
    if (s?.role === 'fleet') text = `${T('fleetRole')} · ${formatMobile(s.number)}`;
    else if (s?.demo) text = `${st.demoName?.[lang()] || 'Ramesh'} · ${T('driverRole')}`;
    else if (s) text = [s.name, `+91 ${formatMobile(s.number)}`].filter(Boolean).join(' · ');
    who.replaceChildren(text ? h('span', { text: fill(T('signedAs'), { name: text }) }) : '',
      s?.role === 'fleet' ? h('button', { id: 'openFleetBtn', class: 'link-btn', type: 'button', text: T('fleetTitle'), onclick: () => openFleet() }) : '',
      s && M('forget') ? h('button', { id: 'memForgetBtn', class: 'link-btn', type: 'button', text: M('forget'), onclick: forgetMemory }) : '',
      s && memNote && M(memNote) ? h('span', { id: 'memNote', class: 'auth-mem', text: M(memNote) }) : '');
    who.hidden = !s;
  }
}

function signOut() {
  memNote = '';
  fleetLive = null;
  try { dbSync.signOut(); } catch { /* ignore */ }
  auth.signOut();
  if ($('fleetView')) $('fleetView').hidden = true;
  refresh();
}

function wire() {
  const hb = $('authBtn');
  if (hb) hb.onclick = () => (auth.current() ? signOut() : openSignIn());
  window.addEventListener('jr:signin', () => openSignIn()); // from the My trips fleet card
  document.addEventListener('keydown', (e) => {
    const sheet = $('authSheet');
    if (sheet && !sheet.hidden && !e.metaKey && !e.ctrlKey) {
      if (/^\d$/.test(e.key)) { e.preventDefault(); press(e.key); return; }
      if (e.key === 'Backspace') { e.preventDefault(); press('del'); return; }
      if (e.key === 'Enter' && st.step === 'number' && e.target?.tagName !== 'BUTTON') { e.preventDefault(); submit(); return; }
    }
    if (e.key !== 'Escape') return;
    for (const id of ['authSheet', 'fleetView']) if ($(id) && !$(id).hidden) { e.stopPropagation(); if (id === 'authSheet') closeSheet(); else $(id).hidden = true; return; }
  }, true);
  new MutationObserver(() => {
    refresh();
    if ($('authSheet') && !$('authSheet').hidden) renderSheet();
    if ($('fleetView') && !$('fleetView').hidden) openFleet({ fromServer: true });
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  load().then(refresh);
  const q = new URLSearchParams(location.search).get('auth'); // direct links for review screenshots
  if (q === '1' || new URLSearchParams(location.search).get('login') === '1') openSignIn();
  if (q === 'fleet') openFleet();
  else if (!$('authSheet') || $('authSheet').hidden) landWhenReady();
}
if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire(); }
