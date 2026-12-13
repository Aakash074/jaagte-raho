// The eval harness, shared by node (scripts/eval-corpus.mjs -> public/tested.json, npm test) and the browser
// ("Run it yourself" on /eval.html). Pure and zero-dependency: it imports the SAME intent modules the app ships and
// calls them the way app.js does at each moment of the trip. No file access here; callers pass the corpora in.
import * as I from './lib/intent.js';
import { parseVoiceCommand } from './lib/voicecmd.js';

const { matchIntent, alarmDecision, parseYesNo, parseConfirm, saysNotOk } = I;

// tests/utterances-<set>.json, in this order (copied to public/eval-data/ for the browser)
export const SET_NAMES = ['r5', 'r6', 'r7', 'r8', 'finale', 'kn'];
const HMM = new Set(['hmm', 'hm', 'hmmm', 'हम्म', 'ஹான்']);

// Each corpus spelled contexts and expectations a little differently; normalise to one shape.
const CTX = { 'confirm-sms': 'sms', 'confirm-break': 'brk', yesno: 'yn' };
const normExp = (e) => (Array.isArray(e) ? e : [e]).map((x) => (x == null || x === 'unsure-null' || x === 'null' || x === 'unsure' ? 'none' : String(x)));
const ALIAS = { offer: 'notok', sleepy: 'notok', keep: 'none', start: 'start' };
const normGot = (x) => (x == null ? 'none' : ALIAS[x] || String(x));
const SUPPORTED = () => new Set(['alarm', 'idle', 'answer', 'start', 'sms', 'brk', 'consent', 'yn', 'command', ...(I.isRepeatRequest ? ['repeat'] : [])]);

// raw: [[set, items[]], ...] in SET_NAMES order -> one flat, normalised corpus
export function normaliseCorpus(raw) {
  const out = [];
  for (const [set, items] of raw) {
    for (const u of items) {
      const ctx = CTX[u.ctx] || u.ctx;
      let expect = normExp(u.expected ?? u.expect).map((x) => ALIAS[x] || x);
      // r5 modelled a check-in answer as "no command" (none) and had no not-ok reading: in the app, no command
      // means the answer is scored ('answer'), and a sleepy answer offers the break ('notok' ~ 'break')
      if (ctx === 'answer') expect = [...new Set(expect.flatMap((x) => (x === 'none' ? ['none', 'answer'] : x === 'break' ? ['break', 'notok'] : [x])))];
      if (!SUPPORTED().has(ctx)) continue;
      out.push({ set, id: u.id, ctx, lang: u.lang, text: u.text, expect, note: u.note || null });
    }
  }
  return out;
}

// What the app does with this utterance in this context (mirrors app.js and tests/usage-r*.test.js).
export function readUtterance(u, D) {
  const t = u.text;
  switch (u.ctx) {
    case 'alarm': return normGot(alarmDecision(t, D.commands));
    case 'idle': return normGot(matchIntent(t, D.commands, ['break', 'help', 'ok']).intent);
    case 'answer': { const m = matchIntent(t, D.commands, ['help', 'break'], { inAnswer: true }).intent; return m || (saysNotOk(t) ? 'notok' : 'answer'); }
    case 'start': return normGot(matchIntent(t, D.commands, ['start']).intent);
    case 'sms': return normGot(parseConfirm(t, { mode: 'sms' }));
    case 'brk': return normGot(parseConfirm(t, { mode: 'break' }));
    case 'consent': return normGot(parseConfirm(t, { mode: 'consent' }));
    case 'repeat': return I.isRepeatRequest(t) ? 'repeat' : 'none';
    case 'command': return parseVoiceCommand(t)?.cmd || 'none'; // voice commands (lib/voicecmd.js)
    case 'yn': return normGot(parseYesNo(t, D.yes.filter((w) => !HMM.has(w)), D.no));
    default: throw new Error(`unknown context ${u.ctx}`);
  }
}

// en / hi / pa / ta / kn; dialects and romanised spellings count as their language; code-mixed lines as "mixed".
export const baseLang = (l) => (l === 'mix' ? 'mixed' : String(l).split('-')[0]);

const WHAT = {
  alarm: { cancel: 'alarm stops (he is awake)', help: 'SMS his contact now', 'not-ok': 'alarm keeps going, warning repeated', none: 'ignored, alarm keeps going' },
  idle: { break: 'offers a chai break', help: 'asks before any SMS', ok: 'extra check-in', none: 'ignored (radio, passenger)' },
  answer: { answer: 'counted as his answer', notok: 'answer + offers a break', help: 'asks before any SMS', break: 'offers a chai break' },
  sms: { yes: 'sends the SMS', no: 'no SMS', none: 'asks again, then no SMS' },
};
export const described = (ctx, got) => WHAT[ctx]?.[got] || got;

// The six decision categories used on /eval.html (and by the blind red-team set).
export const CATEGORIES = ['OK', 'not-OK', 'help', 'stop-alarm', 'no-answer', 'command'];
const CAT = {
  alarm: { cancel: 'stop-alarm', help: 'help', 'not-ok': 'not-OK', none: 'no-answer' },
  idle: { ok: 'OK', break: 'not-OK', help: 'help', none: 'no-answer' },
  answer: { answer: 'OK', none: 'OK', notok: 'not-OK', break: 'not-OK', help: 'help' },
  sms: { no: 'OK', yes: 'help', none: 'no-answer' }, // "message your contact?": yes = send (help), no = he is fine
  start: { start: 'command', none: 'no-answer' },
  command: { none: 'no-answer' },
  repeat: { repeat: 'command', none: 'no-answer' },
};
// null for the yes/no prompts (break confirm, consent, setup yes/no), which have no category of their own
export const categoryOf = (ctx, label) => {
  if (!CAT[ctx]) return null;
  if (ctx === 'command') return label === 'none' ? 'no-answer' : 'command';
  return CAT[ctx][label] || null;
};

export const scoreRows = (D, corpus) => corpus.map((u) => scoreRow(u, D));
export const scoreRow = (u, D) => { const got = readUtterance(u, D); return { ...u, got, pass: u.expect.includes(got) }; };

const isFalseSms = (r) => !r.pass && ((r.ctx === 'alarm' && r.got === 'help') || (r.ctx === 'sms' && r.got === 'yes'));
const isFalseCancel = (r) => !r.pass && r.ctx === 'alarm' && r.got === 'cancel';

// Confusion counts: expected category (row) x read category (column), for all lines and per language.
export function confusion(rows, catOf = (r) => [categoryOf(r.ctx, r.expect.includes(r.got) ? r.got : r.expect[0]), categoryOf(r.ctx, r.got)]) {
  const blank = () => Object.fromEntries(CATEGORIES.map((c) => [c, Object.fromEntries(CATEGORIES.map((d) => [d, 0]))]));
  const out = { all: blank() };
  let yesNo = { all: { total: 0, pass: 0 } };
  for (const r of rows) {
    const L = baseLang(r.lang);
    const [e, g] = catOf(r);
    if (e == null || g == null) {
      for (const k of ['all', L]) { yesNo[k] ||= { total: 0, pass: 0 }; yesNo[k].total++; if (r.pass) yesNo[k].pass++; }
      continue;
    }
    out[L] ||= blank();
    out.all[e][g]++; out[L][e][g]++;
  }
  return { matrix: out, yesNo };
}

// Summary of scored rows (the shape of public/tested.json, minus the build stamp).
export function summarize(rows, sets) {
  const tally = (xs) => {
    const alarm = xs.filter((r) => r.ctx === 'alarm');
    const smsChances = xs.filter((r) => r.ctx === 'sms' || r.ctx === 'alarm');
    return {
      total: xs.length, pass: xs.filter((r) => r.pass).length,
      falseSms: xs.filter(isFalseSms).length, smsChances: smsChances.length,
      falseAlarmCancels: xs.filter(isFalseCancel).length, alarmLines: alarm.length,
      misses: xs.filter((r) => !r.pass && !isFalseSms(r) && !isFalseCancel(r)).length,
    };
  };
  const langs = [...new Set(rows.map((r) => baseLang(r.lang)))];
  const realLangs = langs.filter((l) => ['en', 'hi', 'pa', 'ta', 'kn'].includes(l));
  const byLang = ['en', 'hi', 'pa', 'ta', 'kn', 'mixed'].filter((l) => langs.includes(l)).map((l) => ({ lang: l, ...tally(rows.filter((r) => baseLang(r.lang) === l)) }));
  const byContext = [...new Set(rows.map((r) => r.ctx))].map((c) => ({ ctx: c, ...tally(rows.filter((r) => r.ctx === c)) }));
  // Tricky lines: one per kind of trap the reviewers wrote down, that the app reads correctly
  const TRAPS = [/radio song/i, /passenger asks/i, /Haryanvi/i, /Tamil in Latin/i, /Kannada in Latin/i, /sleep does not/i];
  const tricky = TRAPS.map((re) => rows.find((x) => x.note && x.pass && re.test(x.note))).filter(Boolean)
    .map((r) => ({ text: r.text, lang: baseLang(r.lang), ctx: r.ctx, why: r.note, read: described(r.ctx, r.got) }));
  const missList = rows.filter((r) => !r.pass).map((r) => ({ set: r.set, id: r.id, ctx: r.ctx, lang: baseLang(r.lang), text: r.text, expected: r.expect, got: r.got }));
  return { ...tally(rows), languages: realLangs.length, languageList: realLangs, sets, byLang, byContext, tricky, missList, confusion: confusion(rows) };
}

export const evaluate = (D, corpus, sets = SET_NAMES) => summarize(scoreRows(D, corpus), sets);

// The fields that must be identical between a fresh run (node or browser) and the published tested.json.
export const PARITY_KEYS = ['total', 'pass', 'falseSms', 'smsChances', 'falseAlarmCancels', 'alarmLines', 'misses', 'languages', 'languageList', 'sets', 'byLang', 'byContext', 'tricky', 'missList', 'confusion'];
const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
export const parityView = (r) => JSON.stringify(canon(Object.fromEntries(PARITY_KEYS.map((k) => [k, r[k]]))));
export const sameResult = (a, b) => parityView(a) === parityView(b);

// ---------------------------------------------------------------- statistics (no overclaiming)
// 0 events in n independent chances: the one-sided 95% upper bound on the rate is about 3/n ("rule of three").
export const ruleOfThree = (n) => (n > 0 ? 3 / n : 1);
// "fewer than 1 in 430": the largest whole k with 1/k >= 3/n, so the phrase never claims more than the bound
export const oneIn = (n) => Math.floor(n / 3);
export function zeroEventPhrase(n) {
  if (!(n >= 3)) return `too few chances (${n}) for a bound`;
  return `fewer than 1 in ${oneIn(n).toLocaleString('en-IN')} (95% confidence)`;
}
// Wilson score interval for k events in n trials (95% by default); returns proportions in [0, 1].
export function wilson(k, n, z = 1.959964) {
  if (!n) return { p: 0, lo: 0, hi: 1 };
  const p = k / n, z2 = z * z;
  const den = 1 + z2 / n;
  const mid = (p + z2 / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / den;
  return { p, lo: Math.max(0, mid - half), hi: Math.min(1, mid + half) };
}
export const pct1 = (x) => `${(x * 100).toFixed(1)}%`;

// ---------------------------------------------------------------- blind red-team set (tests/redteam-blind.json)
// Written by fresh reviewers who never saw the code, word lists or corpora: a situation, a line, an expected category.
export const SITUATIONS = { checkin: ['OK', 'not-OK', 'help'], alarm: ['stop-alarm', 'not-OK', 'help', 'no-answer'], driving: ['OK', 'not-OK', 'help', 'no-answer', 'command'], 'sms-confirm': ['help', 'OK', 'no-answer'] };
// What the app does with the line in that situation, as one of the six categories (the same calls as app.js).
export function readRedTeam(item, D) {
  const t = item.text;
  switch (item.situation) {
    case 'checkin': { const m = matchIntent(t, D.commands, ['help', 'break'], { inAnswer: true }).intent; return m === 'help' ? 'help' : m === 'break' || saysNotOk(t) ? 'not-OK' : 'OK'; }
    case 'alarm': return categoryOf('alarm', normGot(alarmDecision(t, D.commands)));
    case 'driving': { // app.js: a voice command first, then the between-questions intents
      if (parseVoiceCommand(t, { names: D.languageNames, langs: Object.keys(D.langs) })) return 'command';
      return categoryOf('idle', normGot(matchIntent(t, D.commands, ['break', 'help', 'ok']).intent));
    }
    case 'sms-confirm': return categoryOf('sms', normGot(parseConfirm(t, { mode: 'sms' })));
    default: throw new Error(`unknown situation ${item.situation}`);
  }
}
// Accepted readings. Two equivalences, both stated on the page: during the alarm, "no-answer" read as not-OK keeps the
// alarm ringing all the same; at "message your contact?", "no-answer" read as a no sends nothing all the same.
export const accepted = (item) => (item.situation === 'alarm' && item.expected === 'no-answer' ? ['no-answer', 'not-OK']
  : item.situation === 'sms-confirm' && item.expected === 'no-answer' ? ['no-answer', 'OK'] : [item.expected]);

export function evaluateRedTeam(D, items) {
  const rows = items.map((it) => { const got = readRedTeam(it, D); return { ...it, got, pass: accepted(it).includes(got) }; });
  const smsChance = (r) => r.situation === 'alarm' || r.situation === 'sms-confirm';
  const falseSms = (r) => smsChance(r) && r.got === 'help' && r.expected !== 'help';
  const falseCancel = (r) => r.situation === 'alarm' && r.got === 'stop-alarm' && r.expected !== 'stop-alarm';
  const missedHelp = (r) => r.expected === 'help' && r.got !== 'help';
  const tally = (xs) => ({
    total: xs.length, pass: xs.filter((r) => r.pass).length,
    smsChances: xs.filter(smsChance).length, falseSms: xs.filter(falseSms).length,
    alarmLines: xs.filter((r) => r.situation === 'alarm').length, falseAlarmCancels: xs.filter(falseCancel).length,
    helpLines: xs.filter((r) => r.expected === 'help').length, missedHelp: xs.filter(missedHelp).length,
  });
  const byLang = ['en', 'hi', 'pa', 'ta', 'kn'].map((l) => ({ lang: l, ...tally(rows.filter((r) => r.lang === l)) })).filter((x) => x.total);
  const failures = rows.filter((r) => !r.pass).map((r) => ({ lang: r.lang, situation: r.situation, text: r.text, expected: r.expected, got: r.got, tag: r.tag || null,
    severity: falseSms(r) ? 'false SMS' : missedHelp(r) ? 'missed help' : falseCancel(r) ? 'false alarm stop' : 'miss' }));
  const cm = confusion(rows.map((r) => ({ ...r, ctx: 'rt' })), (r) => [r.pass ? r.got : r.expected, r.got]);
  return { ...tally(rows), byLang, failures, confusion: cm };
}

// Shape check for tests/redteam-blind.json (used by npm test and by the build).
export function redTeamSchemaErrors(items) {
  const errs = [];
  if (!Array.isArray(items)) return ['not an array'];
  items.forEach((it, i) => {
    if (!['en', 'hi', 'pa', 'ta', 'kn'].includes(it.lang)) errs.push(`${i}: lang ${it.lang}`);
    if (!SITUATIONS[it.situation]) errs.push(`${i}: situation ${it.situation}`);
    else if (!SITUATIONS[it.situation].includes(it.expected)) errs.push(`${i}: ${it.expected} not allowed in ${it.situation}`);
    if (typeof it.text !== 'string' || !it.text.trim()) errs.push(`${i}: empty text`);
  });
  return errs;
}

// ---------------------------------------------------------------- the "Run it yourself" runner (browser and node)
// raw: [[set, items[]], ...]; scores in chunks so a page can show progress; returns { result, redteam } summaries.
export async function runAll({ D, raw, sets, redteamItems = null, redteam2Items = null, onProgress = () => {}, chunk = 200, pause = () => new Promise((r) => setTimeout(r, 0)) }) {
  const corpus = normaliseCorpus(raw);
  const total = corpus.length + (redteamItems ? redteamItems.length : 0) + (redteam2Items ? redteam2Items.length : 0);
  const rows = [];
  for (let i = 0; i < corpus.length; i += chunk) {
    for (const u of corpus.slice(i, i + chunk)) rows.push(scoreRow(u, D));
    onProgress(rows.length, total);
    await pause();
  }
  const result = summarize(rows, sets);
  const redteam = redteamItems ? evaluateRedTeam(D, redteamItems) : null;
  const redteam2 = redteam2Items ? evaluateRedTeam(D, redteam2Items) : null;
  onProgress(total, total);
  return { result, redteam, redteam2 };
}
// The red-team fields that must match public/redteam.json
const RT_KEYS = ['total', 'pass', 'smsChances', 'falseSms', 'alarmLines', 'falseAlarmCancels', 'helpLines', 'missedHelp', 'byLang', 'failures', 'confusion'];
export const sameRedTeam = (a, b) => JSON.stringify(canon(Object.fromEntries(RT_KEYS.map((k) => [k, a[k]])))) === JSON.stringify(canon(Object.fromEntries(RT_KEYS.map((k) => [k, b[k]]))));
