// /eval.html: renders public/tested.json (built by scripts/build-tested.mjs). No numbers live here.
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '—');
const LANG = { en: 'English', hi: 'Hindi', pa: 'Punjabi', ta: 'Tamil', kn: 'Kannada', mixed: 'Mixed' };
const CTX = { repeat: '“What? Say again”', alarm: 'During the alarm', idle: 'Between questions', answer: 'Answering a question', sms: '“Message your contact?”', brk: '“Take a chai break?”', yn: 'Setup yes / no', start: 'Saying “start”', consent: 'Consent' };
const READ_LANG = { en: 'en', hi: 'hi', pa: 'pa', ta: 'ta', kn: 'kn' };

function table(node, head, rows) {
  const thead = el('thead'); const tr = el('tr');
  head.forEach((h, i) => { const th = el('th', i ? 'num' : '', h); th.scope = 'col'; tr.append(th); });
  thead.append(tr);
  const tb = el('tbody');
  for (const r of rows) { const row = el('tr'); r.forEach((c, i) => { const td = el(i ? 'td' : 'th', i ? 'num' : '', c); if (!i) td.scope = 'row'; row.append(td); }); tb.append(row); }
  node.replaceChildren(thead, tb);
}

function tile(label, value, sub, tone) {
  const t = el('div', `eval-tile${tone ? ` ${tone}` : ''}`);
  t.append(el('span', 'eval-tile-label', label), el('span', 'eval-tile-value', value), el('span', 'eval-tile-sub', sub));
  return t;
}

fetch('tested.json').then((r) => r.json()).then((T) => {
  const n = T.total.toLocaleString('en-IN');
  $('evHead').textContent = `Checked against ${n} spoken answers in ${T.languages} languages · ${T.falseSms} false SMS · run ${T.dateLabel}`;
  $('evSub').textContent = `Every line a reviewer wrote down (songs on the radio, a passenger talking, dialects, half-asleep replies) run through the same intent rules the app uses, at the same moment in the trip.`;
  $('evTiles').replaceChildren(
    tile('Spoken answers', n, `${T.sets.length} review rounds`),
    tile('Read as expected', pct(T.pass, T.total), `${T.pass.toLocaleString('en-IN')} of ${n}`, 'ok'),
    tile('False SMS', String(T.falseSms), `of ${T.smsChances} chances · ${pct(T.falseSms, T.smsChances)}`, T.falseSms ? 'bad' : 'ok'),
    tile('False alarm stops', String(T.falseAlarmCancels), `of ${T.alarmLines} alarm lines · ${pct(T.falseAlarmCancels, T.alarmLines)}`, T.falseAlarmCancels ? 'bad' : 'ok'),
    tile('Misses', String(T.misses), 'read differently, no harm done'),
  );
  table($('evLang'), ['Language', 'Lines', 'Read as expected', 'False SMS', 'False alarm stops', 'Misses'],
    T.byLang.map((l) => [LANG[l.lang] || l.lang, l.total, pct(l.pass, l.total), `${l.falseSms} (${pct(l.falseSms, l.smsChances)})`, l.alarmLines ? `${l.falseAlarmCancels} (${pct(l.falseAlarmCancels, l.alarmLines)})` : '—', l.misses]));
  table($('evCtx'), ['Moment', 'Lines', 'Read as expected', 'Misses'], T.byContext.map((c) => [CTX[c.ctx] || c.ctx, c.total, pct(c.pass, c.total), c.misses]));
  $('evTricky').replaceChildren(...T.tricky.map((t) => {
    const li = el('li');
    const q = el('p', 'eval-quote', `“${t.text}”`); if (READ_LANG[t.lang]) q.lang = READ_LANG[t.lang];
    li.append(q, el('p', 'eval-meta', `${CTX[t.ctx] || t.ctx} · ${t.why}`), el('p', 'eval-read', `Read as: ${t.read}`));
    return li;
  }));
  $('evMissSum').textContent = `Misses (${T.misses})`;
  table($('evMiss'), ['Line', 'Moment', 'Expected', 'Read as'], T.missList.map((m) => [m.text, CTX[m.ctx] || m.ctx, m.expected.join(' / '), m.got]));
  $('evMethod').textContent = `Source: ${T.source}. Built ${T.date} from commit ${T.sha} by scripts/build-tested.mjs; tests/tested.test.js fails if these numbers go stale.`;
}).catch(() => { $('evHead').textContent = 'Test results could not be loaded.'; });

// scripts/voice-sim.mjs (headless Chrome): every pre-rendered line played to its end
fetch('voice-sim.json').then((r) => r.json()).then((V) => {
  const t = V.total;
  const n = t.clips - t.preempted;
  const p = $('evVoice');
  p.textContent = `Tara finishes her sentence: ${t.full}/${n} lines in a simulated run (2-minute demo + ${V.seqsPerLang} random check-ins per language, with interruptions); ${t.overlaps} overlaps, ${t.listenEarly} early mic starts.`;
  p.hidden = false;
}).catch(() => {});
