// The "Tested" numbers shown in the app and on /eval.html are computed by scripts/build-tested.mjs,
// never typed in. This fails if public/tested.json is stale (rerun: node scripts/build-tested.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluate, loadCorpus } from '../scripts/eval-corpus.mjs';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const T = JSON.parse(readFileSync(new URL('../public/tested.json', import.meta.url)));

test('tested.json matches a fresh run of the corpora through intent.js', () => {
  const r = evaluate(D);
  for (const k of ['total', 'pass', 'falseSms', 'falseAlarmCancels', 'misses', 'languages', 'smsChances', 'alarmLines']) assert.equal(T[k], r[k], k);
  assert.deepEqual(T.byLang, r.byLang);
  assert.deepEqual(T.tricky, r.tricky);
  assert.match(T.sha, /^[0-9a-f]{7,}$/);
  assert.match(T.date, /^\d{4}-\d{2}-\d{2}$/);
});

test('the headline claims hold: every corpus line counted, 5 languages, zero false SMS, zero false alarm cancels', () => {
  assert.equal(T.total, loadCorpus().length);
  assert.ok(T.total > 1500);
  assert.equal(T.languages, 5);
  assert.deepEqual(T.languageList.sort(), ['en', 'hi', 'kn', 'pa', 'ta']);
  assert.equal(T.falseSms, 0);
  assert.equal(T.falseAlarmCancels, 0);
  assert.equal(T.pass + T.falseSms + T.falseAlarmCancels + T.misses, T.total);
  assert.equal(T.tricky.length, 6);
});
