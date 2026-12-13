// Runs the spoken-utterance corpora (tests/utterances-r5..r8, finale, kn .json) through lib/intent.js exactly as
// app.js does in each context, and counts the results. The logic lives in public/eval-harness.js, so the browser
// ("Run it yourself" on /eval.html) runs the very same code; this file only reads the corpora from disk.
// Used by scripts/build-tested.mjs (writes public/tested.json) and tests/tested.test.js (numbers are current).
import { readFileSync, existsSync } from 'node:fs';
import * as H from '../public/eval-harness.js';

const root = new URL('../', import.meta.url);
const json = (p) => JSON.parse(readFileSync(new URL(p, root)));
export const SETS = H.SET_NAMES.filter((s) => existsSync(new URL(`tests/utterances-${s}.json`, root)));
export const rawCorpus = () => SETS.map((s) => [s, json(`tests/utterances-${s}.json`)]);
export const loadCorpus = () => H.normaliseCorpus(rawCorpus());
export const { readUtterance, baseLang, described } = H;
export const evaluate = (D, corpus = loadCorpus()) => H.evaluate(D, corpus, SETS);
export const loadRedTeam = () => json('tests/redteam-blind.json');
