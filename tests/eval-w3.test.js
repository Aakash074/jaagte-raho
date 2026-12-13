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
const R2 = json('public/redteam-2.json');

test('browser runner, fed the copies in public/eval-data/, equals tested.json and redteam.json', async () => {
  const raw = T.sets.map((s) => [s, json(`public/eval-data/utterances-${s}.json`)]);
  let calls = 0;
  const { result, redteam, redteam2 } = await H.runAll({ D, raw, sets: T.sets, redteamItems: json('public/eval-data/redteam-blind.json'), redteam2Items: json('public/eval-data/redteam-blind-2.json'), onProgress: () => { calls++; }, pause: async () => {} });
  assert.ok(H.sameResult(result, T), 'fresh run differs from tested.json');
  assert.ok(H.sameRedTeam(redteam, R), 'fresh red-team run differs from redteam.json');
  assert.ok(H.sameRedTeam(redteam2, R2), 'fresh blind set 2 run differs from redteam-2.json');
  assert.ok(calls > 5, 'reports progress');
  assert.equal(result.total, T.total);
  // and a real difference is detected
  assert.ok(!H.sameResult({ ...result, falseSms: result.falseSms + 1 }, T));
});

test('public/eval-data holds exact copies of the corpora and the red-team set', () => {
  assert.deepEqual(T.sets, SETS);
  for (const s of SETS) assert.equal(read(`public/eval-data/utterances-${s}.json`), read(`tests/utterances-${s}.json`), s);
  assert.equal(read('public/eval-data/redteam-blind.json'), read('tests/redteam-blind.json'));
  assert.equal(read('public/eval-data/redteam-blind-2.json'), read('tests/redteam-blind-2.json'));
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

for (const file of ['redteam-blind.json', 'redteam-blind-2.json']) test(`tests/${file}: schema, five languages, every situation and kind of trap`, () => {
  const items = json(`tests/${file}`);
  assert.deepEqual(H.redTeamSchemaErrors(items), []);
  assert.ok(items.length >= 250);
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) assert.ok(items.filter((x) => x.lang === l).length >= 55, l);
  for (const s of Object.keys(H.SITUATIONS)) assert.ok(items.some((x) => x.situation === s), s);
  for (const t of ['negation', 'code-mix', 'slang', 'sarcasm', 'laughter', 'radio', 'bystander', 'injury', 'mumble', 'dialect']) assert.ok(items.some((x) => x.tag === t), t);
  assert.equal(new Set(items.map((x) => x.id)).size, items.length);
  assert.deepEqual(H.redTeamSchemaErrors([{ lang: 'en', situation: 'alarm', text: 'x', expected: 'command' }]).length, 1);
});

for (const [R, file] of [[json('public/redteam.json'), 'redteam-blind.json'], [json('public/redteam-2.json'), 'redteam-blind-2.json']]) test(`${file}: the published run reports every failure, and the counts add up`, () => {
  assert.equal(R.total, json(`tests/${file}`).length);
  assert.equal(R.failures.length, R.total - R.pass);
  assert.equal(R.failures.filter((f) => f.severity === 'false SMS').length, R.falseSms);
  assert.equal(R.failures.filter((f) => f.severity === 'missed help').length, R.missedHelp);
});

test('no app-logic file changed on this branch (evidence only)', (t) => {
  let files;
  // three-dot: only what this branch changed since it last merged master (master's own app changes are not ours)
  const base = 'master...HEAD';
  // evidence branches only (eval-*): feature branches change app files by design
  let branch = '';
  try { branch = execSync('git rev-parse --abbrev-ref HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* not git */ }
  if (!/^eval/.test(branch)) { t.skip(`not an eval evidence branch (${branch || 'no git'})`); return; }
  try { files = execSync(`git diff --name-only ${base}`, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().split('\n').filter(Boolean); } catch { t.skip('not a git checkout with master'); return; }
  const allowed = [/^public\/eval(\.html|\.js|\.css|-harness\.js)$/, /^public\/eval-data\//, /^public\/(tested|redteam|redteam-2)\.json$/, /^public\/sw\.js$/, /^scripts\/(build-tested|eval-corpus)\.mjs$/, /^tests\/(eval-w3\.test\.js|redteam-blind(-2)?\.json)$/, /^package\.json$/, /^\.github\/workflows\/test\.yml$/];
  const bad = files.filter((f) => !allowed.some((re) => re.test(f)));
  assert.deepEqual(bad, []);
  if (files.includes('public/sw.js')) { // only SHELL entries added; VERSION untouched
    const d = execSync(`git diff -U0 ${base} -- public/sw.js`, { cwd: root }).toString().split('\n').filter((l) => /^[+-][^+-]/.test(l));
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
  for (const re of [/before\s*\/\s*after/i, /old detector/i, /previous/i, /improv/i]) assert.ok(!re.test(html + js), `before/after framing: ${re}`);
  // the word the user banned everywhere, in all five languages (base64 so this file stays clean)
  for (const w of ['c2FtcGxl', '4KSo4KSu4KWC4KSo4KS+', '4Kio4Kiu4KmC4Kio4Ki+', '4K6u4K6+4K6k4K6/4K6w4K6/', '4LKu4LK+4LKm4LKw4LK/'].map((b) => Buffer.from(b, 'base64').toString())) assert.ok(!(html + js).toLowerCase().includes(w), 'banned word in eval copy');
  // every zero-false-SMS claim on the suite is qualified with its size
  assert.match(js, /False SMS in our \$\{n\(T\.total\)\}-phrase suite/);
  assert.match(js, /Runs on every push \(npm test\)/);
  assert.match(js, /rule of three/);
  const sw = read('public/sw.js');
  for (const f of ['/eval-harness.js', '/eval.css', '/redteam.json', '/redteam-2.json', '/eval-data/redteam-blind-2.json', '/noise-eval.json', '/eval-data/redteam-blind.json', ...SETS.map((s) => `/eval-data/utterances-${s}.json`)]) {
    assert.ok(sw.includes(`'${f}'`), `${f} not in SHELL`);
    assert.ok(existsSync(new URL(`public${f}`, root)), f);
  }
  assert.equal(json('package.json').scripts.eval, 'node scripts/build-tested.mjs');
});

// WCAG AA (4.5:1) for every button on /eval.html, from the day-theme tokens in styles.css
test('/eval.html buttons meet AA contrast in the light theme', () => {
  const css = read('public/styles.css');
  const day = css.slice(css.indexOf(':root[data-theme="day"] {'));
  const tok = (name) => (day.match(new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`)) || css.match(new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`)))[1];
  const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const pairs = [['on-amber', 'lvl-warn'], ['text-1', 'surface-1'], ['text-2', 'surface-1'], ['text-1', 'surface-3'], ['text-1', 'bg-1'], ['lvl-warn', 'surface-1'], ['lvl-alarm-text', 'surface-1'], ['text-3', 'bg-1']];
  for (const [fg, bg] of pairs) assert.ok(ratio(tok(fg), tok(bg)) >= 4.5, `${fg} on ${bg}: ${ratio(tok(fg), tok(bg)).toFixed(2)}`);
  assert.match(read('public/eval.css'), /\.ev-run-btn\[disabled\][^}]*opacity:\s*1/);
});
