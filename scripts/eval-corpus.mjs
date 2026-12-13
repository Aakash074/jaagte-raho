// Runs the spoken-utterance corpora (tests/utterances-r5..r8, finale, kn .json) through lib/intent.js exactly as
// app.js does in each context, and counts the results. Used by scripts/build-tested.mjs (writes
// public/tested.json) and by tests/tested.test.js (checks the committed numbers are current).
import { readFileSync, existsSync } from 'node:fs';
import * as I from '../public/lib/intent.js';
import { parseVoiceCommand } from '../public/lib/voicecmd.js';

const { matchIntent, alarmDecision, parseYesNo, parseConfirm, saysNotOk } = I;

const root = new URL('../', import.meta.url);
const json = (p) => JSON.parse(readFileSync(new URL(p, root)));
// utterances-finale.json (finale lane) is counted automatically once it is in tests/
// utterances-kn.json: the Kannada lane (script and romanised), every guardrail plus near-misses
export const SETS = ['r5', 'r6', 'r7', 'r8', 'finale', 'kn'].filter((s) => existsSync(new URL(`tests/utterances-${s}.json`, root)));
const HMM = new Set(['hmm', 'hm', 'hmmm', 'हम्म', 'ஹான்']);

// Each corpus spelled contexts and expectations a little differently; normalise to one shape.
const CTX = { 'confirm-sms': 'sms', 'confirm-break': 'brk', yesno: 'yn' };
const normExp = (e) => (Array.isArray(e) ? e : [e]).map((x) => (x == null || x === 'unsure-null' || x === 'null' || x === 'unsure' ? 'none' : String(x)));
const ALIAS = { offer: 'notok', sleepy: 'notok', keep: 'none', start: 'start' };
const normGot = (x) => (x == null ? 'none' : ALIAS[x] || String(x));

export function loadCorpus() {
  const out = [];
  for (const set of SETS) {
    for (const u of json(`tests/utterances-${set}.json`)) {
      const ctx = CTX[u.ctx] || u.ctx;
      let expect = normExp(u.expected ?? u.expect).map((x) => ALIAS[x] || x);
      // r5 modelled a check-in answer as "no command" (none) and had no not-ok reading: in the app, no command
      // means the answer is scored ('answer'), and a sleepy answer offers the break ('notok' ~ 'break')
      if (ctx === 'answer') expect = [...new Set(expect.flatMap((x) => (x === 'none' ? ['none', 'answer'] : x === 'break' ? ['break', 'notok'] : [x])))];
      if (!SUPPORTED().has(ctx)) continue; // e.g. 'repeat' before isRepeatRequest exists in intent.js
      out.push({ set, id: u.id, ctx, lang: u.lang, text: u.text, expect, note: u.note || null });
    }
  }
  return out;
}

const SUPPORTED = () => new Set(['alarm', 'idle', 'answer', 'start', 'sms', 'brk', 'consent', 'yn', 'command', ...(I.isRepeatRequest ? ['repeat'] : [])]);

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

export function evaluate(D, corpus = loadCorpus()) {
  const rows = corpus.map((u) => { const got = readUtterance(u, D); return { ...u, got, pass: u.expect.includes(got) }; });
  const falseSms = (r) => !r.pass && ((r.ctx === 'alarm' && r.got === 'help') || (r.ctx === 'sms' && r.got === 'yes'));
  const falseCancel = (r) => !r.pass && r.ctx === 'alarm' && r.got === 'cancel';
  const tally = (xs) => {
    const alarm = xs.filter((r) => r.ctx === 'alarm');
    const smsChances = xs.filter((r) => r.ctx === 'sms' || r.ctx === 'alarm');
    return {
      total: xs.length, pass: xs.filter((r) => r.pass).length,
      falseSms: xs.filter(falseSms).length, smsChances: smsChances.length,
      falseAlarmCancels: xs.filter(falseCancel).length, alarmLines: alarm.length,
      misses: xs.filter((r) => !r.pass && !falseSms(r) && !falseCancel(r)).length,
    };
  };
  const langs = [...new Set(rows.map((r) => baseLang(r.lang)))];
  const realLangs = langs.filter((l) => ['en', 'hi', 'pa', 'ta', 'kn'].includes(l));
  const byLang = ['en', 'hi', 'pa', 'ta', 'kn', 'mixed'].filter((l) => langs.includes(l)).map((l) => ({ lang: l, ...tally(rows.filter((r) => baseLang(r.lang) === l)) }));
  const byContext = [...new Set(rows.map((r) => r.ctx))].map((c) => ({ ctx: c, ...tally(rows.filter((r) => r.ctx === c)) }));
  // Tricky lines: reviewer-noted traps that the app reads correctly.
  // one per kind of trap the reviewers wrote down: a radio song, a passenger, a dialect, romanised Tamil, romanised Kannada, a sleep word used innocently
  const TRAPS = [/radio song/i, /passenger asks/i, /Haryanvi/i, /Tamil in Latin/i, /Kannada in Latin/i, /sleep does not/i];
  const tricky = TRAPS.map((re) => rows.find((x) => x.note && x.pass && re.test(x.note))).filter(Boolean)
    .map((r) => ({ text: r.text, lang: baseLang(r.lang), ctx: r.ctx, why: r.note, read: described(r.ctx, r.got) }));
  const misses = rows.filter((r) => !r.pass).map((r) => ({ set: r.set, id: r.id, ctx: r.ctx, lang: baseLang(r.lang), text: r.text, expected: r.expect, got: r.got }));
  return { ...tally(rows), languages: realLangs.length, languageList: realLangs, sets: SETS, byLang, byContext, tricky, missList: misses };
}
