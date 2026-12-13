// Mentor #2: any quick, clear reply means awake, off-topic included. Only slowness, no words or not-OK content escalates.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreReply } from '../public/lib/scoring.js';
import { answerShape } from '../public/lib/signals.js';
import { applyBand, initialState } from '../public/lib/levels.js';
import { saysNotOk } from '../public/lib/intent.js';

const base = { latencyMs: 1200, wps: 2, peaksPerSec: null, pauseRatio: 0.15, loudness: 0.05, samples: 2 };
const reply = (t, extra = {}) => {
  const sh = answerShape(t, 'आज चाय कितनी बार पी?');
  return { latencyMs: 1400, words: sh.words, wps: 2.2, pauseRatio: 0.1, longestPauseMs: 300, loudness: 0.05, confidence: 0.9, short: sh.short, onTopic: sh.onTopic, reasked: false, ...extra };
};

for (const t of ['haan bhai gaana chal raha hai', 'हाँ भाई गाना चल रहा है', 'traffic hai', 'gaana', 'arre music chal raha']) {
  test(`fast off-topic reply "${t}" reads awake (steady band, level stays steady)`, () => {
    assert.equal(saysNotOk(t), false);
    const r = scoreReply(reply(t), base);
    assert.equal(r.band, 'steady', `score ${r.score}`);
    assert.equal(applyBand(initialState(), r.band).level, 'steady');
    // even after a re-ask, a clear reply in ~2.5 s still reads awake
    assert.equal(scoreReply(reply(t, { latencyMs: 2500, reasked: true }), base).band, 'steady');
  });
}

test('slowness still escalates: the same off-topic reply after 7 s is not steady', () => {
  assert.notEqual(scoreReply(reply('haan bhai gaana chal raha hai', { latencyMs: 7000 }), base).band, 'steady');
});
test('not-OK content is caught whatever the speed', () => {
  assert.equal(saysNotOk('neend aa rahi hai'), true);
});
