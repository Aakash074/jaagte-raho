// Install prompt: the pure show/hide decision in public/install.js, plus its wiring into the shell.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decide, isInAppBrowser, isIosSafari, SNOOZE_MS } from '../public/install.js';

const PUB = new URL('../public/', import.meta.url).pathname;
const read = (f) => readFileSync(PUB + f, 'utf8');
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const NOW = 1_800_000_000_000;
const base = { ua: ANDROID, mobile: true, promptReady: true, now: NOW };

test('Android with a stashed prompt on a phone: the sheet, install variant', () => {
  assert.deepEqual(decide(base), { show: true, variant: 'android', reason: 'ok' });
});

test('installed (standalone or appinstalled) never shows, even from the menu', () => {
  assert.equal(decide({ ...base, standalone: true }).reason, 'standalone');
  assert.equal(decide({ ...base, standalone: true, manual: true }).show, false);
  assert.equal(decide({ ...base, installed: true }).reason, 'installed');
});

test('iOS Safari gets the Share hint; Chrome / Firefox on iOS get nothing', () => {
  assert.deepEqual(decide({ ua: IPHONE, mobile: true, now: NOW }), { show: true, variant: 'ios', reason: 'ok' });
  assert.equal(decide({ ua: IPHONE.replace('Version/17.5', 'CriOS/131.0'), mobile: true }).show, false);
  assert.equal(decide({ ua: IPHONE.replace('Version/17.5', 'FxiOS/131.0'), mobile: true }).show, false);
  assert.equal(isIosSafari('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 'MacIntel', 5), true, 'iPadOS reports MacIntel + touch');
  assert.equal(isIosSafari('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 'MacIntel', 0), false, 'a real Mac');
});

test('in-app browsers never show', () => {
  for (const ua of [`${IPHONE} [FBAN/FBIOS;FBAV/450.0]`, `${ANDROID} Instagram 300.0`, `${IPHONE} Line/13.0.0`, ANDROID.replace('Pixel 7)', 'Pixel 7; wv)')]) {
    assert.equal(isInAppBrowser(ua), true, ua);
    assert.equal(decide({ ...base, ua }).reason, 'in-app', ua);
    assert.equal(decide({ ...base, ua, manual: true }).show, false, ua);
  }
  assert.equal(isInAppBrowser(ANDROID), false);
  assert.equal(isInAppBrowser(IPHONE), false);
});

test('"Later" snoozes the automatic sheet for 7 days; the menu still opens it', () => {
  assert.equal(decide({ ...base, dismissedAt: NOW - 60_000 }).reason, 'dismissed');
  assert.equal(decide({ ...base, dismissedAt: NOW - SNOOZE_MS + 1000 }).reason, 'dismissed');
  assert.equal(decide({ ...base, dismissedAt: NOW - SNOOZE_MS - 1000 }).show, true);
  assert.equal(decide({ ...base, dismissedAt: NOW - 60_000, manual: true }).show, true);
});

test('never during a trip or the alarm', () => {
  assert.equal(decide({ ...base, driving: true }).reason, 'driving');
  assert.equal(decide({ ...base, driving: true, manual: true }).show, false);
  assert.equal(decide({ ua: IPHONE, mobile: true, driving: true }).show, false);
});

test('desktop: no automatic sheet, nothing without a prompt; the menu / landing link can still install', () => {
  assert.equal(decide({ ...base, mobile: false }).reason, 'desktop');
  assert.equal(decide({ ...base, mobile: false, manual: true }).variant, 'android');
  assert.equal(decide({ ...base, promptReady: false }).reason, 'unavailable');
});

test('wired into the shell: sw SHELL, index.html, the menu, the landing and lines.json in 5 languages', () => {
  const sw = read('sw.js');
  for (const f of ['/install.js', '/install.css']) assert.ok(sw.includes(`'${f}'`), f);
  const html = read('index.html');
  assert.match(html, /<script type="module" src="install.js"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="install.css">/);
  assert.match(html, /id="ssInstall"/);
  assert.match(read('nav.js'), /jrInstall\?\.open/);
  assert.match(read('ui/landing.js'), /landingInstall/);
  const ui = JSON.parse(read('lines.json')).ui;
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) for (const k of ['title', 'benefit', 'install', 'later', 'iosStep1', 'iosStep2', 'ok', 'label', 'menu']) assert.ok(ui[l].install?.[k], `${l}.${k}`);
  assert.equal(ui.hi.install.title, 'Jaagte Raho ऐप इंस्टॉल करें');
  assert.equal(ui.hi.install.later, 'बाद में');
  assert.equal(ui.hi.install.ok, 'ठीक है');
  const js = read('install.js');
  assert.match(js, /role', 'dialog'/);
  assert.match(js, /aria-modal', 'false'/);
  assert.match(js, /jr\.installDismissedAt/);
});
