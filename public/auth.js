// Sign-in sheet and fleet view. Self-contained like trips.js: no app.js changes, never a wall.
// Opens from the header "Sign in" and the start screen; "Skip" closes it. Logic in lib/auth.js,
// copy in lines.json "auth" (en fallback). The fleet view reuses the My trips sample week.

import { createAuth, normalizeMobile, formatMobile, cleanPhoneInput, formatPartial, phoneProblem, DEMO } from './lib/auth.js';
import { sampleWeek, aggregate, F_MISSED } from './lib/tripstats.js';
import { fill, parsePhone } from './lib/intent.js';
import { memory } from './memory-client.js';
import { dbSync } from './db-client.js';
import { showLanding, hideLanding } from './ui/landing.js';

const $ = (id) => document.getElementById(id);
let ls = null;
try { ls = window.localStorage; } catch { /* storage blocked */ }
const auth = createAuth({ storage: ls });

// Hooks for other lanes: onSignedIn(({ phone, pin, role }) => ...) after a verified PIN (demo logins
// included), onSignedOut(() => ...). Each returns an unsubscribe. Also on window.jrAuth for plain scripts.
export const onSignedIn = (fn) => auth.onSignedIn(fn);
export const onSignedOut = (fn) => auth.onSignedOut(fn);
// Mem0 memory lane: background only, never awaited, never blocks sign-in or sign-out
// Per-account isolation: when a different number signs in on this phone, drop the previous account's
// local profile and Tara's local memory first, so a real driver never inherits the demo's "Ramesh".
const LAST_KEY = 'jr.lastAccount';
function switchAccount(phone) {
  let last = null;
  try { last = localStorage.getItem(LAST_KEY); } catch { /* storage off */ }
  if (last === phone) return;
  try { memory.clearLocal?.(); } catch { /* ignore */ }
  try { localStorage.removeItem('jr.profile'); localStorage.setItem(LAST_KEY, phone); } catch { /* storage off */ }
}
onSignedIn(({ phone }) => { try { switchAccount(String(phone || '')); } catch { /* this phone only */ } });
onSignedIn(({ phone, pin }) => { try { memory.signIn(phone, pin).catch(() => {}); } catch { /* this phone only */ } });
onSignedOut(() => { try { memory.signOut(); } catch { /* ignore */ } });
const CONSENT_KEY = 'jr.memConsentSeen';
let memNote = ''; // one line under "Signed in": consent once on the first sign-in, or "forgotten"
onSignedIn(() => { try { if (!localStorage.getItem(CONSENT_KEY)) { localStorage.setItem(CONSENT_KEY, '1'); memNote = 'consent'; } } catch { memNote = 'consent'; } });
// destructive: the first tap arms it ("tap again to delete"), a second tap within 5 s deletes
let forgetArmed = 0;
function forgetMemory(e) {
  const b = e?.currentTarget;
  if (!forgetArmed || Date.now() - forgetArmed > 5000) {
    forgetArmed = Date.now();
    if (b) { b.textContent = M('forgetConfirm') || M('forget'); setTimeout(() => { if (forgetArmed && Date.now() - forgetArmed >= 5000) { forgetArmed = 0; refresh(); } }, 5050); }
    return;
  }
  forgetArmed = 0;
  memNote = '';
  try { dbSync.forget().catch(() => false); } catch { /* phone only */ } // his account rows: DELETE /api/db/me
  try { memory.forget().catch(() => false).then(() => { memNote = 'forgotten'; refresh(); }); } catch { memNote = 'forgotten'; }
  refresh();
}
const M = (k) => st.mem?.[lang()]?.[k] ?? st.mem?.en?.[k] ?? '';
if (typeof window !== 'undefined') window.jrAuth = { onSignedIn, onSignedOut, open: () => openSignIn(), current: () => auth.current(), fillSpoken: (a) => fillSpoken(a) };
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
  checkOtp().then((on) => { fbConfig = on; showOtp(); }); // never blocks the sheet
  hideLanding();
  st.opener = document.activeElement;
  st.step = 'number'; st.entry = ''; st.pin1 = ''; st.error = ''; st.otp = null; st.sending = false;
  const el = root('authSheet', 'authTitle');
  renderSheet();
  el.hidden = false;
  // focus the field on a desktop; on a phone, the big keypad is on screen and the OS keyboard stays shut
  if (matchMedia?.('(pointer: fine)').matches) $('authNumber')?.focus();
}
// No anonymous path: without a session the sign-in screen is the landing (never over a live or
// resumed trip) and it cannot be closed. ?demo=1 with no session signs in as the demo driver.
export function shouldLand({ session, params, startShown }) {
  if (session || !startShown) return false;
  return !(params && params.get('demo') === '1');
}
export const shouldAutoDemo = ({ session, params }) => !session && Boolean(params) && params.get('demo') === '1';
async function landWhenReady(tries = 0) {
  const start = $('screenStart');
  const startShown = Boolean(start && !start.hidden);
  if (!startShown && tries < 40) { setTimeout(() => landWhenReady(tries + 1), 100); return; }
  const params = new URLSearchParams(location.search);
  if (shouldAutoDemo({ session: auth.current(), params })) { const r = await demoLogin('driver'); if (r?.ok) return; }
  if (shouldLand({ session: auth.current(), params, startShown })) land();
}
// the cold default is the landing; the sheet opens only from its "Sign in" (or an own-trip start)
function land() {
  showLanding({
    // "Try Tara now" never skips the login: it opens the sign-in screen and runs the visible demo-account login there
    onTry: async () => { hideLanding(); await openSignIn(); if (!busy) { busy = true; try { await demoLogin('driver'); } finally { busy = false; } } },
    onSignIn: () => { hideLanding(); openSignIn(); }, // onclick: the landing's Sign in
    onFleet: () => demoLogin('fleet'),
  });
}
onSignedIn(() => hideLanding());

function closeSheet() {
  const el = $('authSheet');
  if (!el || el.hidden) return;
  if (!auth.current()) return; // no anonymous path: the sheet stays until a sign-in
  el.hidden = true;
  (st.opener && document.contains(st.opener) ? st.opener : $('demoDriverBtn'))?.focus?.();
}

function errorText(r) {
  if (r.error === 'wrongPin') return fill(T('wrongPin'), { n: r.left });
  if (r.error === 'locked') return fill(T('locked'), { s: Math.ceil(r.waitMs / 1000) });
  return T(r.error === 'exists' || r.error === 'unknown' ? 'badNumber' : r.error);
}

// demo login: Ramesh goes STRAIGHT into the 2-minute demo; the fleet demo opens the fleet view
async function demoLogin(kind = 'driver') {
  await load();
  // A visible demo LOGIN: the demo number is filled in, the button says it is signing in, then it does.
  const btn = $(kind === 'driver' ? 'authDemoDriver' : 'authDemoFleet');
  if ($('authNumber') && st.step === 'number') { try { setNumber(DEMO[kind].number, { from: 'demo' }); } catch { /* still signs in */ } }
  if (btn) { btn.textContent = T('demoSigningIn'); btn.disabled = true; await new Promise((res) => setTimeout(res, 900)); }
  const r = await signInVia('pin', DEMO[kind].number, DEMO[kind].pin);
  if (btn && !r?.ok) { btn.textContent = T(kind === 'driver' ? 'demoDriver' : 'demoFleet'); btn.disabled = false; }
  await done(r);
  if (r?.ok && kind === 'driver') startDemo();
  return r;
}
const startDemo = () => setTimeout(() => $('demoDriverBtn')?.click(), 0);

async function done(r) {
  if (!r.ok) { st.error = errorText(r); renderSheet(); return; }
  closeSheet();
  refresh();
  if (r.session.role === 'fleet') openFleet();
}

// ---------------------------------------------------------------- entry: real inputs + big keypad
// The phone field is a real <input>: paste, autofill, keyboard and Enter all work. The keypad and the
// spoken number only write into that same input. PIN and SMS code are real inputs too (paste works).
const PIN_STEPS = { pin: 4, create: 4, confirm: 4, otp: 6 };
let busy = false;
const field = () => (st.step === 'number' ? $('authNumber') : $('authCode'));

// number field: keep the value clean ("98765 43210"), never wipe it on error
function setNumber(raw, { from = 'type' } = {}) {
  const inp = $('authNumber');
  const d = cleanPhoneInput(raw);
  st.entry = d;
  if (inp) { inp.value = formatPartial(d); try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch { /* not focusable */ } }
  // inline error once a full number is there and looks wrong (or on paste / voice of a bad number)
  const p = phoneProblem(d);
  st.error = p === 'start' || (p === 'short' && from !== 'type' && d.length > 0) ? T(p === 'start' ? 'badStart' : 'badNumber') : '';
  syncNumberUI();
}
function syncNumberUI() {
  const err = $('authError'); if (err) err.textContent = st.error || '';
  const next = $('authNext'); if (next) next.disabled = phoneProblem(st.entry) !== null;
  const otp = $('authOtp'); if (otp) otp.disabled = phoneProblem(st.entry) !== null;
  $('authNumber')?.setAttribute('aria-invalid', st.error ? 'true' : 'false');
}
function setCode(raw) {
  const inp = $('authCode');
  const max = PIN_STEPS[st.step] || 4;
  const d = String(raw ?? '').replace(/\D/g, '').slice(0, max);
  st.entry = d;
  if (inp && inp.value !== d) inp.value = d;
  if (d.length) { st.error = ''; const err = $('authError'); if (err) err.textContent = ''; }
  if (d.length === max) submit(); // a full PIN or code goes by itself
}

function press(k) {
  if (busy) return;
  const cur = st.step === 'number' ? st.entry : ($('authCode')?.value || '');
  const v = k === 'del' ? cur.slice(0, -1) : /^\d$/.test(k) ? cur + k : cur;
  if (st.step === 'number') setNumber(v.length > 10 ? cur : v); else setCode(v);
}

async function submit() {
  if (busy) return;
  if (st.step === 'number') {
    const p = phoneProblem(st.entry);
    if (p) { st.error = T(p === 'start' ? 'badStart' : 'badNumber'); syncNumberUI(); $('authNumber')?.focus(); return; }
    let kind = auth.lookup(st.entry);
    if (kind) { busy = true; const k = await serverAuth(() => dbSync.lookup(normalizeMobile(st.entry))); busy = false; if (k) kind = k; }
    if (!kind) { st.error = T('badNumber'); syncNumberUI(); return; }
    st.number = normalizeMobile(st.entry); st.step = kind === 'known' ? 'pin' : 'create'; st.entry = ''; st.error = '';
    renderSheet(); $('authCode')?.focus(); return;
  }
  if (st.step === 'create') { st.pin1 = st.entry; st.step = 'confirm'; st.entry = ''; renderSheet(); $('authCode')?.focus(); return; }
  busy = true;
  let r;
  if (st.step === 'otp') {
    r = st.otp ? await st.otp.confirm(st.entry) : { ok: false, error: 'codeFail' };
    if (r.ok) r = auth.signInVerified(st.number, { via: 'otp', idToken: r.idToken });
  } else {
    r = await signInVia(st.step === 'confirm' ? 'create' : 'pin', st.number, st.entry, st.pin1);
  }
  busy = false;
  if (!r.ok && r.error === 'noMatch') { st.step = 'create'; st.pin1 = ''; }
  st.entry = '';
  await done(r);
  if (!r.ok) $('authCode')?.focus();
}

// SMS code (Firebase): SDK and config are loaded only on this tap
async function getOtp() {
  if (busy || phoneProblem(st.entry)) { submit(); return; }
  busy = true;
  st.number = st.entry; st.error = ''; st.sending = true; renderSheet();
  try {
    const { sendCode } = await import('./firebase-otp.js');
    st.otp = await sendCode(st.number, { container: $('authRecaptcha'), lang: lang() === 'en' ? 'en' : lang() });
    st.step = 'otp'; st.entry = '';
  } catch {
    st.otp = null; st.step = 'number'; st.entry = st.number; st.error = T('codeFail');
  }
  busy = false; st.sending = false;
  renderSheet();
  (st.step === 'otp' ? $('authCode') : $('authNumber'))?.focus();
}
// show "Get code by SMS" only when the server says Firebase is configured (checked on sheet open, 1.5 s max)
let fbConfig = false; // true once /api/firebase-config answers configured:true
function showOtp() {
  const b = $('authOtp'); if (b) b.hidden = !fbConfig;
  const later = $('authOtpLater'); if (later) later.hidden = Boolean(fbConfig);
  const hint = $('authTry'); if (hint) hint.hidden = !fbConfig;
}
export async function checkOtp({ fetchImpl = globalThis.fetch, timeoutMs = 1500 } = {}) {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    const r = await fetchImpl('/api/firebase-config', { signal: ctl.signal, cache: 'no-store' }).finally(() => clearTimeout(t));
    const j = r.ok ? await r.json() : null;
    return j?.configured === true;
  } catch { return false; }
}

// server first (when configured), else this phone; the server's answer is mapped to the same shape
async function signInVia(step, number, pin, pin1) {
  if (step === 'create' && pin !== pin1) return auth.create(number, pin1, pin); // 'noMatch' locally
  const sr = await serverAuth(() => (step === 'create' ? dbSync.signUp(number, pin, { lang: lang() }) : dbSync.signIn(number, pin)));
  if (sr?.ok) return auth.adopt(number, sr, pin);
  if (sr) return sr;
  return step === 'create' ? auth.create(number, pin1, pin) : auth.signIn(number, pin);
}

// say the number: one listen with the browser recogniser, parsed by setup's parsePhone; fills the input
function sayNumber() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  const rec = new SR();
  rec.lang = st.langs?.[lang()]?.code || 'en-IN';
  rec.interimResults = false; rec.maxAlternatives = 3;
  const btn = $('authSay');
  if (btn) { btn.disabled = true; btn.textContent = T('listening'); }
  let got = false;
  const end = () => { if (btn) { btn.disabled = false; btn.textContent = T('sayNumber'); } };
  rec.onresult = (e) => {
    const alts = [...(e.results[0] || [])].map((a) => a.transcript);
    got = true;
    fillSpoken(alts);
  };
  rec.onerror = () => { if (!got) { st.error = T('notHeard'); syncNumberUI(); } };
  rec.onend = () => { if (!got && !st.error) { st.error = T('notHeard'); syncNumberUI(); } end(); };
  try { rec.start(); } catch { st.error = T('notHeard'); syncNumberUI(); end(); }
}
// transcripts -> the number field (exported for the e2e: no microphone in headless Chrome)
export function fillSpoken(alts) {
  const hit = alts.map(parsePhone).find((p) => p.ok);
  if (hit) setNumber(hit.digits, { from: 'voice' }); else { st.error = T('notHeard'); syncNumberUI(); }
  $('authNumber')?.focus();
}
const canSay = () => typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

function keypad() {
  // keys skip the Tab order: keyboard users type into the field; Tab goes field -> Continue
  const key = (k, label, aria) => h('button', { class: `secondary auth-key${k === 'del' ? ' auth-key-del' : ''}`, type: 'button', tabindex: '-1', 'data-key': k, 'aria-label': aria || label, text: label, onclick: () => press(k) });
  return h('div', { class: 'auth-pad', role: 'group', 'aria-label': T('keypad') },
    ...'123456789'.split('').map((d) => key(d, d)),
    h('span', { 'aria-hidden': 'true' }), key('0', '0'), key('del', '⌫', T('delete')));
}

function numberField() {
  const inp = h('input', { id: 'authNumber', class: 'auth-display auth-input', type: 'tel', inputmode: 'numeric', autocomplete: 'tel-national', name: 'tel-national',
    placeholder: '98765 43210', 'aria-describedby': 'authError', 'aria-label': T('mobile'), value: formatPartial(st.entry) });
  inp.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text');
    if (text == null) return;
    e.preventDefault();
    setNumber(text, { from: 'paste' });
  });
  inp.addEventListener('input', () => setNumber(inp.value, { from: inp.value.replace(/\D/g, '').length > st.entry.length + 1 ? 'paste' : 'type' }));
  return h('label', { class: 'auth-row auth-field-row' }, h('span', { class: 'auth-cc auth-display', text: '+91' }), inp);
}
function codeField() {
  const otp = st.step === 'otp';
  const max = PIN_STEPS[st.step];
  const label = { pin: T('enterPin'), create: T('newPin'), confirm: T('pinAgain'), otp: T('enterCode') }[st.step];
  const inp = h('input', { id: 'authCode', class: 'auth-display auth-input auth-code', type: otp ? 'text' : 'password', inputmode: 'numeric', pattern: '[0-9]*',
    autocomplete: otp ? 'one-time-code' : st.step === 'pin' ? 'current-password' : 'new-password', maxlength: String(max), 'aria-label': label, 'aria-describedby': 'authError', placeholder: '•'.repeat(max) });
  inp.addEventListener('paste', (e) => { const t = e.clipboardData?.getData('text'); if (t == null) return; e.preventDefault(); setCode(t); });
  inp.addEventListener('input', () => setCode(inp.value));
  return inp;
}

function renderSheet() {
  const el = $('authSheet');
  if (!el) return;
  el.lang = lang();
  const step = st.step;
  const label = { number: T('mobile'), pin: T('enterPin'), create: T('newPin'), confirm: T('pinAgain'), otp: T('enterCode') }[step];
  const after = step === 'number'
    ? [h('button', { id: 'authNext', class: 'primary auth-next', type: 'submit', disabled: phoneProblem(st.entry) !== null || null, text: T('next') }),
      h('button', { id: 'authOtp', class: 'secondary auth-say', type: 'button', hidden: !fbConfig || null, disabled: phoneProblem(st.entry) !== null || st.sending || null, text: st.sending ? T('sending') : T('getCode'), onclick: getOtp }),
      canSay() ? h('button', { id: 'authSay', class: 'secondary auth-say', type: 'button', text: T('sayNumber'), onclick: sayNumber }) : null]
    : [h('button', { id: 'authGo', class: 'primary auth-next', type: 'submit', text: step === 'create' ? T('next') : step === 'confirm' ? T('create') : T('go') }),
      h('p', { class: 'auth-num' }, h('span', { text: step === 'otp' ? fill(T('codeSent'), { n: `+91 ${formatMobile(st.number)}` }) : `+91 ${formatMobile(st.number)}` }),
        h('button', { id: 'authChange', class: 'link-btn', type: 'button', text: T('changeNum'), onclick: () => { st.step = 'number'; st.entry = st.number; st.error = ''; st.otp = null; renderSheet(); $('authNumber')?.focus(); } }))];
  const form = h('form', { id: 'authForm', class: 'auth-entry', novalidate: true, onsubmit: (e) => { e.preventDefault(); submit(); } },
    h('label', { class: 'tr-label', for: step === 'number' ? 'authNumber' : 'authCode', text: label }),
    step === 'number' ? numberField() : codeField(),
    h('p', { id: 'authError', class: 'auth-error', role: 'alert', 'aria-live': 'assertive', text: st.error || '' }),
    keypad(),
    ...after,
    h('div', { id: 'authRecaptcha' }),
    h('p', { id: 'authOtpLater', class: 'trips-foot', hidden: fbConfig || null, text: T('otpLater') }));
  const entry = h('section', { class: 'trips-card' }, form);

  // no credentials on screen: the demo buttons sign in by themselves; the SMS hint only when Firebase OTP works
  const tryHint = () => h('small', { id: 'authTry', class: 'auth-creds', hidden: !fbConfig || null, text: T('tryIt') });
  const demo = (kind) => async () => { if (busy) return; busy = true; try { await demoLogin(kind); } finally { busy = false; } };

  // landing for new users: "Demo login" is as big as the number path; fleet demo and Skip stay quiet
  el.replaceChildren(
    h('div', { class: 'trips-head' },
      h('div', { class: 'th-text' }, h('p', { class: 'tr-label th-eyebrow', text: 'JAAGTE RAHO' }), h('h2', { id: 'authTitle', text: step === 'create' || step === 'confirm' ? T('createTitle') : T('title') })),
      h('div', { class: 'th-right' })),
    h('div', { class: 'trips-wrap auth-wrap' },
      h('section', { class: 'trips-card auth-demo' },
        h('button', { id: 'authDemoDriver', class: 'primary', type: 'button', text: T('demoDriver'), onclick: demo('driver') }),
        tryHint()),
      entry,
      h('p', { class: 'auth-demo' },
        h('button', { id: 'authDemoFleet', class: 'link-btn', type: 'button', text: T('demoFleet'), onclick: demo('fleet') })),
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
  if ($('myDataNote')) { $('myDataNote').textContent = M('forgetNote'); $('myDataTitle').textContent = M('myData') || 'My data'; }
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
  try { localStorage.removeItem('jr.authSkip'); } catch { /* storage off */ } // the old Skip is gone
  // every way into a trip needs a session: the demo button signs in as the demo driver first,
  // "Start my own trip" opens sign-in (capture phase: runs before app.js's own handlers)
  document.addEventListener('click', (e) => {
    const b = e.target?.closest?.('#demoDriverBtn, #startBtn');
    if (!b || auth.current()) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (b.id === 'demoDriverBtn') { if (!busy) { busy = true; demoLogin('driver').finally(() => { busy = false; }); } } else openSignIn();
  }, true);
  window.addEventListener('jr:needsession', () => openSignIn()); // app.js begin() without a session
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    for (const id of ['authSheet', 'fleetView']) if ($(id) && !$(id).hidden) { e.stopPropagation(); if (id === 'authSheet') closeSheet(); else $(id).hidden = true; return; }
  }, true);
  new MutationObserver(() => {
    refresh();
    if ($('authSheet') && !$('authSheet').hidden) { const v = field()?.value; renderSheet(); if (v && field()) field().value = v; }
    if ($('fleetView') && !$('fleetView').hidden) openFleet({ fromServer: true });
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  load().then(refresh);
  const q = new URLSearchParams(location.search).get('auth'); // direct links for review screenshots
  if (q === '1' || new URLSearchParams(location.search).get('login') === '1') openSignIn();
  if (q === 'fleet') openFleet();
  else if (!$('authSheet') || $('authSheet').hidden) landWhenReady();
}
if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire(); }
