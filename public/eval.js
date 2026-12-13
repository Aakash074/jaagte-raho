// /eval.html: renders public/tested.json and public/redteam.json (built by scripts/build-tested.mjs; no numbers live
// here), and "Run it yourself": the same harness (eval-harness.js -> lib/intent.js) re-run in this browser.
import { runAll, sameResult, sameRedTeam, zeroEventPhrase, wilson, pct1, CATEGORIES, SET_NAMES } from './eval-harness.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '—');
const n = (x) => Number(x).toLocaleString('en-IN');
const LANG = { all: 'All', en: 'English', hi: 'Hindi', pa: 'Punjabi', ta: 'Tamil', kn: 'Kannada', mixed: 'Mixed' };
const CTX = { repeat: '“What? Say again”', alarm: 'During the alarm', idle: 'Between questions', answer: 'Answering a question', sms: '“Message your contact?”', brk: '“Take a chai break?”', yn: 'Setup yes / no', start: 'Saying “start”', consent: 'Consent', command: 'Voice command' };
const SIT = { checkin: 'Answering a question', alarm: 'During the alarm', driving: 'Between questions', 'sms-confirm': '“Message your contact?”' };
const CAT_LABEL = { OK: 'OK', 'not-OK': 'Not OK', help: 'Help', 'stop-alarm': 'Stop alarm', 'no-answer': 'No answer', command: 'Command' };
const READ_LANG = { en: 'en', hi: 'hi', pa: 'pa', ta: 'ta', kn: 'kn' };
const wilsonText = (k, total) => { const w = wilson(k, total); return `${pct1(w.lo)} to ${pct1(w.hi)}`; };

function table(node, head, rows, { cellClass = null } = {}) {
  const thead = el('thead'); const tr = el('tr');
  head.forEach((h, i) => { const th = el('th', i ? 'num' : '', h); th.scope = 'col'; tr.append(th); });
  thead.append(tr);
  const tb = el('tbody');
  rows.forEach((r, ri) => {
    const row = el('tr');
    r.forEach((c, i) => {
      const td = c instanceof Node ? (() => { const x = el(i ? 'td' : 'th'); x.append(c); return x; })() : el(i ? 'td' : 'th', i ? 'num' : '', c);
      if (!i) td.scope = 'row';
      const extra = cellClass?.(ri, i, c); if (extra) td.classList.add(...extra.split(' '));
      row.append(td);
    });
    tb.append(row);
  });
  node.replaceChildren(thead, tb);
  node.hidden = false;
}
// a plain text table whose first column is the quoted line (in its own language)
function lineCell(text, lang) { const s = el('span', null, text); if (READ_LANG[lang]) s.lang = READ_LANG[lang]; return s; }

function tile(label, value, sub, tone) {
  const t = el('div', `eval-tile${tone ? ` ${tone}` : ''}`);
  t.append(el('span', 'eval-tile-label', label), el('span', 'eval-tile-value', value), el('span', 'eval-tile-sub', sub));
  return t;
}

const get = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); });
const tested = get('tested.json');
const redteam = get('redteam.json').catch(() => null);
const redteam2 = get('redteam-2.json').catch(() => null);

function renderTested(T) {
  const total = n(T.total);
  $('evHead').textContent = `${total} spoken lines in ${T.languages} languages, run through the app's own rules`;
  $('evSub').textContent = 'Reviewers wrote each line the way a speech recogniser would hear it (radio songs, a passenger talking, dialects, half-asleep replies) together with what the app should do. Each one is run through the same intent rules the app uses, at the same moment in the trip.';
  $('evTiles').replaceChildren(
    tile('Read as expected', `${n(T.pass)} / ${total}`, pct(T.pass, T.total), 'ok'),
    tile(`False SMS in our ${n(T.total)}-phrase suite`, `${T.falseSms} / ${n(T.smsChances)}`, T.falseSms ? `95% interval ${wilsonText(T.falseSms, T.smsChances)}` : `95% upper bound: ${zeroEventPhrase(T.smsChances)}`, T.falseSms ? 'bad' : 'ok'),
    tile(`False alarm stops in our ${n(T.total)}-phrase suite`, `${T.falseAlarmCancels} / ${n(T.alarmLines)}`, T.falseAlarmCancels ? `95% interval ${wilsonText(T.falseAlarmCancels, T.alarmLines)}` : `95% upper bound: ${zeroEventPhrase(T.alarmLines)}`, T.falseAlarmCancels ? 'bad' : 'ok'),
    tile('Misses', `${T.misses} / ${total}`, `${pct(T.misses, T.total)} · 95% interval ${wilsonText(T.misses, T.total)} (Wilson)`),
  );
  $('evStatsNote').textContent = 'A false SMS chance is a line heard during the alarm or at “message your contact?”. With zero events in N chances, the 95% upper bound on the rate is 3/N (the rule of three). These lines were written by reviewers, not taken from real drives, so the bounds describe lines like these, not every road.';
  table($('evLang'), ['Language', 'Lines', 'Read as expected', 'False SMS', 'False alarm stops', 'Misses'],
    T.byLang.map((l) => [LANG[l.lang] || l.lang, n(l.total), pct(l.pass, l.total), `${l.falseSms} / ${n(l.smsChances)}`, l.alarmLines ? `${l.falseAlarmCancels} / ${n(l.alarmLines)}` : '—', l.misses]));
  $('evTricky').replaceChildren(...T.tricky.map((t) => {
    const li = el('li');
    const q = el('p', 'eval-quote', `“${t.text}”`); if (READ_LANG[t.lang]) q.lang = READ_LANG[t.lang];
    li.append(q, el('p', 'eval-meta', `${CTX[t.ctx] || t.ctx} · ${t.why}`), el('p', 'eval-read', `Read as: ${t.read}`));
    return li;
  }));
  $('evMissSum').textContent = `Misses (${T.misses})`;
  table($('evMiss'), ['Line', 'Moment', 'Expected', 'Read as'], T.missList.map((m) => [lineCell(m.text, m.lang), CTX[m.ctx] || m.ctx, m.expected.join(' / '), m.got]));
  $('evMethod').textContent = `Method: each line is a transcript with the expected decision; public/eval-harness.js calls public/lib/intent.js the way app.js does at that moment, and counts. Runs on every push (npm test). Built ${T.date} from commit ${T.sha} by scripts/build-tested.mjs (npm run eval).`;
  $('runBtn').textContent = `Run all ${total} lines on this device`;
}

const BLIND = 'Written by fresh reviewers who never saw the code, the word lists or the corpora: only the product description and the six decisions. Negation, code-mixing, slang, sarcasm, laughter, radio and film songs, a bystander talking, injury and help phrasing, mumbled replies and dialects.';
let SET1_FIXED = false; // set from blind set 1: its false SMS are all gone today
function renderRedTeam(R, k) {
  const id = (x) => $(`rt${k}${x}`);
  if (!R) { $(`redteam${k}`).hidden = true; return; }
  const F = R.firstRun;
  if (k === 1 && F) {
    const fixed = R.falseSms === 0;
    id('Head').textContent = `Blind set 1: ${F.falseSms} false SMS in ${F.smsChances} → ${fixed ? 'fixed' : `${R.falseSms} still`}`;
    id('Sub').textContent = `${BLIND} First run at commit ${F.sha}: ${F.pass}/${F.total} correct, ${F.falseSms} false SMS in ${F.smsChances} chances, missed help ${F.missedHelp}/${F.helpLines}. These lines then guided fixes, so this set is no longer blind. Today: ${R.pass}/${R.total} correct, false SMS ${R.falseSms}/${R.smsChances}, missed help ${R.missedHelp}/${R.helpLines}, false alarm stops ${R.falseAlarmCancels}/${R.alarmLines}.`;
  } else {
    id('Head').textContent = `Blind set 2 (${SET1_FIXED ? 'new reviewers, never seen by the fixers; run on the fixed build' : 'new reviewers, new lines'}): ${R.pass}/${R.total}, false SMS ${R.falseSms}/${R.smsChances}`;
    id('Sub').textContent = `${BLIND} New reviewers, new lines, never seen by anyone fixing the app; run unchanged. Missed help: ${R.missedHelp}/${R.helpLines}. False alarm stops: ${R.falseAlarmCancels}/${R.alarmLines}${R.falseAlarmCancels ? '' : ` (95% upper bound: ${zeroEventPhrase(R.alarmLines)})`}. ${R.falseSms ? `False SMS: 95% interval ${wilsonText(R.falseSms, R.smsChances)}.` : `False SMS: 95% upper bound ${zeroEventPhrase(R.smsChances)}.`} Correct: ${pct(R.pass, R.total)}, 95% interval ${wilsonText(R.pass, R.total)}.`;
  }
  table(id('Lang'), ['Language', 'Lines', 'Correct', 'False SMS', 'Missed help', 'False alarm stops'],
    R.byLang.map((l) => [LANG[l.lang], l.total, `${l.pass} (${pct(l.pass, l.total)})`, `${l.falseSms} / ${l.smsChances}`, `${l.missedHelp} / ${l.helpLines}`, `${l.falseAlarmCancels} / ${l.alarmLines}`]));
  const serious = R.failures.filter((f) => f.severity === 'false SMS' || f.severity === 'missed help');
  const other = R.failures.filter((f) => !serious.includes(f));
  id('SeriousH').textContent = serious.length ? `Failures that matter most: ${serious.length} (false SMS first, then missed help)` : 'Failures that matter most: none (no false SMS, no missed help)';
  const list = (node, fs) => node.replaceChildren(...fs.map((f) => {
    const li = el('li', 'ev-fail');
    const q = el('p', 'ev-fail-line', `“${f.text}”`); if (READ_LANG[f.lang]) q.lang = READ_LANG[f.lang];
    const meta = el('p', 'eval-meta', `${LANG[f.lang]} · ${SIT[f.situation]} · expected ${CAT_LABEL[f.expected]}, app decided ${CAT_LABEL[f.got]}`);
    li.append(el('span', `ev-sev ${f.severity === 'false SMS' ? 'bad' : f.severity === 'missed help' ? 'warn' : ''}`, f.severity), q, meta);
    return li;
  }));
  list(id('Serious'), serious.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'false SMS' ? -1 : 1)));
  id('OtherSum').textContent = `Other failures (${other.length}): no SMS sent, no alarm stopped`;
  list(id('Other'), other);
}

// ---------------------------------------------------------------- confusion table
let CM = { set: 'corpus', lang: 'all' };
function renderConfusion(T, R, R2) {
  const data = { corpus: T.confusion, redteam2: R2?.confusion, redteam: R?.confusion };
  const setBtns = [['corpus', 'Reviewer suite'], ...(R2 ? [['redteam2', 'Blind set 2']] : []), ...(R ? [['redteam', 'Blind set 1']] : [])];
  const seg = (node, items, key) => node.replaceChildren(...items.map(([v, label]) => {
    const b = el('button', null, label); b.type = 'button'; b.setAttribute('aria-pressed', String(CM[key] === v));
    b.onclick = () => { CM[key] = v; if (key === 'set' && !data[v].matrix[CM.lang]) CM.lang = 'all'; renderConfusion(T, R, R2); };
    return b;
  }));
  seg($('cmSet'), setBtns, 'set');
  const cm = data[CM.set];
  seg($('cmLang'), ['all', 'en', 'hi', 'pa', 'ta', 'kn', 'mixed'].filter((l) => cm.matrix[l]).map((l) => [l, LANG[l]]), 'lang');
  const m = cm.matrix[CM.lang];
  const cats = CATEGORIES.filter((c) => CATEGORIES.some((d) => m[c][d] || m[d][c]));
  table($('cmTable'), ['Expected ↓ · App decided →', ...cats.map((c) => CAT_LABEL[c]), 'Correct'],
    cats.map((c) => { const row = cats.map((d) => m[c][d]); const tot = CATEGORIES.reduce((s, d) => s + m[c][d], 0); return [CAT_LABEL[c], ...row.map(String), `${m[c][c]}/${tot}`]; }),
    { cellClass: (ri, ci, v) => (ci === 0 || ci > cats.length ? null : ci - 1 === ri ? 'diag' : v === '0' ? 'zero' : 'off') });
  const yn = cm.yesNo?.[CM.lang];
  $('cmFoot').textContent = CM.set === 'corpus'
    ? `At “message your contact?”, yes counts as Help and no as OK. Commands include “start”. ${yn ? `Not in the table: ${yn.total} answers to other yes/no questions (take a break, consent, setup), ${yn.pass} read as expected.` : ''}`
    : 'Two readings count as correct because the app does the same thing: during the alarm, No answer read as Not OK (the alarm keeps ringing); at “message your contact?”, No answer read as a no (nothing is sent).';
}

// ---------------------------------------------------------------- noise + voice (absolute numbers, synthetic)
get('noise-eval.json').then((N) => {
  table($('noiseTable'), ['Speech-to-noise ratio', 'Replies', 'Heard', 'Heard %', 'Start found within (median)'],
    N.bySnr.map((r) => [`${r.snrDb} dB`, r.trials, Math.round((r.detectionRate * r.trials) / 100), `${r.detectionRate}%`, `${r.onsetErrorMs.median} ms`]));
  $('noiseFoot').textContent = `Synthetic: ${N.utterances} text-to-speech replies mixed with generated ${N.noises.join(', ')} (${N.seeds} seeds each), through the app's listening chain. Not recordings from a truck cab; levels are relative, not calibrated. Built by ${N.script}.`;
}).catch(() => { $('noiseFoot').textContent = 'Noise results could not be loaded.'; });

get('voice-sim.json').then((V) => {
  const t = V.total;
  const p = $('evVoice');
  p.replaceChildren('Tara finishes her sentence: ', el('b', null, `${t.full}/${t.clips - t.preempted}`), ` lines in a simulated run (the 2-minute demo plus ${V.seqsPerLang} random check-ins per language, headless Chrome). ${t.preempted} more were cut on purpose by an urgent line such as the alarm; ${t.overlaps} overlaps.`);
  p.hidden = false;
}).catch(() => {});

// ---------------------------------------------------------------- run it yourself
async function runHere(T, R, R2) {
  const btn = $('runBtn'); btn.disabled = true;
  const bar = $('runBar'), fill = $('runFill'), status = $('runStatus');
  bar.hidden = false; status.textContent = 'Loading the lines…';
  try {
    const sets = T.sets || SET_NAMES;
    const [D, items, items2, ...data] = await Promise.all([get('lines.json'), get('eval-data/redteam-blind.json').catch(() => null), get('eval-data/redteam-blind-2.json').catch(() => null), ...sets.map((s) => get(`eval-data/utterances-${s}.json`))]);
    const raw = sets.map((s, i) => [s, data[i]]);
    const t0 = performance.now();
    const { result, redteam: rt, redteam2: rt2 } = await runAll({ D, raw, sets, redteamItems: items, redteam2Items: R2 ? items2 : null, onProgress: (done, total) => { fill.style.width = `${(done / total) * 100}%`; status.textContent = `Running… ${n(done)} of ${n(total)} lines`; } });
    const ms = Math.round(performance.now() - t0);
    const same = sameResult(result, T);
    const sameRt = (!R || !rt || sameRedTeam(rt, R)) && (!R2 || !rt2 || sameRedTeam(rt2, R2));
    status.replaceChildren(
      el('span', same && sameRt ? 'ev-ok' : 'ev-bad', same && sameRt ? '✓ Matches the published results' : '✗ Differs from the published results'),
      ` · ${n(result.total)}${rt ? ` + ${rt.total + (rt2 ? rt2.total : 0)} blind red-team` : ''} lines in ${(ms / 1000).toFixed(1)} s on this device · commit ${T.sha}`,
    );
    table($('runTable'), ['Language', 'Lines', 'As expected', 'False SMS'],
      [...result.byLang.map((l) => [LANG[l.lang], n(l.total), n(l.pass), `${l.falseSms} / ${n(l.smsChances)}`]),
        ['All', n(result.total), n(result.pass), `${result.falseSms} / ${n(result.smsChances)}`],
        ...(rt2 ? [['Blind set 2', rt2.total, rt2.pass, `${rt2.falseSms} / ${rt2.smsChances}`]] : []),
        ...(rt ? [['Blind set 1', rt.total, rt.pass, `${rt.falseSms} / ${rt.smsChances}`]] : [])]);
    $('runTable').parentNode.append(Object.assign($('runAlarm') || el('p', 'eval-foot'), { id: 'runAlarm', textContent: `False alarm stops: ${result.falseAlarmCancels} / ${n(result.alarmLines)} (blind sets: ${rt ? `${rt.falseAlarmCancels} / ${rt.alarmLines}` : '—'}${rt2 ? `, ${rt2.falseAlarmCancels} / ${rt2.alarmLines}` : ''}).` }));
  } catch (e) {
    status.replaceChildren(el('span', 'ev-bad', 'Could not run here: '), String(e.message || e));
  } finally { btn.disabled = false; }
}

Promise.all([tested, redteam, redteam2]).then(([T, R, R2]) => {
  renderTested(T); SET1_FIXED = Boolean(R?.firstRun && R.falseSms === 0); renderRedTeam(R2, 2); renderRedTeam(R, 1); renderConfusion(T, R, R2);
  $('runBtn').onclick = () => runHere(T, R, R2);
  if (location.hash === '#run') $('run').scrollIntoView();
}).catch(() => { $('evHead').textContent = 'Test results could not be loaded.'; });
