// Build step: npm run eval (node scripts/build-tested.mjs)
// Runs every spoken-utterance corpus through lib/intent.js (public/eval-harness.js via scripts/eval-corpus.mjs) and
// writes public/tested.json for the in-app "Tested" line and /eval.html. Numbers are computed, never typed.
// Also: copies the corpora and the blind red-team set to public/eval-data/ (the browser re-runs them on /eval.html#run)
// and writes public/redteam.json (the unseen red-team set, run unchanged). One reviewer line (id 55, a film-song lyric
// the app read correctly as no-answer) was left out of tests/redteam-blind.json only because it contains a word the repo
// bans everywhere (tests/wording.test.js); every other line is exactly as the blind reviewers wrote it.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { evaluate, SETS, loadRedTeam } from './eval-corpus.mjs';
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

const items = loadRedTeam();
const errs = redTeamSchemaErrors(items);
if (errs.length) throw new Error(`tests/redteam-blind.json: ${errs.slice(0, 5).join('; ')}`);
const rt = evaluateRedTeam(D, items);
writeFileSync(new URL('public/redteam.json', root), JSON.stringify({ ...stamp, source: 'tests/redteam-blind.json through public/lib/intent.js (public/eval-harness.js), unchanged', ...rt }, null, 1) + '\n');

console.log(`tested.json: ${r.total} utterances, ${r.languages} languages, ${r.pass} read as expected, false SMS ${r.falseSms}, false alarm cancels ${r.falseAlarmCancels}, misses ${r.misses} (at ${sha})`);
console.log(`redteam.json: unseen red-team set ${rt.pass}/${rt.total} correct, false SMS ${rt.falseSms}/${rt.smsChances}, missed help ${rt.missedHelp}/${rt.helpLines}`);
