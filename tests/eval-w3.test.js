// /eval.html evidence: the browser runner (public/eval-harness.js runAll) reproduces public/tested.json and
// public/redteam.json, the statistics are right, the blind red-team file is well formed, and no app-logic file changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import * as H from '../public/eval-harness.js';
import { SETS } from '../scripts/eval-corpus.mjs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const json = (p) => JSON.parse(read(p));
const D = json('public/lines.json');
const T = json('public/tested.json');
const R = json('public/redteam.json');

test('browser runner, fed the copies in public/eval-data/, equals tested.json and redteam.json', async () => {
  const raw = T.sets.map((s) => [s, json(`public/eval-data/utterances-${s}.json`)]);
  let calls = 0;
  const { result, redteam } = await H.runAll({ D, raw, sets: T.sets, redteamItems: json('public/eval-data/redteam-blind.json'), onProgress: () => { calls++; }, pause: async () => {} });
  assert.ok(H.sameResult(result, T), 'fresh run differs from tested.json');
  assert.ok(H.sameRedTeam(redteam, R), 'fresh red-team run differs from redteam.json');
  assert.ok(calls > 5, 'reports progress');
  assert.equal(result.total, T.total);
  // and a real difference is detected
  assert.ok(!H.sameResult({ ...result, falseSms: result.falseSms + 1 }, T));
});

test('public/eval-data holds exact copies of the corpora and the red-team set', () => {
  assert.deepEqual(T.sets, SETS);
  for (const s of SETS) assert.equal(read(`public/eval-data/utterances-${s}.json`), read(`tests/utterances-${s}.json`), s);
  assert.equal(read('public/eval-data/redteam-blind.json'), read('tests/redteam-blind.json'));
});

test('statistics: rule of three and Wilson interval', () => {
  assert.equal(H.ruleOfThree(300), 0.01);
  assert.equal(H.oneIn(1288), 429);
  assert.equal(H.zeroEventPhrase(1290), 'fewer than 1 in 430 (95% confidence)');
  assert.ok(1 / H.oneIn(1288) >= H.ruleOfThree(1288), 'the phrase never claims more than 3/N');
  assert.match(H.zeroEventPhrase(2), /too few/);
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-4, `${a} vs ${b}`);
  let w = H.wilson(0, 10); near(w.lo, 0); near(w.hi, 0.27753);
  w = H.wilson(5, 10); near(w.lo, 0.23659); near(w.hi, 0.76341);
  w = H.wilson(17, 2698); near(w.lo, 0.003938); near(w.hi, 0.010068);
  assert.deepEqual(H.wilson(0, 0), { p: 0, lo: 0, hi: 1 });
});

test('tests/redteam-blind.json: schema, five languages, every situation and kind of trap', () => {
  const items = json('tests/redteam-blind.json');
  assert.deepEqual(H.redTeamSchemaErrors(items), []);
  assert.ok(items.length >= 250);
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) assert.ok(items.filter((x) => x.lang === l).length >= 55, l);
  for (const s of Object.keys(H.SITUATIONS)) assert.ok(items.some((x) => x.situation === s), s);
  for (const t of ['negation', 'code-mix', 'slang', 'sarcasm', 'laughter', 'radio', 'bystander', 'injury', 'mumble', 'dialect']) assert.ok(items.some((x) => x.tag === t), t);
  assert.equal(new Set(items.map((x) => x.id)).size, items.length);
  assert.deepEqual(H.redTeamSchemaErrors([{ lang: 'en', situation: 'alarm', text: 'x', expected: 'command' }]).length, 1);
});

test('redteam.json reports every failure, and the counts add up', () => {
  assert.equal(R.total, json('tests/redteam-blind.json').length);
  assert.equal(R.failures.length, R.total - R.pass);
  assert.equal(R.failures.filter((f) => f.severity === 'false SMS').length, R.falseSms);
  assert.equal(R.failures.filter((f) => f.severity === 'missed help').length, R.missedHelp);
});

test('no app-logic file changed on this branch (evidence only)', (t) => {
  let files;
  try { execSync('git cat-file -e ab471ff', { cwd: root, stdio: 'ignore' }); files = execSync('git diff --name-only ab471ff', { cwd: root }).toString().trim().split('\n').filter(Boolean); } catch { t.skip('not a git checkout with ab471ff'); return; }
  const allowed = [/^public\/eval(\.html|\.js|\.css|-harness\.js)$/, /^public\/eval-data\//, /^public\/(tested|redteam)\.json$/, /^public\/sw\.js$/, /^scripts\/(build-tested|eval-corpus)\.mjs$/, /^tests\/(eval-w3\.test\.js|redteam-blind\.json)$/, /^package\.json$/, /^\.github\/workflows\/test\.yml$/];
  const bad = files.filter((f) => !allowed.some((re) => re.test(f)));
  assert.deepEqual(bad, []);
  if (files.includes('public/sw.js')) { // only SHELL entries added; VERSION untouched
    const d = execSync('git diff -U0 ab471ff -- public/sw.js', { cwd: root }).toString().split('\n').filter((l) => /^[+-][^+-]/.test(l));
    for (const l of d) assert.match(l, /^\+\s+'\/[\w./-]+',$/, l);
  }
});

test('/eval.html: run anchor, light theme, honest copy, new files precached, npm run eval', () => {
  const html = read('public/eval.html'), js = read('public/eval.js');
  assert.match(html, /id="run"/);
  assert.match(html, /data-theme="day"/);
  const copy = [html, js, read('public/eval.css'), read('public/eval-harness.js')].join('\n');
  const banned = ['c2FmZQ==', 'ZHJvd3NpbmVzcw==', 'ZmF0aWd1ZQ==', 'YWxjb2hvbA==', 'ZGl6emluZXNz', 'Y28tZHJpdmVy', 'c2FhdGhp', 'aHVtc2FmYXI='].map((b) => Buffer.from(b, 'base64').toString());
  for (const w of banned) assert.ok(!copy.toLowerCase().includes(w), 'banned word');
  for (const re of [/\bbefore\b/i, /\bafter\b/i, /old detector/i, /previous/i, /improv/i]) assert.ok(!re.test(html + js), `before/after framing: ${re}`);
  assert.match(js, /Runs on every push \(npm test\)/);
  assert.match(js, /rule of three/);
  const sw = read('public/sw.js');
  for (const f of ['/eval-harness.js', '/eval.css', '/redteam.json', '/noise-eval.json', '/eval-data/redteam-blind.json', ...SETS.map((s) => `/eval-data/utterances-${s}.json`)]) {
    assert.ok(sw.includes(`'${f}'`), `${f} not in SHELL`);
    assert.ok(existsSync(new URL(`public${f}`, root)), f);
  }
  assert.equal(json('package.json').scripts.eval, 'node scripts/build-tested.mjs');
});
