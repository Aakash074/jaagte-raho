// Sign-in on this phone only: number validation, PIN hashing (never plaintext), lockout, demo logins,
// skip, sign-out and storage that throws. Logic in public/lib/auth.js; the sheet in public/auth.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createAuth, normalizeMobile, cleanPhoneInput, formatPartial, phoneProblem, validPin, hashPin, DEMO, ACCOUNTS_KEY, SESSION_KEY, ITERATIONS, MAX_TRIES, LOCK_MS } from '../public/lib/auth.js';

const PUB = new URL('../public/', import.meta.url).pathname;
const read = (f) => readFileSync(PUB + f, 'utf8');

class MemStore {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
  dump() { return [...this.m.values()].join('\n'); }
}
const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
const clock = (t = 1_000_000) => { const c = () => t; c.add = (ms) => { t += ms; }; return c; };

test('mobile numbers: +91 and 10 digits, spaces allowed', () => {
  for (const ok of ['9876543210', '98765 43210', '+91 98765 43210', '+919876543210', '919876543210', '098765-43210', ' 7000012345 ']) assert.ok(normalizeMobile(ok), ok);
  assert.equal(normalizeMobile('+91 98765 43210'), '9876543210');
  for (const bad of ['', null, '12345', '987654321', '98765432101', '5876543210', 'abcdefghij', '+1 9876543210', '98765 4321x']) assert.equal(normalizeMobile(bad), null, String(bad));
  assert.ok(validPin('0420'));
  for (const bad of ['123', '12345', 'abcd', '', null, '12 4']) assert.ok(!validPin(bad), String(bad));
});

test('create a PIN: stored as a PBKDF2 hash with a random salt, never the PIN', async () => {
  const s = new MemStore();
  const a = createAuth({ storage: s });
  assert.equal(a.lookup('70000 12345'), 'new');
  assert.equal((await a.create('70000 12345', '4821', '4822')).error, 'noMatch');
  assert.equal((await a.create('70000 12345', '48a1', '48a1')).error, 'badPin');
  const r = await a.create('70000 12345', '4821', '4821');
  assert.ok(r.ok);
  assert.equal(r.session.number, '7000012345');
  assert.equal(a.lookup('7000012345'), 'known');
  const rec = JSON.parse(s.getItem(ACCOUNTS_KEY))['7000012345'];
  assert.equal(rec.iter, ITERATIONS);
  assert.equal(ITERATIONS, 100_000);
  assert.match(rec.salt, /^[0-9a-f]{32}$/);
  assert.match(rec.hash, /^[0-9a-f]{64}$/);
  assert.equal(rec.hash, await hashPin('4821', rec.salt));
  assert.ok(!s.dump().includes('4821'), 'no plaintext PIN in storage');
  // a second account with the same PIN gets a different salt and hash
  await a.create('7000054321', '4821', '4821');
  const rec2 = JSON.parse(s.getItem(ACCOUNTS_KEY))['7000054321'];
  assert.notEqual(rec2.salt, rec.salt);
  assert.notEqual(rec2.hash, rec.hash);
  assert.equal((await a.create('7000012345', '1111', '1111')).error, 'exists');
});

test('verify: right PIN signs in, wrong PIN says how many tries are left', async () => {
  const s = new MemStore();
  const a = createAuth({ storage: s });
  await a.create('7000012345', '4821', '4821');
  a.signOut();
  assert.equal(a.current(), null);
  const bad = await a.signIn('7000012345', '1111');
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'wrongPin');
  assert.equal(bad.left, MAX_TRIES - 1);
  assert.equal(a.current(), null);
  const ok = await a.signIn('+91 70000 12345', '4821');
  assert.ok(ok.ok);
  assert.equal(a.current().number, '7000012345');
  assert.equal(JSON.parse(s.getItem(ACCOUNTS_KEY))['7000012345'].fails, 0, 'a good PIN resets the count');
  assert.equal((await a.signIn('7000099999', '1234')).error, 'unknown');
  assert.equal((await a.signIn('12345', '1234')).error, 'badNumber');
});

test('5 wrong PINs lock the number for 60 s, even the right PIN', async () => {
  const now = clock();
  const a = createAuth({ storage: new MemStore(), now });
  await a.create('7000012345', '4821', '4821');
  a.signOut();
  for (let i = 1; i < MAX_TRIES; i++) assert.equal((await a.signIn('7000012345', '0000')).error, 'wrongPin');
  const locked = await a.signIn('7000012345', '0000');
  assert.equal(locked.error, 'locked');
  assert.equal(locked.waitMs, LOCK_MS);
  assert.equal(LOCK_MS, 60_000);
  now.add(30_000);
  assert.equal((await a.signIn('7000012345', '4821')).error, 'locked');
  assert.equal(a.lockedFor('7000012345'), 30_000);
  now.add(30_001);
  assert.equal(a.lockedFor('7000012345'), 0);
  assert.ok((await a.signIn('7000012345', '4821')).ok);
});

test('demo driver and fleet owner: one tap, fictional numbers, PIN 1234', async () => {
  assert.equal(DEMO.driver.number, '9876543210');
  assert.equal(DEMO.fleet.number, '9876500000');
  const s = new MemStore();
  const a = createAuth({ storage: s });
  assert.equal(a.lookup('98765 43210'), 'known');
  const d = await a.demo('driver');
  assert.ok(d.ok);
  assert.deepEqual([d.session.role, d.session.demo, d.session.number], ['driver', true, '9876543210']);
  a.signOut();
  const f = await a.demo('fleet');
  assert.deepEqual([f.session.role, f.session.demo], ['fleet', true]);
  // typing the creds works too, and a wrong PIN is still wrong
  a.signOut();
  assert.equal((await a.signIn('98765 00000', '9999')).error, 'wrongPin');
  assert.ok((await a.signIn('98765 00000', '1234')).ok);
  const raw = s.dump();
  assert.ok(!/"pin"|1234/.test(raw.replace(/"[0-9a-f]{32,64}"/g, '')), 'demo PIN is hashed too');
});

test('a spoken-setup profile is linked to the account it signs in with (setup untouched)', async () => {
  const s = new MemStore();
  s.setItem('jr.profile', JSON.stringify({ name: 'Gurpreet', contact: '9000000001', routeEn: 'Delhi → Jaipur (NH48)' }));
  const before = s.getItem('jr.profile');
  const a = createAuth({ storage: s });
  const r = await a.create('7000012345', '4821', '4821');
  assert.equal(r.session.name, 'Gurpreet');
  assert.equal(JSON.parse(s.getItem(ACCOUNTS_KEY))['7000012345'].profileName, 'Gurpreet');
  assert.equal(s.getItem('jr.profile'), before, 'setup profile not changed');
  // the demo preset is never linked
  const s2 = new MemStore();
  s2.setItem('jr.profile', JSON.stringify({ name: 'Ramesh', demoPreset: true }));
  assert.equal((await createAuth({ storage: s2 }).create('7000012345', '4821', '4821')).session.name, null);
});

test('sign-out ends the session but keeps the account', async () => {
  const s = new MemStore();
  const a = createAuth({ storage: s });
  await a.create('7000012345', '4821', '4821');
  assert.ok(s.getItem(SESSION_KEY));
  a.signOut();
  assert.equal(s.getItem(SESSION_KEY), null);
  assert.equal(a.current(), null);
  assert.equal(a.lookup('7000012345'), 'known');
  // a new page load sees the saved session
  await a.signIn('7000012345', '4821');
  assert.equal(createAuth({ storage: s }).current().number, '7000012345');
});

test('storage that throws: no crash, sign-in works for this visit', async () => {
  const a = createAuth({ storage: throwing });
  assert.equal(a.storageWorks(), false);
  assert.equal(a.current(), null);
  assert.ok((await a.create('7000012345', '4821', '4821')).ok);
  assert.equal(a.current().number, '7000012345');
  a.signOut();
  assert.equal((await a.signIn('7000012345', '0000')).error, 'wrongPin');
  assert.ok((await a.signIn('7000012345', '4821')).ok);
  assert.ok((await a.demo('fleet')).ok);
  assert.ok(createAuth({ storage: null }).lookup('7000012345'));
  // corrupt JSON in storage is ignored
  const s = new MemStore(); s.setItem(ACCOUNTS_KEY, '{nope'); s.setItem(SESSION_KEY, '"x"');
  const b = createAuth({ storage: s });
  assert.equal(b.current(), null);
  assert.equal(b.lookup('7000012345'), 'new');
});

test('no plaintext PIN anywhere in storage after a full run', async () => {
  const s = new MemStore();
  const a = createAuth({ storage: s });
  const pins = ['5937', '6048'];
  await a.create('7000012345', pins[0], pins[0]); a.signOut();
  await a.signIn('7000012345', pins[1]); await a.signIn('7000012345', pins[0]); a.signOut();
  await a.create('8000012345', pins[1], pins[1]);
  const raw = s.dump();
  for (const p of pins) assert.ok(!raw.includes(`"${p}"`) && !raw.replace(/"[0-9a-f]{32,64}"/g, '').includes(p), p);
  assert.ok(!/"pin"/i.test(raw));
});

test('never a wall: Skip exists, demo and own trip work without sign-in', () => {
  const html = read('index.html');
  const app = read('app.js');
  const ui = read('auth.js');
  assert.ok(html.includes('id="authBtn"'), 'header sign-in');
  assert.ok(!html.includes('id="signInBtn"'), 'no sign-in on the driver main path');
  assert.ok(read('trips.js').includes("id: 'fleetSignInBtn'") && ui.includes("'jr:signin'"), 'fleet card opens sign-in');
  assert.ok(ui.includes("get('login') === '1'"), '?login=1 opens the sheet');
  assert.ok(html.includes('<script type="module" src="auth.js"></script>'));
  assert.ok(!app.includes('auth'), 'app.js does not gate on sign-in');
  // the start screen still has the demo and own-trip buttons before any sign-in control
  const start = html.slice(html.indexOf('id="screenStart"'), html.indexOf('id="screenError"'));
  assert.ok(start.includes('id="demoDriverBtn"') && start.includes('id="startBtn"'));
  assert.ok(!ui.includes("id: 'authSkip'") && !/function skip\(/.test(ui), 'no Skip: no anonymous path');
  assert.ok(/if \(!auth\.current\(\)\) return;/.test(ui), 'the sheet cannot close without a session');
  const opens = ui.split('\n').filter((l) => l.includes('openSignIn(') && !l.includes('export async function'));
  assert.ok(opens.length >= 2 && opens.every((l) => /onclick|onTry|jr:signin|jr:needsession|demoDriverBtn|open: \(\)|q === '1'|shouldLand\(/.test(l)), 'sheet opens on a tap, the login link, or the cold-visit landing');
  assert.ok(!/fetch\((?!'lines\.json')/.test(ui) && !/fetch\(/.test(read('lib/auth.js')), 'nothing is sent anywhere');
});

test('sw shell lists the new files; README says what is stored', () => {
  const sw = read('sw.js');
  assert.ok(sw.includes("'/auth.js'") && sw.includes("'/lib/auth.js'"));
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /What is stored[\s\S]*hashed PIN[\s\S]*this phone/i);
});

test('sign-in copy in en/hi/pa/ta: same keys, short labels, no banned words', () => {
  const lines = JSON.parse(read('lines.json'));
  const A = lines.auth;
  const keys = Object.keys(A.en).sort();
  for (const l of ['hi', 'pa', 'ta']) assert.deepEqual(Object.keys(A[l]).sort(), keys, l);
  for (const l of ['en', 'hi', 'pa', 'ta']) {
    for (const k of ['otpLater', 'onPhone']) assert.ok(A[l][k], `${l}.${k}`);
    for (const k of ['signIn', 'signOut', 'skip', 'next', 'create', 'mobile', 'changeNum']) assert.ok(A[l][k].split(/\s+/).length <= 3, `${l}.${k}`);
  }
  assert.equal(A.en.otpLater, 'SMS code sign-in comes later');
  assert.equal(A.en.onPhone, 'Your profile stays on this phone.');
  const all = JSON.stringify(A).toLowerCase();
  const banned = ['c2FmZQ==', 'ZHJvd3M=', 'ZmF0aWd1ZQ==', 'YWxjb2hvbA==', 'ZGl6eg==', 'c2FhdGhp', 'aHVtc2FmYXI=', 'Y28tZHJpdmVy'].map((x) => Buffer.from(x, 'base64').toString());
  for (const w of banned) assert.ok(!all.includes(w), w);
});

test('fleet view: 3 sample drivers from the My trips sample week, labelled sample', async () => {
  const { fleetRows } = await import('../public/auth.js'); // wires itself only when a document exists
  const rows = fleetRows(new Date(2026, 11, 13).getTime());
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.n).sort(), [1, 2, 3]);
  assert.equal(rows.reduce((n, r) => n + r.nights, 0), 7);
  assert.ok(rows.every((r) => r.sample));
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].alarms >= rows[i].alarms, 'most alarms first');
  const ui = read('auth.js');
  assert.ok(ui.includes("tag(flag)") && ui.includes("from './lib/tripstats.js'"));
});

test('real phone input (paste, autofill, keyboard) with the big keypad writing into it; number can be said', async () => {
  const ui = read('auth.js');
  const css = read('trips.css');
  assert.match(ui, /id: 'authNumber', class: '[^']*', type: 'tel', inputmode: 'numeric', autocomplete: 'tel-national'/);
  assert.ok(ui.includes("addEventListener('paste'") && ui.includes("setNumber(text, { from: 'paste' })"));
  assert.ok(ui.includes("autocomplete: otp ? 'one-time-code'"), 'SMS code field autofills');
  assert.ok(ui.includes("h('form', { id: 'authForm'") && ui.includes("type: 'submit'"), 'Enter submits');
  assert.ok(ui.includes("tabindex: '-1'"), 'keypad keys stay out of the Tab order');
  assert.ok(!ui.includes("if (/^\\d$/.test(e.key)) { e.preventDefault(); press"), 'no global digit capture fighting the input');
  assert.ok(ui.includes("class: 'auth-pad'") && ui.includes("'123456789'"));
  const key = /\.trips \.auth-key \{([^}]*)\}/.exec(css)[1];
  assert.ok(Number(/min-height: (\d+)px/.exec(key)[1]) >= 64, 'keys >= 64 px');
  // sizes are type tokens now: --fs-hero is 26-32 px, so digits at hero x1.1 stay >= 28 px
  assert.match(key, /font-size: calc\(var\(--fs-hero\) \* 1\.1\)/, 'key digits >= 28 px (hero x1.1)');
  assert.match(css, /\.auth-display \{[^}]*font-size: (var\(--fs-hero\)|calc\(var\(--fs-hero\)[^)]*\))/, 'field text on the hero token');
  assert.ok(ui.includes("import { fill, parsePhone } from './lib/intent.js'"), 'reuses setup parsing');
  const { parsePhone } = await import('../public/lib/intent.js');
  const p = parsePhone('nine eight seven six five double four three two one');
  assert.ok(p.ok);
  assert.equal(normalizeMobile(p.digits), '9876544321');
  assert.ok(ui.includes("id: 'authDemoDriver'") && ui.includes("id: 'authDemoFleet'"));
});

test('phone field cleaning: paste, autofill and typing', () => {
  const cases = { '+91 98765-43210': '9876543210', '(+91) 98765 43210': '9876543210', '919876543210': '9876543210', '09876543210': '9876543210',
    '98765 43210': '9876543210', '9876543210': '9876543210', '98765': '98765', '9': '9', '91': '91', '9123456789': '9123456789', '+1 (555) 019-98765-43210': '9876543210', '': '' };
  for (const [i, o] of Object.entries(cases)) assert.equal(cleanPhoneInput(i), o, i);
  assert.equal(formatPartial('9876543210'), '98765 43210');
  assert.equal(formatPartial('987'), '987');
  assert.equal(phoneProblem('9876543210'), null);
  assert.equal(phoneProblem('5876543210'), 'start');
  assert.equal(phoneProblem('98765'), 'short');
});

test('hooks: onSignedIn({ phone, pin, role }) after a verified PIN (demo too), onSignedOut on sign-out', async () => {
  const a = createAuth({ storage: new MemStore() });
  const ins = []; let outs = 0;
  const off = a.onSignedIn((x) => ins.push(x));
  a.onSignedOut(() => { outs++; });
  a.onSignedIn(() => { throw new Error('a broken hook'); }); // never breaks sign-in
  assert.ok((await a.create('7000012345', '4821', '4821')).ok);
  assert.deepEqual(ins.at(-1), { phone: '7000012345', pin: '4821', role: 'driver' });
  a.signOut(); assert.equal(outs, 1);
  a.signOut(); assert.equal(outs, 1, 'no session, no event');
  await a.signIn('7000012345', '0000');
  assert.equal(ins.length, 1, 'a wrong PIN fires nothing');
  await a.demo('fleet');
  assert.deepEqual(ins.at(-1), { phone: '9876500000', pin: '1234', role: 'fleet' });
  await a.demo('driver');
  assert.equal(ins.at(-1).role, 'driver');
  off(); a.signOut(); await a.demo('driver');
  assert.equal(ins.length, 3, 'unsubscribe works');
  const ui = read('auth.js');
  assert.ok(ui.includes('export const onSignedIn') && ui.includes('export const onSignedOut') && ui.includes('window.jrAuth'));
  assert.ok(!/fetch\(['"`]\/api/.test(ui), 'login itself calls no API');
});

test('landing: login screen on a cold visit; a session goes straight to start; ?demo=1 signs in as demo', async () => {
  const { shouldLand, shouldAutoDemo } = await import('../public/auth.js');
  const P = (q = '') => new URLSearchParams(q);
  assert.equal(shouldLand({ session: null, skipped: false, params: P(), startShown: true }), true, 'cold visit');
  assert.equal(shouldLand({ session: null, params: P('?demo=1'), startShown: true }), false, '?demo=1 signs in instead');
  assert.equal(shouldAutoDemo({ session: null, params: P('?demo=1') }), true);
  assert.equal(shouldAutoDemo({ session: { number: '9876543210' }, params: P('?demo=1') }), false);
  assert.equal(shouldAutoDemo({ session: null, params: P() }), false);
  assert.equal(shouldLand({ session: { number: '9876543210' }, skipped: false, params: P(), startShown: true }), false, 'returning user');
  assert.equal(shouldLand({ session: null, skipped: true, params: P(), startShown: true }), true, 'an old Skip no longer bypasses sign-in');
  assert.equal(shouldLand({ session: null, params: P('?auth=0'), startShown: true }), true, 'no URL bypass');
  assert.equal(shouldLand({ session: null, skipped: false, params: P(), startShown: false }), false, 'never over a live trip');
  assert.equal(shouldLand({ session: null, skipped: false, params: P('?trips=1'), startShown: true }), true, 'trips need a session too');
  const ui = read('auth.js');
  // demo in <= 2 taps: "Demo login" (primary, first on the landing) then the start screen's demo button
  assert.ok(ui.indexOf("id: 'authDemoDriver', class: 'primary'") > 0);
  assert.ok(ui.indexOf("id: 'authDemoDriver'") < ui.indexOf('      entry,'), 'Demo login comes before the keypad');
  assert.ok(ui.includes("id: 'authDemoFleet', class: 'link-btn'"));
  const A = JSON.parse(read('lines.json')).auth.en;
  assert.equal(A.demoDriver, 'Log in with demo account');
  assert.equal(A.demoFleet, 'Fleet owner demo');
});

test('Mem0 wiring: memory.signIn / signOut / forget run in the background, never awaited', () => {
  const ui = read('auth.js');
  assert.ok(ui.includes("import { memory } from './memory-client.js'"));
  assert.match(ui, /onSignedIn\(\(\{ phone, pin \}\) => \{ try \{ memory\.signIn\(phone, pin\)\.catch/);
  assert.match(ui, /onSignedOut\(\(\) => \{ try \{ memory\.signOut\(\)/);
  assert.ok(!/await memory\./.test(ui), 'no awaited memory call');
  assert.ok(ui.includes("M('forget')") && ui.includes('memory.forget()') && ui.includes("memNote = 'forgotten'"));
  assert.ok(ui.includes('CONSENT_KEY') && ui.includes("memNote = 'consent'"), 'consent once on the first sign-in');
  assert.ok(read('sw.js').includes("'/memory-client.js'"));
});

test('SMS code (Firebase): lazy, pinned, mocked here; a verified code fires the same hooks', async () => {
  const ui = read('auth.js');
  assert.ok(!/^import .*firebase/m.test(ui), 'never a static import');
  assert.ok(ui.includes("await import('./firebase-otp.js')"), 'loaded only on "Get code"');
  const fo = read('firebase-otp.js');
  assert.match(fo, /FIREBASE_VERSION = '\d+\.\d+\.\d+'/);
  assert.ok(fo.includes('https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}') && fo.includes('firebase-auth.js') && fo.includes("size: 'invisible'"));
  assert.ok(read('sw.js').includes("'/firebase-otp.js'"));
  assert.ok(!existsSync(PUB + 'firebase-config.js'), 'no web config file in public/');

  const { sendCode, resetForTests } = await import('../public/firebase-otp.js');
  resetForTests();
  const calls = [];
  const sdk = {
    getApps: () => [], initializeApp: (c) => ({ c }), getAuth: () => ({}),
    RecaptchaVerifier: class { constructor(a, c, o) { calls.push(['captcha', o.size]); } clear() {} },
    signInWithPhoneNumber: async (a, phone) => { calls.push(['send', phone]); return { confirm: async (code) => { if (code !== '123456') throw new Error('bad'); return { user: { phoneNumber: phone, getIdToken: async () => 'tok' } }; } }; },
  };
  const c = await sendCode('9876543210', { config: { projectId: 'x' }, container: {}, loadSdk: async () => sdk });
  assert.deepEqual(calls, [['captcha', 'invisible'], ['send', '+919876543210']]);
  assert.deepEqual(await c.confirm('000000'), { ok: false, error: 'codeWrong' });
  assert.deepEqual(await c.confirm('123456'), { ok: true, idToken: 'tok' });
  // config comes from the server at tap time; not configured -> no SDK, a clean failure
  const notCfg = async () => ({ ok: true, json: async () => ({ configured: false }) });
  await assert.rejects(sendCode('9876543210', { fetchImpl: notCfg, loadSdk: async () => { throw new Error('SDK must not load'); } }));
  resetForTests(); calls.length = 0;
  const cfgFetch = async (u) => { assert.equal(u, '/api/firebase-config'); return { ok: true, json: async () => ({ configured: true, config: { projectId: 'p', apiKey: 'k', authDomain: 'd', appId: 'a' } }) }; };
  await sendCode('9876543210', { fetchImpl: cfgFetch, container: {}, loadSdk: async () => sdk });
  assert.deepEqual(calls, [['captcha', 'invisible'], ['send', '+919876543210']]);
  calls.length = 0;

  const a = createAuth({ storage: new MemStore() });
  const ins = [];
  a.onSignedIn((x) => ins.push(x));
  const r = a.signInVerified('98765 43210', { via: 'otp', idToken: 'tok' });
  assert.ok(r.ok);
  assert.deepEqual(ins[0], { phone: '9876543210', pin: null, role: 'driver', via: 'otp', idToken: 'tok' });
  assert.equal(a.current().via, 'otp');
  assert.equal(a.signInVerified('123').ok, false);
});

test('driver-path copy: no login/OTP jargon in any language', () => {
  const A = JSON.parse(read('lines.json')).auth;
  for (const [l, v] of Object.entries(A)) for (const [k, x] of Object.entries(v)) {
    if (/^demo(Driver|SigningIn)$/.test(k)) { assert.ok(!/OTP/.test(String(x)), `${l}.${k}`); continue; } // the user asked for an explicit "demo account login"
    assert.ok(!/OTP|लॉगिन|ਲੌਗਇਨ/.test(String(x)), `${l}.${k}`);
  }
  for (const l of Object.keys(A)) for (const k of ['badStart', 'getCode', 'enterCode', 'codeSent', 'codeFail', 'codeWrong']) assert.ok(A[l][k], `${l}.${k}`);
});

test('GET /api/firebase-config: from env FIREBASE_WEB_CONFIG, else configured:false; sheet checks it with a timeout', async () => {
  const { firebaseConfigBody } = await import('../lib/firebase.js');
  assert.deepEqual(firebaseConfigBody({}), { configured: false });
  assert.deepEqual(firebaseConfigBody({ FIREBASE_WEB_CONFIG: '{bad' }), { configured: false });
  assert.deepEqual(firebaseConfigBody({ FIREBASE_WEB_CONFIG: JSON.stringify({ apiKey: 'k' }) }), { configured: false });
  const full = { apiKey: 'k', authDomain: 'x.firebaseapp.com', projectId: 'x', appId: '1:2:web:3', storageBucket: 's', messagingSenderId: '4', extra: 'dropped' };
  const b = firebaseConfigBody({ FIREBASE_WEB_CONFIG: JSON.stringify(full) });
  assert.equal(b.configured, true);
  assert.equal(b.config.extra, undefined);
  assert.equal(b.config.projectId, 'x');
  // server.js route and the Vercel function
  const { createServer } = await import('../server.js');
  const srv = createServer({ env: { FIREBASE_WEB_CONFIG: JSON.stringify(full) } }).listen(0);
  await new Promise((r) => srv.once('listening', r));
  try {
    const j = await (await fetch(`http://127.0.0.1:${srv.address().port}/api/firebase-config`)).json();
    assert.equal(j.configured, true);
  } finally { srv.close(); }
  const { default: fn } = await import('../api/firebase-config.js');
  let out; const res = { statusCode: 0, setHeader() {}, end(x) { out = x; }, status(c) { this.statusCode = c; return this; }, json(x) { out = JSON.stringify(x); } };
  fn({ method: 'GET', headers: {} }, res);
  assert.equal(JSON.parse(out).configured, false, 'no env on this machine');
  assert.ok(JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')).functions['api/firebase-config.js']);
  // the sheet: lazy check, 1.5 s, any failure hides the button
  const { checkOtp } = await import('../public/auth.js');
  assert.equal(await checkOtp({ fetchImpl: async () => ({ ok: true, json: async () => ({ configured: true }) }) }), true);
  assert.equal(await checkOtp({ fetchImpl: async () => ({ ok: true, json: async () => ({ configured: false }) }) }), false);
  assert.equal(await checkOtp({ fetchImpl: async () => { throw new Error('offline'); } }), false);
  assert.equal(await checkOtp({ fetchImpl: (u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(new Error('abort')))), timeoutMs: 50 }), false);
  assert.ok(read('auth.js').includes("checkOtp().then((on) => { fbConfig = on; showOtp(); })"), 'never blocks the sheet');
});

test('switching accounts on one phone: the previous account (e.g. the demo) leaves no name behind', () => {
  const src = read('auth.js');
  assert.match(src, /function switchAccount\(phone\)/);
  assert.match(src, /memory\.clearLocal\?\.\(\)/);
  assert.match(src, /localStorage\.removeItem\('jr\.profile'\)/);
  // the isolation hook is registered before the memory sign-in hook, so the new account's pull starts clean
  assert.ok(src.indexOf('switchAccount(String(phone') < src.indexOf('memory.signIn(phone, pin)'));
  assert.match(read('memory-client.js'), /clearLocal\(\) \{ db\.del\(FACTS_KEY\)/);
});
