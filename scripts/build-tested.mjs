// Build step: node scripts/build-tested.mjs
// Runs every spoken-utterance corpus through lib/intent.js (scripts/eval-corpus.mjs) and writes
// public/tested.json for the in-app "Tested" line and /eval.html. Numbers are computed, never typed.
import { readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { evaluate } from './eval-corpus.mjs';

const root = new URL('../', import.meta.url);
const D = JSON.parse(readFileSync(new URL('public/lines.json', root)));
const r = evaluate(D);
let sha = 'unknown';
try { sha = execSync('git rev-parse --short HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* not a git checkout */ }
const now = new Date();
const ist = new Date(now.getTime() + 5.5 * 3600e3);
const out = {
  generatedAt: now.toISOString(),
  date: ist.toISOString().slice(0, 10),
  dateLabel: `${ist.getUTCDate()} ${ist.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}`,
  sha, // the commit whose intent.js and lines.json were run
  source: `tests/utterances-{${r.sets.join(',')}}.json through public/lib/intent.js (scripts/eval-corpus.mjs)`,
  ...r,
};
writeFileSync(new URL('public/tested.json', root), JSON.stringify(out, null, 1) + '\n');
console.log(`tested.json: ${r.total} utterances, ${r.languages} languages, ${r.pass} read as expected, false SMS ${r.falseSms}, false alarm cancels ${r.falseAlarmCancels}, misses ${r.misses} (at ${sha})`);
