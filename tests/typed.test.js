// Tap / type fallback: no dead end without speech recognition or a mic, and no bypass of the guardrails.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTypedInput, chipsFor, NO_VOICE_ERRORS, ERRORS_BEFORE_TYPED } from '../public/typed.js';
import { alarmDecision, saysNotOk, parseYesNo, parseConfirm, matchIntent } from '../public/lib/intent.js';
import { scoreReply, computeBaseline, isUnclear } from '../public/lib/scoring.js';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const LANGS = ['en', 'hi', 'pa', 'ta', 'kn'];

function fakeClock() {
  let t = 0; const timers = new Map(); let id = 0;
  return {
    now: () => t,
    setTimer: (fn, ms) => { timers.set(++id, { fn, at: t + ms }); return id; },
    clearTimer: (i) => timers.delete(i),
    advance(ms) { t += ms; for (const [i, x] of [...timers]) if (x.at <= t) { timers.delete(i); x.fn(); } },
  };
}

test('typed input has the V.listen() contract: speech on submit, silence on timeout, cancelled on cancel', async () => {
  const c = fakeClock();
  const ti = createTypedInput(c);
  let p = ti.listen({ maxWaitMs: 8000 });
  c.advance(1200); ti.keystroke(); c.advance(800);
  assert.equal(ti.submit('   '), false); // empty text never counts as an answer
  assert.equal(ti.submit('  road is   clear ', 'typed'), true);
  let r = await p;
  assert.deepEqual([r.status, r.transcript, r.source, r.speechAt, r.lastAt, r.confidence], ['speech', 'road is clear', 'typed', 1200, 2000, null]);
  assert.equal(isUnclear(r), false); // a typed answer is a clear answer
  p = ti.listen({ maxWaitMs: 8000 });
  c.advance(8000);
  r = await p;
  assert.equal(r.status, 'silence'); // silence still walks the 8 / 16 s ladder to the alarm and the SMS
  assert.equal(isUnclear(r), true);
  p = ti.listen({ maxWaitMs: 8000 });
  ti.cancel();
  assert.equal((await p).status, 'cancelled');
  assert.equal(ti.submit('late tap'), false); // nothing waiting: ignored
});

for (const lang of LANGS) {
  test(`${lang}: every chip goes through the same intent guardrails as speech`, () => {
    const u = D.ui[lang];
    const kinds = (ctx) => chipsFor(ctx, u).map((c) => c.kind);
    assert.deepEqual(kinds('alarm'), ['ok', 'not-ok']);
    assert.deepEqual(kinds('yn'), ['yes', 'no']);
    for (const c of chipsFor('alarm', u)) {
      // "I'm awake" cancels the alarm; a typed "not OK" keeps it, exactly like the spoken line
      assert.equal(alarmDecision(c.text, D.commands), c.kind === 'ok' ? 'cancel' : 'not-ok', c.text);
    }
    const notOk = chipsFor('answer', u).find((c) => c.kind === 'not-ok');
    assert.ok(saysNotOk(notOk.text), notOk.text); // in a check-in: amber at least, then the break offer
    for (const c of chipsFor('answer', u).filter((x) => x.kind === 'answer')) {
      assert.equal(saysNotOk(c.text), false, c.text);
      assert.equal(matchIntent(c.text, D.commands, ['help', 'break'], { inAnswer: true }).intent, null, c.text);
    }
    const [yes, no] = chipsFor('yn', u);
    assert.equal(parseYesNo(yes.text, D.yes, D.no), 'yes'); assert.equal(parseYesNo(no.text, D.yes, D.no), 'no');
    for (const mode of ['sms', 'break', 'consent']) { assert.equal(parseConfirm(yes.text, { mode }), 'yes'); assert.equal(parseConfirm(no.text, { mode }), 'no'); }
    assert.equal(matchIntent(chipsFor('idle', u)[0].text, D.commands, ['break', 'help', 'ok']).intent, 'break');
    assert.equal(matchIntent(chipsFor('start', u)[0].text, D.commands, ['start']).intent, 'start');
    for (const k of ['bannerTitle', 'banner', 'netBanner', 'say', 'placeholder', 'send', 'notOk', 'yes', 'no', 'brk', 'notTimed']) assert.ok(u.typed[k], `${lang}.typed.${k}`);
    assert.equal(u.typed.answers.length, 3);
  });
}

test('typed answers count as answered but are never timed', () => {
  const base = computeBaseline([{ latencyMs: 1200, words: 4, wps: 2.5, pauseRatio: 0.1 }, { latencyMs: 1400, words: 5, wps: 2.4, pauseRatio: 0.1 }]);
  // a slow typist: 9 s to the first key, 0 words/s by speech measures
  const typed = { typed: true, latencyMs: null, words: 3, wps: 0, pauseRatio: null, longestPauseMs: 0, loudness: null, confidence: null, short: false, onTopic: true, reasked: false };
  const r = scoreReply(typed, base);
  assert.equal(r.parts.latency, 30); assert.equal(r.paceRatio, null); assert.equal(r.latencyRatio, null);
  assert.equal(r.score, 100); assert.equal(r.band, 'steady');
  // still loses points for what a spoken answer loses them for: a re-asked, short reply
  assert.ok(scoreReply({ ...typed, short: true, reasked: true }, base).score < 100);
  // the spoken path is unchanged
  assert.equal(scoreReply({ ...typed, typed: false, latencyMs: 9000, wps: 2.4 }, base).parts.latency, 0);
});

test('no dead end: unsupported, mic denied and no mic all go to tap / type, never to the error screen', () => {
  assert.deepEqual([...NO_VOICE_ERRORS].sort(), ['dictation-off', 'mic-denied', 'no-mic', 'unsupported']);
  assert.equal(ERRORS_BEFORE_TYPED, 2);
  assert.doesNotMatch(app, /showFatal\('unsupported'\)/);
  assert.doesNotMatch(app, /throw new Fatal\('unsupported'\)/);
  assert.doesNotMatch(app, /throw new Fatal\(r\.error\)/);
  assert.match(app, /if \(!sup\.recognition\) enterTyped\('unsupported'\)/);
  assert.match(app, /if \(NO_VOICE_ERRORS\.has\(e\?\.code\)\) enterTyped\(e\.code\)/); // openMic denied / missing
  assert.match(app, /if \(NO_VOICE_ERRORS\.has\(r\.error\)\) \{ enterTyped\(r\.error\); return hearTyped/); // recognition says so mid-trip
  assert.match(app, /\+\+S\.errRun >= ERRORS_BEFORE_TYPED/); // repeated network failures
  assert.match(app, /if \(mode === 'typed'\) return hearTyped\(\{ quiet, \.\.\.opts \}\);/); // hear() is the single funnel (precedence: lib/offline.js inputMode)
  // typed answers are marked in the log
  assert.match(app, /source: reply\.source \|\| 'voice'/);
  assert.match(app, /typed: reply\.source === 'typed'/);
  for (const id of ['typedBox', 'typedChips', 'typedForm', 'typedInput', 'typedSend', 'alarmTypedSlot']) assert.match(html, new RegExp(`id="${id}"`));
});

test('the banner advice matches the cause: Dictation off on iPhone, Chrome on iPhone, network', async () => {
  const { bannerKey } = await import('../public/typed.js');
  const voice = readFileSync(new URL('../public/voice.js', import.meta.url), 'utf8');
  assert.match(voice, /'service-not-allowed': 'dictation-off'/); // not "allow the microphone"
  assert.ok(NO_VOICE_ERRORS.has('dictation-off'));
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0 Mobile/15E148 Safari/604.1';
  assert.equal(bannerKey('dictation-off', iphone), 'dictationBanner');
  assert.equal(bannerKey('unsupported', iphone), 'iosBanner');
  assert.equal(bannerKey('unsupported', 'Mozilla/5.0 (X11; Linux x86_64) Firefox/128.0'), 'banner');
  assert.equal(bannerKey('mic-denied', iphone), 'banner');
  assert.equal(bannerKey('network', iphone), 'netBanner');
  for (const l of LANGS) for (const k of ['dictationBanner', 'iosBanner']) assert.ok(D.ui[l].typed[k], `${l}.${k}`);
  assert.match(D.ui.en.typed.dictationBanner, /Settings → General → Keyboard/);
});

test('chips are disabled between listens so a tap never goes nowhere', () => {
  assert.match(app, /setTypedWaiting\(false\); \/\/ between listens/);
  assert.match(app, /for \(const b of box\.querySelectorAll\('button'\)\) b\.disabled = !on;/);
});
