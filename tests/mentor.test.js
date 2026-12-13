// Mentor card (public/mentor.html + reviews/mentor-playbook.md): it loads, every link lands on a real
// file, no retired or medical words, and every phrase / timing it promises is what the app really does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from '../server.js';
import { alarmDecision, saysInjury } from '../public/lib/intent.js';
import { parseVoiceCommand } from '../public/lib/voicecmd.js';
import { timings } from '../public/lib/schedule.js';
import { CALL_PAUSE } from '../public/lib/callpause.js';
import { earsParam } from '../public/lib/ears.js';

const ROOT = new URL('..', import.meta.url).pathname;
const PUB = join(ROOT, 'public');
const page = readFileSync(join(PUB, 'mentor.html'), 'utf8');
const doc = readFileSync(join(ROOT, 'reviews', 'mentor-playbook.md'), 'utf8');
const index = readFileSync(join(PUB, 'index.html'), 'utf8');
const sw = readFileSync(join(PUB, 'sw.js'), 'utf8');
const D = JSON.parse(readFileSync(join(PUB, 'lines.json'), 'utf8'));
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/’/g, "'").replace(/\s+/g, ' ');

test('mentor.html is served as HTML with its title, and is in the offline shell', async () => {
  const srv = createServer({ env: {} });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/mentor.html`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/html/);
    const body = await res.text();
    assert.match(body, /<title>Jaagte Raho: mentor card<\/title>/);
    assert.match(body, /<meta name="viewport" content="width=device-width/);
    assert.match(body, /data-theme="day"/, 'light theme from the app tokens');
  } finally { srv.close(); }
  assert.ok(sw.includes("'/mentor.html',"), 'precached in sw.js SHELL');
});

test('the Details / check-in panel links to the mentor card', () => {
  const panel = index.slice(index.indexOf('id="checkPanel"'), index.indexOf('</aside>', index.indexOf('id="checkPanel"')));
  assert.match(panel, /<a id="mentorLink" class="mentor-link" href="mentor.html"/);
});

test('every link on the card lands on a real file (and a real anchor)', () => {
  const hrefs = [...page.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&')).filter((h) => !/^https:\/\/fonts\./.test(h));
  assert.ok(hrefs.length >= 5);
  for (const h of hrefs) {
    assert.ok(!/^https?:/.test(h), `${h}: relative links only`);
    const [pathq, hash] = h.split('#');
    const [path, query] = pathq.split('?');
    const file = path === './' || path === '' ? 'index.html' : path.replace(/^\.\//, '');
    assert.ok(existsSync(join(PUB, file)), `${h} -> ${file} missing`);
    if (hash) assert.match(readFileSync(join(PUB, file), 'utf8'), new RegExp(`id="${hash}"`), `${h}: no #${hash}`);
    if (query?.includes('ears=1')) assert.equal(earsParam(`?${query}`), true);
    if (query?.includes('demo=1')) assert.match(readFileSync(join(PUB, 'app.js'), 'utf8'), /get\('demo'\) === '1'|demo=1/);
  }
  for (const id of ['mcDemo', 'mcEars', 'mcEval']) assert.match(page, new RegExp(`id="${id}"`));
});

test('no retired or medical words on the card or in the playbook', () => {
  // retired names are base64 here so this file does not trip tests/wording.test.js
  const retired = ['Y28tZHJpdmVy', 'c2FhdGhp', 'aHVtc2FmYXI='].map((b) => Buffer.from(b, 'base64').toString());
  const words = ['safe', 'drowsiness', 'fatigue', 'alcohol', 'dizziness', ...retired];
  for (const [name, t] of [['mentor.html', page], ['mentor-playbook.md', doc]]) {
    const low = t.toLowerCase();
    for (const w of words) assert.ok(!new RegExp(`\\b${w}`).test(low), `${name}: "${w}"`);
  }
});

test('the honest line is on both', () => {
  const line = 'Prototype; not yet tested with drivers; SMS is off on this public link.';
  assert.ok(page.includes(line));
  assert.ok(doc.includes(line));
});

test('every phrase the card asks a mentor to say does what the card says', () => {
  const cmds = D.commands;
  for (const s of ['band karo', 'बंद करो']) assert.equal(alarmDecision(s, cmds), 'cancel', s);
  for (const s of ['ha ha ha', 'हा हा हा']) assert.equal(alarmDecision(s, cmds), null, `${s} keeps the alarm`);
  for (const s of ['chot lagi hai', 'चोट लगी है']) assert.equal(saysInjury(s), true, s);
  for (const s of ['Tara awaaz badlo', 'तारा आवाज़ बदलो']) assert.equal(parseVoiceCommand(s)?.cmd, 'voice', s);
  for (const s of ['bhasha badlo', 'भाषा बदलो']) assert.equal(parseVoiceCommand(s)?.cmd, 'lang', s);
  for (const s of ['band karo', 'बंद करो', 'हा हा हा', 'chot lagi hai', 'चोट लगी है', 'Tara awaaz badlo', 'तारा आवाज़ बदलो', 'bhasha badlo', 'भाषा बदलो']) {
    assert.ok(page.includes(s), `mentor.html: ${s}`);
    assert.ok(doc.includes(s), `playbook: ${s}`);
  }
});

test('every timing on the card is the app timing', () => {
  const demo = timings(true), real = timings(false);
  assert.equal(demo.repeatAt, 8000); assert.equal(demo.alarmAt, 16000); assert.equal(demo.escalateAt, 30000); assert.equal(real.escalateAt, 46000);
  assert.equal(CALL_PAUSE.probeMs, 3000); assert.equal(CALL_PAUSE.capMs, 15 * 60 * 1000);
  const t = text(page);
  for (const s of ['8 s:', '16 s:', '30 s:', '46 s', 'every 3 s', '15 minutes']) assert.ok(t.includes(s), s);
});

test('every on-screen label and line the card quotes is in lines.json', () => {
  const t = text(page);
  const quoted = [D.auth.hi.demoDriver, D.auth.en.demoDriver, D.ui.hi.demoCta, D.ui.hi.trySilence, D.ui.en.trySilence, D.ui.hi.helpBtn, D.ui.en.helpBtn,
    D.lines.en.alarmCancelled, D.lines.hi.voiceChanged, D.lines.en.voiceChanged, D.ui.hi.helpQueued, D.ui.en.banners.hidden[0], D.ui.en.ears.title, D.demoContactName?.en ?? 'Sunita'];
  for (const q of quoted) assert.ok(t.includes(q), `mentor.html quotes "${q}"`);
  assert.ok(t.includes(`${D.ui.en.banners.callPause[0]} · ${D.ui.en.banners.callPause[1]}`));
  assert.ok(t.includes(D.lines.hi.alarmCancelled.split('।')[0]));
});
