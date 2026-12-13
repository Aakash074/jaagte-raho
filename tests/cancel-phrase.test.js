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

for (const l of ['en', 'hi', 'pa', 'ta']) {
  test(`${l}: the on-screen cancel phrase is the button text, and saying it cancels the alarm`, () => {
    const u = D.ui[l];
    assert.ok(u.sayOk.endsWith(u.okBtn), `${u.sayOk} / ${u.okBtn}`);
    assert.equal(alarmDecision(u.okBtn, D.commands), 'cancel');
    // the older phrase still works too: the accepted list did not shrink
    assert.equal(alarmDecision(l === 'en' ? "I'm fine" : l === 'hi' ? 'मैं ठीक हूँ' : l === 'pa' ? 'ਮੈਂ ਠੀਕ ਹਾਂ' : 'நல்லா இருக்கேன்', D.commands), 'cancel');
  });
}
