// Build step: npm run eval (node scripts/build-tested.mjs)
// Runs every spoken-utterance corpus through lib/intent.js (public/eval-harness.js via scripts/eval-corpus.mjs) and
// writes public/tested.json for the in-app "Tested" line and /eval.html. Numbers are computed, never typed.
// Also: copies the corpora and the blind red-team set to public/eval-data/ (the browser re-runs them on /eval.html#run)
// and writes public/redteam.json (the unseen red-team set, run unchanged). One reviewer line (id 55, a film-song lyric
// the app read correctly as no-answer) was left out of tests/redteam-blind.json only because it contains a word the repo
// bans everywhere (tests/wording.test.js); every other line is exactly as the blind reviewers wrote it.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { evaluate, SETS } from './eval-corpus.mjs';
import { evaluateRedTeam, redTeamSchemaErrors } from '../public/eval-harness.js';

const root = new URL('../', import.meta.url);
const D = JSON.parse(readFileSync(new URL('public/lines.json', root)));
const r = evaluate(D);
let sha = 'unknown';
try { sha = execSync('git rev-parse --short HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* not a git checkout */ }
const now = new Date();
const ist = new Date(now.getTime() + 5.5 * 3600e3);
const stamp = {
  generatedAt: now.toISOString(),
  date: ist.toISOString().slice(0, 10),
  dateLabel: `${ist.getUTCDate()} ${ist.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}`,
  sha, // the commit whose intent.js and lines.json were run
};
const out = { ...stamp, source: `tests/utterances-{${r.sets.join(',')}}.json through public/lib/intent.js (public/eval-harness.js)`, ...r };
writeFileSync(new URL('public/tested.json', root), JSON.stringify(out, null, 1) + '\n');

mkdirSync(new URL('public/eval-data/', root), { recursive: true });
for (const s of SETS) copyFileSync(new URL(`tests/utterances-${s}.json`, root), new URL(`public/eval-data/utterances-${s}.json`, root));
copyFileSync(new URL('tests/redteam-blind.json', root), new URL('public/eval-data/redteam-blind.json', root));
const HAS2 = existsSync(new URL('tests/redteam-blind-2.json', root));
if (HAS2) copyFileSync(new URL('tests/redteam-blind-2.json', root), new URL('public/eval-data/redteam-blind-2.json', root));

// Blind set 1 was written against ab471ff, before any fix. What that first run found is history, recorded here once
// (scripts/build-tested.mjs at a7b27e3 printed it); every number below it is recomputed on each build.
const SET1_FIRST_RUN = { sha: 'ab471ff', total: 332, pass: 190, falseSms: 5, smsChances: 179, missedHelp: 43, helpLines: 70, falseAlarmCancels: 0, alarmLines: 88 };
const runSet = (file, extra) => {
  const items = JSON.parse(readFileSync(new URL(`tests/${file}`, root)));
  const errs = redTeamSchemaErrors(items);
  if (errs.length) throw new Error(`tests/${file}: ${errs.slice(0, 5).join('; ')}`);
  return { ...stamp, source: `tests/${file} through public/lib/intent.js (public/eval-harness.js), unchanged`, ...extra, ...evaluateRedTeam(D, items) };
};
const rt = runSet('redteam-blind.json', { firstRun: SET1_FIRST_RUN });
writeFileSync(new URL('public/redteam.json', root), JSON.stringify(rt, null, 1) + '\n');
const rt2 = HAS2 ? runSet('redteam-blind-2.json', {}) : null;
if (rt2) writeFileSync(new URL('public/redteam-2.json', root), JSON.stringify(rt2, null, 1) + '\n');

console.log(`tested.json: ${r.total} utterances, ${r.languages} languages, ${r.pass} read as expected, false SMS ${r.falseSms}, false alarm cancels ${r.falseAlarmCancels}, misses ${r.misses} (at ${sha})`);
console.log(`redteam.json: blind set 1 ${rt.pass}/${rt.total} correct, false SMS ${rt.falseSms}/${rt.smsChances}, missed help ${rt.missedHelp}/${rt.helpLines}`);
if (rt2) console.log(`redteam-2.json: blind set 2 ${rt2.pass}/${rt2.total} correct, false SMS ${rt2.falseSms}/${rt2.smsChances}, missed help ${rt2.missedHelp}/${rt2.helpLines}`);
