// One cancel phrase: the alarm's say-line, its button and the HTML defaults all name the same phrase,
// and that phrase cancels the alarm in every language. The accepted phrase list is unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { alarmDecision } from '../public/lib/intent.js';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('HTML defaults match the English say-line and button', () => {
  const say = html.match(/id="alarmSay"[^>]*>([^<]*)</)[1].replace('&#39;', "'");
  const btn = html.match(/id="alarmOkBtn"[^>]*>([^<]*)</)[1].replace('&#39;', "'");
  assert.equal(say, D.ui.en.sayOk);
  assert.equal(btn, D.ui.en.okBtn);
  assert.doesNotMatch(html, /I'm fine<\/(p|button)>/);
});

for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) {
  test(`${l}: the on-screen cancel phrase is the button text, and saying it cancels the alarm`, () => {
    const u = D.ui[l];
    assert.ok(u.sayOk.endsWith(u.okBtn), `${u.sayOk} / ${u.okBtn}`);
    assert.equal(alarmDecision(u.okBtn, D.commands), 'cancel');
    // the older phrase still works too: the accepted list did not shrink
    assert.equal(alarmDecision(l === 'en' ? "I'm fine" : l === 'hi' ? 'मैं ठीक हूँ' : l === 'pa' ? 'ਮੈਂ ਠੀਕ ਹਾਂ' : l === 'kn' ? 'ನಾನು ಚೆನ್ನಾಗಿದ್ದೀನಿ' : 'நல்லா இருக்கேன்', D.commands), 'cancel');
  });
}

test('iOS: speech and Web Audio are unlocked synchronously by the Start and demo taps', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /speechSynthesis\.speak\(Object\.assign\(new SpeechSynthesisUtterance\(' '\), \{ volume: 0 \}\)\)/);
  const boot = app.slice(app.indexOf('async function boot()'));
  // registered before the handlers that await anything
  assert.ok(boot.indexOf("$(id).addEventListener('click', unlockAudio)") < boot.indexOf("$('startBtn').onclick"));
  assert.ok(boot.indexOf("$(id).addEventListener('click', unlockAudio)") < boot.indexOf("$('demoDriverBtn').onclick"));
});

test('the 2-minute demo is the primary button on the start screen', () => {
  const demo = html.match(/<button id="demoDriverBtn" class="([^"]+)"/)[1];
  const start = html.match(/<button id="startBtn" class="([^"]+)"/)[1];
  assert.match(demo, /\bprimary\b/); assert.doesNotMatch(start, /\bprimary\b/);
  assert.ok(html.indexOf('id="demoDriverBtn"') < html.indexOf('id="startBtn"'));
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) for (const k of ['demoCta', 'demoSub', 'startOwn']) assert.ok(D.ui[l][k], `${l}.${k}`);
});

test('phone header fits one line: 48 px controls, mark below 400 px, DEMO badge kept, no page-widening Why row', () => {
  const css = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
  const tail = css.slice(css.indexOf('phone header on one line'));
  assert.match(tail, /\.bar \.ctl \{ height: 48px; min-width: 48px; \}/);
  assert.match(tail, /\.badge \{ display: inline-block;/);
  assert.match(tail, /@media \(max-width: 399px\)[\s\S]*\.bar \.brand-name \{ display: none; \}/);
  assert.match(css, /\.why-verdict \{ white-space: normal;/);
});

test('alarm overlay scrolls on short phones instead of squashing its children', () => {
  const css = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
  const tail = css.slice(css.indexOf('alarm at 360×740'));
  assert.match(tail, /\.alarm > \* \{ flex-shrink: 0; \}/);
  assert.match(tail, /overflow-y: auto/);
});

test('question is the hero type (24 px phone, 30 px desktop) and the ladder fill has no gradient blend', () => {
  const css = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
  const tail = css.slice(css.indexOf('the spoken question is the hero type'));
  assert.match(tail, /\.screen-live \.caption:not\(\.long\):not\(\.xlong\):not\(\.ready-cue\) \{ font-size: var\(--fs-xl\);/); // type tokens: 22-27 px
  assert.match(tail, /font-size: var\(--fs-hero\)/); // 26-32 px at desktop
  assert.match(tail, /\.lad-fill \{ background: linear-gradient\(90deg, var\(--lvl-warn\) 0 var\(--p2, 53%\), var\(--lvl-alarm\) var\(--p2, 53%\) 100%\); \}/); // hard stops
});
