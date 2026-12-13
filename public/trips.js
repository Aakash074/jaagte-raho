// "My trips": the driver's own trip history, on this phone only. Self-contained so app.js
// needs just two calls: recordTrip() when a trip ends, openTrips() to show the screen.
// The numbers come from lib/analytics.js; the copy from lines.json "trips" (en fallback).

import { queueTrip } from './db-client.js';
import { summarizeTrip, saveTrip, loadTrips, aggregate, sampleWeek, F_MISSED } from './lib/analytics.js';
import { orientRoute, fill } from './lib/intent.js';

const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const storage = {
  getItem(k) { try { return localStorage.getItem(k); } catch { return null; } },
  setItem(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode: keep this session only */ } },
};

const st = { lines: null, routes: {}, session: [], sample: false, ended: null, opener: null, loading: null };

function load() {
  st.loading ||= Promise.all([fetch('lines.json').then((r) => r.json()), fetch('stops.json').then((r) => r.json())])
    .then(([l, s]) => { st.lines = l.trips || {}; st.fleet = l.fleetDrivers || []; st.routes = Object.fromEntries(s.routes.map((r) => [r.id, r])); })
    .catch(() => { st.lines = {}; });
  return st.loading;
}
const lang = () => (['en', 'hi', 'pa', 'ta', 'kn'].includes(document.documentElement.lang) ? document.documentElement.lang : 'en');
const T = (k) => st.lines?.[lang()]?.[k] ?? st.lines?.en?.[k] ?? k;

// ---------------------------------------------------------------- public hooks
export function recordTrip(trip, profile) {
  try {
    const s = summarizeTrip(trip, profile, { endedAt: Date.now() });
    if (!s) return null;
    st.session = [...st.session.filter((x) => x.id !== s.id), s];
    saveTrip(storage, s);
    queueTrip(s); // counts and times only, to his account in the background (never awaited)
    return s;
  } catch { return null; } // analytics must never break ending a trip
}

export async function openTrips({ ended = null } = {}) {
  st.ended = ended;
  st.opener = document.activeElement;
  await load();
  const el = ensureRoot();
  render();
  el.hidden = false;
  el.scrollTop = 0;
  el.querySelector('.trips-close')?.focus();
}

function closeTrips() {
  const el = $('trips');
  if (!el || el.hidden) return;
  el.hidden = true;
  st.ended = null;
  (st.opener && document.contains(st.opener) ? st.opener : $('tripsBtn'))?.focus?.();
}

// ---------------------------------------------------------------- DOM helpers
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k.startsWith('on')) el[k] = v; else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c);
  return el;
}
function s(tag, attrs = {}) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

function ensureRoot() {
  let el = $('trips');
  if (el) return el;
  el = h('aside', { id: 'trips', class: 'trips', hidden: true, 'aria-labelledby': 'tripsTitle', role: 'dialog' });
  document.body.append(el);
  return el;
}

// ---------------------------------------------------------------- formatting
const num = (x, d = 1) => (x == null ? '–' : Number(x).toFixed(d).replace(/\.0$/, ''));
const secs = (ms) => (ms == null ? '–' : `${(ms / 1000).toFixed(1)} ${T('s')}`);
const dur = (mins) => `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`;
const h12 = (x) => { const v = x % 12; return v === 0 ? 12 : v; };
function bandLabel(b) {
  const p = T('periods');
  const i = b.from < 5 ? 0 : b.from < 12 ? 1 : b.from < 17 ? 2 : b.from < 21 ? 3 : 0;
  return fill(T('bandFmt'), { a: h12(b.from), b: h12(b.to), p: Array.isArray(p) ? p[i] : '' });
}
const dayShort = (ms) => new Date(ms).toLocaleDateString(lang() === 'en' ? 'en-IN' : `${lang()}-IN`, { weekday: 'short', day: 'numeric' });
const dayLabel = (ms) => new Date(ms).toLocaleDateString(lang() === 'en' ? 'en-IN' : `${lang()}-IN`, { weekday: 'short', day: 'numeric', month: 'short' });
const roadOf = (route) => (/\((NH\s?\d+)\)/.exec(route || '') || [])[1]?.replace(/NH\s?/, 'NH ') || 'NH';
const alarmsN = (n) => (n === 1 ? T('alarmsOne') : fill(T('alarmsN'), { n }));
const routeShort = (route) => String(route || '').replace(/\s*\(.*\)/, '');

// ---------------------------------------------------------------- icons (inline SVG, 1.75 stroke, currentColor)
function icon(d, size = 20) {
  const el = s('svg', { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', class: 'ic', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  el.append(s('path', { d }));
  return el;
}
const IC_X = 'M6 6l12 12M18 6L6 18';
const IC_CHEV = 'M9 6l6 6-6 6';
const tag = (text) => h('span', { class: 'tag tag-warn', text });

// ---------------------------------------------------------------- render
function render() {
  const el = $('trips');
  const real = mergeReal();
  const canSample = real.length < 2;
  if (!canSample) st.sample = false;
  const list = st.sample ? sampleWeek(startOfToday()) : real;
  const a = aggregate(list, { routes: st.routes, orient: orientRoute });
  el.classList.toggle('is-sample', st.sample);
  el.lang = lang();
  const flag = st.sample ? T('sampleData') : null;
  // every card: eyebrow on the left, the SAMPLE DATA tag on the right when the data is not his
  const card = (cls, label, ...kids) => h('section', { class: `trips-card ${cls}` },
    label || flag ? h('div', { class: 'tc-head' }, label ? h('p', { class: 'tr-label', text: label }) : h('span'), flag ? tag(flag) : null) : null, ...kids);

  const head = h('div', { class: 'trips-head' },
    h('div', { class: 'th-text' }, h('p', { class: 'tr-label th-eyebrow', text: T('title') }), h('h2', { id: 'tripsTitle', text: st.sample ? T('weekTitle') : T('realTitle') })),
    h('div', { class: 'th-right' }, flag ? tag(flag) : null,
      h('button', { class: 'trips-close', type: 'button', 'aria-label': T('close'), onclick: closeTrips }, icon(IC_X))));

  const top = [];
  if (st.ended) top.push(endedPlate(st.ended));
  if (st.sample) top.push(h('p', { class: 'trips-foot', text: T('sampleFoot') }));
  if (canSample && (list.length || st.sample)) top.push(sampleSwitch());

  let body;
  if (!list.length) {
    body = h('div', { class: 'trips-grid' },
      card('trips-empty g-stats', null,
        h('h3', { class: 'te-title', text: T('emptyTitle') }),
        h('p', { class: 'te-body', text: T('emptyBody') }),
        h('div', { class: 'te-actions' },
          h('button', { class: 'primary te-demo', type: 'button', text: T('watchDemo'), onclick: () => { closeTrips(); $('demoDriverBtn')?.click(); } }),
          sampleSwitch())),
      fleet(card, 'g-fleet'));
  } else {
    body = h('div', { class: 'trips-grid' },
      stats(a, card), timeline(a, card), findings(a, card), more(a, card), fleet(card, 'g-fleet'));
  }
  el.replaceChildren(head, h('div', { class: 'trips-wrap' }, ...top, body));
}

function sampleSwitch() {
  const input = h('input', { type: 'checkbox', id: 'tripsSample', checked: st.sample || null, onchange: (e) => { st.sample = e.target.checked; render(); $('tripsSample')?.focus(); } });
  return h('label', { class: 'switch trips-switch' }, input, h('span', { text: T('sampleToggle') }));
}

function mergeReal() {
  const byId = new Map(loadTrips(storage).map((t) => [t.id, t]));
  for (const t of st.session) byId.set(t.id, t);
  return [...byId.values()].filter((t) => !t.sample).sort((x, y) => x.start - y.start);
}
function startOfToday() { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }

function plateTop(road, label) {
  const chev = icon(IC_CHEV, 14);
  return h('p', { class: 'nh-top' }, h('span', { class: 'nh-road', text: road }), chev, h('span', { class: 'nh-label', text: label }));
}

function endedPlate(t) {
  return h('div', { class: 'nh-sign trips-plate', role: 'group', 'aria-label': T('tripEnded') },
    plateTop(roadOf(t.route), T('tripEnded')),
    h('p', { class: 'nh-main' }, h('span', { class: 'nh-name', text: routeShort(t.route) || T('lastTrip') }), h('span', { class: 'nh-km', text: dur(t.mins) })),
    h('small', { class: 'nh-note', text: [t.demo ? T('demoTimers') : null, fill(T('checkinsN'), { n: t.pts.length }), alarmsN(t.alarms)].filter(Boolean).join(' · ') }));
}

// stat row: one panel, three cells split by hairlines
function stats(a, card) {
  const slower = a.slowerPct == null ? '' : Math.abs(a.slowerPct) < 5 ? T('sameAsStart') : a.slowerPct > 0 ? fill(T('slowerBy'), { p: a.slowerPct }) : fill(T('fasterBy'), { p: -a.slowerPct });
  const cell = (label, value, delta) => h('div', { class: 'ts-cell' },
    h('p', { class: 'ts-label', text: label }), h('p', { class: 'ts-value', text: value }), delta ? h('p', { class: 'ts-delta', text: delta }) : null);
  return card('trips-stats g-stats', null, h('div', { class: 'ts-row' },
    cell(T('answered'), fill(T('answeredOf'), { a: a.answered, n: a.checkins }), a.answeredPct == null ? null : `${a.answeredPct}%`),
    cell(T('medianTime'), secs(a.medianMs), [a.baselineMs ? fill(T('yourStart'), { b: secs(a.baselineMs) }) : null, slower].filter(Boolean).join(' · ')),
    cell(T('stopsTaken'), fill(T('stopsOf'), { a: a.breaks, n: Math.max(a.suggested, a.breaks) }), T('stopsSub'))));
}

// ---------------------------------------------------------------- night timeline (the hero chart)
const LVL_CLASS = { s: 'k-ok', a: 'k-warn', r: 'k-alarm' };
const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
// 22:00 of the night this trip belongs to; null for a trip mostly outside the night (a daytime demo run)
function nightStart(t) {
  if (!(t.nightMins >= t.mins * 0.5)) return null;
  const d = new Date(t.start);
  if (d.getHours() < 12) d.setDate(d.getDate() - 1);
  d.setHours(22, 0, 0, 0);
  return d.getTime();
}
// HTML, positioned in %, so ticks keep their 4 x 14 px shape at every width (an SVG stretched to fit would distort them)
const pct = (x) => `${(Math.max(0, Math.min(1, x)) * 100).toFixed(2)}%`;
function axis() {
  const x = (hAfter22) => hAfter22 / 8;
  return h('div', { class: 'tl-axis', 'aria-hidden': 'true' },
    h('div', { class: 'tl-axis-band', style: `left:${pct(x(4))};width:${pct(x(3))}` }, h('span', { text: T('nightBand') })),
    ...[0, 2, 4, 6, 8].map((k) => h('span', { class: `tl-tick-t${k === 0 ? ' first' : k === 8 ? ' last' : ''}`, style: `left:${pct(x(k))}`, text: `${String((22 + k) % 24).padStart(2, '0')}:00` })));
}
function row(t) {
  const n0 = nightStart(t);
  const from = n0 ?? t.start, span = n0 != null ? 8 * 3600_000 : Math.max(60_000, t.mins * 60_000, ...t.pts.map((p) => p[0] * 1000));
  const x = (ms) => (ms - from) / span;
  const inside = (v) => v >= 0 && v <= 1;
  const track = h('div', { class: 'tl-track', role: 'img',
    'aria-label': `${dayLabel(t.start)} · ${routeShort(t.route)} · ${fill(T('checkinsN'), { n: t.pts.length })} · ${alarmsN(t.alarms)}` });
  if (n0 != null) {
    track.append(h('i', { class: 'tl-band-r', style: `left:${pct(4 / 8)};width:${pct(3 / 8)}` }));
    for (const k of [2, 4, 6]) track.append(h('i', { class: 'tl-grid', style: `left:${pct(k / 8)}` }));
  }
  for (const sec of t.stops || []) {
    const v = x(t.start + sec * 1000);
    if (inside(v)) track.append(h('i', { class: 'tk k-stop', style: `left:${pct(v)}`, title: `${hhmm(t.start + sec * 1000)} · ${T('legStop')}` }));
  }
  for (const [sec, ms, score, lv, flags] of t.pts) {
    const at = t.start + sec * 1000, v = x(at);
    if (!inside(v)) continue;
    const missed = Boolean(flags & F_MISSED);
    const word = missed ? T('missedWord') : { s: T('legSteady'), a: T('legSlower'), r: T('legAlarm') }[lv];
    track.append(h('i', { class: `tk ${missed ? 'k-miss' : LVL_CLASS[lv] || 'k-ok'}`, style: `left:${pct(v)}`,
      title: [hhmm(at), ms != null ? `${T('reply')} ${secs(ms)}` : null, word, `${score}/100`].filter(Boolean).join(' · ') }));
  }
  return h('li', { class: 'tl-row' },
    h('div', { class: 'tl-date' }, h('span', { text: dayShort(t.start) }), n0 == null ? h('small', { text: `${hhmm(t.start)}–${hhmm(t.start + t.mins * 60_000)}${t.demo ? ` · ${T('demoTimers')}` : ''}` }) : null),
    track);
}
function timeline(a, card) {
  const swatch = (cls, label) => h('span', { class: 'tl-leg' }, h('i', { class: cls }), label);
  const rows = [...a.perTrip].slice(-7).reverse();
  const anyNight = rows.some((t) => nightStart(t) != null);
  return card('trips-timeline g-time', T('timeline'),
    h('p', { class: 'tl-legend' }, swatch('k-ok', T('legSteady')), swatch('k-warn', T('legSlower')), swatch('k-alarm', T('legAlarm')), swatch('k-stop', T('legStop'))),
    anyNight ? h('div', { class: 'tl-axis-row' }, h('span'), axis()) : null,
    h('ol', { class: 'tl-list' }, rows.map(row)));
}

// ---------------------------------------------------------------- findings
function findings(a, card) {
  const kids = [];
  if (a.riskyBand) {
    const rb = a.riskyBand;
    kids.push(h('p', { class: 'tf-head', text: bandLabel(rb) }),
      h('p', { class: 'tr-sub', text: [rb.ratio ? fill(T('riskyLine'), { x: num(rb.ratio, 1) }) : null, fill(T('riskyScore'), { s: rb.meanScore })].filter(Boolean).join(' · ') }),
      bandStrip(a.bands, rb));
  }
  const ss = a.slowStretch;
  const name = (stop) => (stop ? stop.name[lang()] || stop.name.en : T('start'));
  kids.push(ss
    ? h('div', { class: 'nh-sign trips-stretch' },
      plateTop((ss.road || 'NH').replace(/NH\s?/, 'NH '), T('stretchTitle')),
      h('p', { class: 'nh-main' }, h('span', { class: 'nh-name', text: `${name(ss.from)} – ${name(ss.to)}` }), h('span', { class: 'nh-km', text: `${num(ss.ratio, 1)}×` })),
      h('small', { class: 'nh-note', text: fill(T('stretchKm'), { a: ss.fromKm, b: ss.toKm }) }))
    : h('p', { class: 'tr-sub', text: T('stretchNone') }));
  return card('trips-findings g-find', T('riskyTitle'), ...kids);
}

// Answer time vs start, per 2-hour band. Only the slowest band is labelled and coloured.
function bandStrip(bands, risky) {
  const SW = 320, SH = 84, pad = 18, list = bands.filter((b) => b.ratio != null);
  if (!list.length) return null;
  const max = Math.max(2, ...list.map((b) => b.ratio));
  const bw = (SW - 8) / list.length;
  const svg = s('svg', { viewBox: `0 0 ${SW} ${SH}`, class: 'tf-strip', role: 'img', 'aria-label': list.map((b) => `${bandLabel(b)}: ${num(b.ratio, 1)}×`).join(', ') });
  list.forEach((b, i) => {
    const bh = Math.max(2, (b.ratio / max) * (SH - pad - 14));
    const x = 4 + i * bw, hot = b.from === risky.from;
    svg.append(s('rect', { x: x + 3, y: SH - pad - bh, width: bw - 6, height: bh, rx: 2, class: hot ? 'hot' : 'bar' }));
    const t = s('text', { x: x + bw / 2, y: SH - 4, 'text-anchor': 'middle', class: 'ax' }); t.textContent = `${String(b.from).padStart(2, '0')}`; svg.append(t);
    if (hot) { const v = s('text', { x: x + bw / 2, y: SH - pad - bh - 4, 'text-anchor': 'middle', class: 'val' }); v.textContent = `${num(b.ratio, 1)}×`; svg.append(v); }
  });
  svg.append(s('line', { x1: 2, x2: SW - 2, y1: SH - pad + 0.5, y2: SH - pad + 0.5, class: 'base' }));
  return svg;
}

// ---------------------------------------------------------------- more numbers: label left, value right
function more(a, card) {
  const r = (label, value, sub, cls = '') => h('div', { class: `tm-row ${cls}` }, h('span', { class: 'tm-label', text: label }), h('span', { class: 'tm-val' }, h('b', { text: value }), sub ? h('small', { text: sub }) : null));
  const totalCancel = a.cancelVoice + a.cancelButton;
  const streakText = a.streak === 0 ? T('streakZero') : a.streak === 1 ? T('streakOne') : fill(T('streak'), { n: a.streak });
  return card('trips-more g-more', T('more'),
    r(T('trips'), String(a.trips)),
    r(T('nightHours'), num(a.nightHours), fill(T('ofHours'), { h: num(a.hours) })),
    r(T('reasks'), num(a.reasksPerTrip)),
    r(T('alarms'), num(a.alarmsPerTrip)),
    r(T('cancelled'), totalCancel ? `${a.cancelVoice} ${T('byVoice')} · ${a.cancelButton} ${T('byButton')}` : T('noAlarms')),
    r(T('streakTitle'), String(a.streak), streakText, 'tm-streak'));
}

// ---------------------------------------------------------------- fleet view: text plus a labelled example
function fleet(card, area) {
  const ex = sampleWeek(startOfToday());
  const reds = (t) => t.pts.filter((p) => p[3] === 'r' || p[4] & F_MISSED).length;
  const pick = [ex[3], ex[1], ex[5]].map((t, i) => ({ t, n: i + 1, red: reds(t) })).sort((x, y) => y.red - x.red);
  const cols = T('fleetCols');
  const strip = (t) => {
    const n0 = nightStart(t) ?? t.start;
    const svg = s('svg', { viewBox: '0 0 160 14', class: 'tfl-strip', 'aria-hidden': 'true', preserveAspectRatio: 'none' });
    svg.append(s('rect', { x: 80, y: 0, width: 60, height: 14, class: 'tl-band' }));
    svg.append(s('line', { x1: 0, x2: 160, y1: 13.5, y2: 13.5, class: 'tl-base' }));
    for (const [sec, , , lv, fl] of t.pts) if (lv === 'r' || fl & F_MISSED) {
      const x = ((t.start + sec * 1000 - n0) / (8 * 3600_000)) * 160;
      svg.append(s('rect', { x: x - 1.5, y: 1, width: 3, height: 12, rx: 1.5, class: 'k-alarm' }));
    }
    return svg;
  };
  const items = T('fleetItems');
  return h('section', { class: `trips-card trips-fleet ${area}` },
    h('div', { class: 'tc-head' }, h('h3', { class: 'tfl-title', text: T('fleetTitle') }), tag(T('example'))),
    h('p', { class: 'tfl-sub', text: T('fleetSub') }),
    h('p', { class: 'tfl-body', text: T('fleetBody2') }),
    h('table', { class: 'tfl-table' },
      h('thead', {}, h('tr', {}, ...(Array.isArray(cols) ? cols : []).map((c) => h('th', { scope: 'col', text: c })), h('th', { class: 'tfl-strip-h' }, h('span', { class: 'sr-only', text: T('nightBand') })))),
      h('tbody', {}, pick.map(({ t, n, red }) => h('tr', {},
        h('td', { text: st.fleet?.[n] || fill(T('truck'), { n }) }),
        h('td', { text: new Date(t.start).toLocaleDateString(lang() === 'en' ? 'en-IN' : `${lang()}-IN`, { weekday: 'short' }) }),
        h('td', { class: 'num', text: String(red) }),
        h('td', { class: 'num', text: num(t.mins / 60) }),
        h('td', { class: 'tfl-strip-c' }, strip(t)))))),
    h('p', { class: 'tfl-consent', text: T('fleetConsent') }),
    h('button', { id: 'fleetSignInBtn', class: 'link-btn', type: 'button', text: T('fleetLogin'), onclick: () => { closeTrips(); window.dispatchEvent(new CustomEvent('jr:signin')); } }),
    h('p', { class: 'tfl-price', text: T('fleetPrice') }),
    h('details', { class: 'tfl-how' },
      h('summary', { class: 'tfl-how-btn', text: T('howSharing') }),
      h('p', { text: T('fleetBody') }),
      h('ul', { class: 'tfl-list' }, (Array.isArray(items) ? items : []).map((x) => h('li', { text: x }))),
      h('p', { class: 'tfl-never', text: T('fleetNever') })));
}

// ---------------------------------------------------------------- wiring (no app.js changes needed)
function labelButton() { const b = $('tripsBtn'); if (b && st.lines) b.textContent = T('open'); }
function wire() {
  const b = $('tripsBtn');
  if (b) b.onclick = () => openTrips();
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('trips') && !$('trips').hidden) { e.stopPropagation(); closeTrips(); } }, true);
  // language changes (header select or start-screen buttons) re-label the button and the open screen
  new MutationObserver(() => { labelButton(); if ($('trips') && !$('trips').hidden) render(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  load().then(labelButton);
  if (new URLSearchParams(location.search).get('trips') === '1') openTrips(); // direct link for review screenshots
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
