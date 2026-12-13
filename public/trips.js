// "My trips": the driver's own trip history, on this phone only. Self-contained so app.js
// needs just two calls: recordTrip() when a trip ends, openTrips() to show the screen.
// The numbers come from lib/analytics.js; the copy from lines.json "trips" (en fallback).

import { summarizeTrip, saveTrip, loadTrips, aggregate, sampleWeek, F_CAL, F_MISSED } from './lib/analytics.js';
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
    .then(([l, s]) => { st.lines = l.trips || {}; st.routes = Object.fromEntries(s.routes.map((r) => [r.id, r])); })
    .catch(() => { st.lines = {}; });
  return st.loading;
}
const lang = () => (['en', 'hi', 'pa', 'ta'].includes(document.documentElement.lang) ? document.documentElement.lang : 'en');
const T = (k) => st.lines?.[lang()]?.[k] ?? st.lines?.en?.[k] ?? k;

// ---------------------------------------------------------------- public hooks
export function recordTrip(trip, profile) {
  try {
    const s = summarizeTrip(trip, profile, { endedAt: Date.now() });
    if (!s) return null;
    st.session = [...st.session.filter((x) => x.id !== s.id), s];
    saveTrip(storage, s);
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
const dayLabel = (ms) => new Date(ms).toLocaleDateString(lang() === 'en' ? 'en-IN' : `${lang()}-IN`, { weekday: 'short', day: 'numeric', month: 'short' });
const roadOf = (route) => (/\((NH\s?\d+)\)/.exec(route || '') || [])[1]?.replace(/NH\s?/, 'NH ') || 'NH';
const alarmsN = (n) => (n === 1 ? T('alarmsOne') : fill(T('alarmsN'), { n }));
const routeShort = (route) => String(route || '').replace(/\s*\(.*\)/, '');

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
  const flag = st.sample ? T('sampleLabel') : null;
  const sec = (cls, ...kids) => h('section', { class: `trips-card ${cls}`, 'data-sample': flag }, ...kids);

  const head = h('div', { class: 'trips-head' },
    h('h2', { id: 'tripsTitle', text: T('title') }),
    h('button', { class: 'secondary close-btn trips-close', type: 'button', 'aria-label': T('close'), onclick: closeTrips },
      h('span', { class: 'close-word', text: T('close') }), h('span', { class: 'close-x', 'aria-hidden': 'true', text: '✕' })));

  const top = [];
  if (st.ended) top.push(endedPlate(st.ended));
  if (canSample) {
    const input = h('input', { type: 'checkbox', id: 'tripsSample', checked: st.sample || null, onchange: (e) => { st.sample = e.target.checked; render(); } });
    top.push(h('div', { class: 'trips-toggle' },
      h('label', { class: 'switch' }, input, h('span', { text: T('sampleToggle') })),
      h('p', { class: 'fine', text: T('needTwo') })));
  }
  if (st.sample) top.push(h('p', { class: 'trips-flag', role: 'note' }, h('b', { text: T('sampleLabel') }), h('span', { text: T('sampleNote') })));

  const body = [];
  if (!list.length) body.push(h('div', { class: 'trips-col' }, sec('trips-empty', h('p', { text: T('empty') })), fleet(sec)));
  else {
    body.push(h('div', { class: 'trips-col' }, readouts(a, sec), findings(a, sec)));
    body.push(h('div', { class: 'trips-col' }, timeline(a, sec), fleet(sec)));
  }
  el.replaceChildren(head, h('div', { class: 'trips-wrap' }, ...top, h('div', { class: 'trips-grid' }, ...body)));
}

function mergeReal() {
  const byId = new Map(loadTrips(storage).map((t) => [t.id, t]));
  for (const t of st.session) byId.set(t.id, t);
  return [...byId.values()].filter((t) => !t.sample).sort((x, y) => x.start - y.start);
}
function startOfToday() { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }

function endedPlate(t) {
  return h('div', { class: 'nh-sign trips-plate', 'aria-label': T('tripEnded') },
    h('p', { class: 'nh-top' }, h('span', { class: 'nh-road', text: roadOf(t.route) }), h('span', { 'aria-hidden': 'true', text: '▸' }), h('span', { class: 'nh-label', text: T('tripEnded') })),
    h('p', { class: 'nh-main' }, h('span', { class: 'nh-name', text: routeShort(t.route) || T('lastTrip') }), h('span', { class: 'nh-km', text: dur(t.mins) })),
    h('small', { class: 'nh-note', text: [t.demo ? T('demoTimers') : null, fill(T('checkinsN'), { n: t.pts.length }), alarmsN(t.alarms)].filter(Boolean).join(' · ') }));
}

function cell(label, value, sub, extra) {
  return h('div', { class: 'tr-cell' },
    h('p', { class: 'tr-label', text: label }),
    h('p', { class: 'tr-value' }, value),
    sub ? h('p', { class: 'tr-sub', text: sub }) : null, extra || null);
}

function readouts(a, sec) {
  const slower = a.slowerPct == null ? '' : Math.abs(a.slowerPct) < 5 ? T('sameAsStart') : a.slowerPct > 0 ? fill(T('slowerBy'), { p: a.slowerPct }) : fill(T('fasterBy'), { p: -a.slowerPct });
  // median vs start: one track, a tick at the start-of-trip time, the bar to the median
  let cmp = null;
  if (a.medianMs != null && a.baselineMs) {
    const max = Math.max(a.medianMs, a.baselineMs) * 1.25;
    cmp = h('div', { class: 'tr-cmp', 'aria-hidden': 'true' }, h('b', { style: `width:${(a.medianMs / max) * 100}%` }), h('i', { style: `left:${(a.baselineMs / max) * 100}%` }));
  }
  const totalCancel = a.cancelVoice + a.cancelButton;
  const split = totalCancel
    ? h('div', { class: 'tr-split', 'aria-hidden': 'true' }, h('b', { style: `flex:${a.cancelVoice}` }), h('i', { style: `flex:${a.cancelButton}` }))
    : null;
  const streakText = a.streak === 0 ? T('streakZero') : a.streak === 1 ? T('streakOne') : fill(T('streak'), { n: a.streak });
  return sec('trips-readouts',
    h('div', { class: 'tr-grid' },
      cell(T('trips'), String(a.trips)),
      cell(T('nightHours'), num(a.nightHours), fill(T('ofHours'), { h: num(a.hours) })),
      cell(T('answered'), a.answeredPct == null ? '–' : `${a.answeredPct}%`, fill(T('answeredOf'), { a: a.answered, n: a.checkins })),
      cell(T('medianTime'), secs(a.medianMs), [a.baselineMs ? fill(T('vsStart'), { b: secs(a.baselineMs) }) : null, slower].filter(Boolean).join(' · '), cmp),
      cell(T('reasks'), num(a.reasksPerTrip)),
      cell(T('alarms'), num(a.alarmsPerTrip)),
      h('div', { class: 'tr-cell tr-wide' },
        h('p', { class: 'tr-label', text: T('cancelled') }),
        totalCancel
          ? h('p', { class: 'tr-pair' }, h('span', { class: 'tr-voice' }, h('strong', { text: String(a.cancelVoice) }), ' ', T('byVoice')), h('span', { class: 'tr-button' }, h('strong', { text: String(a.cancelButton) }), ' ', T('byButton')))
          : h('p', { class: 'tr-sub', text: T('noAlarms') }),
        split),
      h('div', { class: 'tr-cell tr-wide tr-streak' },
        h('p', { class: 'tr-label', text: T('streakTitle') }),
        h('p', { class: 'tr-streak-line' }, h('span', { class: 'tr-streak-n', text: String(a.streak) }), h('span', { text: streakText })))));
}

function findings(a, sec) {
  const kids = [];
  if (a.riskyBand) {
    const rb = a.riskyBand;
    kids.push(h('p', { class: 'tr-label', text: T('riskyTitle') }),
      h('p', { class: 'tf-head', text: bandLabel(rb) }),
      h('p', { class: 'tr-sub', text: [rb.ratio ? fill(T('riskyLine'), { x: num(rb.ratio, 1) }) : null, fill(T('riskyScore'), { s: rb.meanScore })].filter(Boolean).join(' · ') }),
      bandStrip(a.bands, rb));
  }
  const ss = a.slowStretch;
  const name = (stop) => (stop ? stop.name[lang()] || stop.name.en : T('start'));
  kids.push(ss
    ? h('div', { class: 'nh-sign trips-stretch' },
      h('p', { class: 'nh-top' }, h('span', { class: 'nh-road', text: (ss.road || 'NH').replace(/NH\s?/, 'NH ') }), h('span', { 'aria-hidden': 'true', text: '▸' }), h('span', { class: 'nh-label', text: T('stretchTitle') })),
      h('p', { class: 'nh-main' }, h('span', { class: 'nh-name', text: `${name(ss.from)} → ${name(ss.to)}` }), h('span', { class: 'nh-km', text: `${num(ss.ratio, 1)}×` })),
      h('small', { class: 'nh-note', text: fill(T('stretchKm'), { a: ss.fromKm, b: ss.toKm }) }))
    : h('p', { class: 'tr-sub', text: T('stretchNone') }));
  return sec('trips-findings', ...kids);
}

// Answer time vs start, per 2-hour band through the night. The slowest band is amber, the rest are quiet.
function bandStrip(bands, risky) {
  const W = 320, H = 96, pad = 18, list = bands.filter((b) => b.ratio != null);
  if (!list.length) return null;
  const max = Math.max(2, ...list.map((b) => b.ratio));
  const bw = (W - 8) / list.length;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'tf-strip', role: 'img', 'aria-label': list.map((b) => `${bandLabel(b)}: ${num(b.ratio, 1)}×`).join(', ') });
  const y1 = H - pad - ((1 / max) * (H - pad - 14));
  list.forEach((b, i) => {
    const bh = Math.max(2, (b.ratio / max) * (H - pad - 14));
    const x = 4 + i * bw;
    svg.append(s('rect', { x: x + 3, y: H - pad - bh, width: bw - 6, height: bh, rx: 2, class: b.from === risky.from ? 'hot' : 'bar' }));
    const t = s('text', { x: x + bw / 2, y: H - 4, 'text-anchor': 'middle', class: 'ax' }); t.textContent = String(h12(b.from)); svg.append(t);
    const v = s('text', { x: x + bw / 2, y: H - pad - bh - 4, 'text-anchor': 'middle', class: b.from === risky.from ? 'val hot-t' : 'val' }); v.textContent = `${num(b.ratio, 1)}×`; svg.append(v);
  });
  svg.append(s('line', { x1: 2, x2: W - 2, y1, y2: y1, class: 'base' }));
  return svg;
}

function spark(t) {
  const W = 300, H = 44;
  const pts = t.pts.filter((p) => !(p[4] & F_CAL));
  const total = Math.max(60, t.mins * 60, ...t.pts.map((p) => p[0]));
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'tt-spark', 'aria-hidden': 'true', preserveAspectRatio: 'none' });
  const y = (sc) => 3 + (1 - sc / 100) * (H - 6);
  svg.append(s('line', { x1: 0, x2: W, y1: y(75), y2: y(75), class: 'th' }));
  if (pts.length > 1) svg.append(s('polyline', { points: pts.map((p) => `${((p[0] / total) * W).toFixed(1)},${y(p[2]).toFixed(1)}`).join(' ') }));
  for (const p of pts) if (p[4] & F_MISSED || p[3] === 'r') svg.append(s('circle', { cx: ((p[0] / total) * W).toFixed(1), cy: y(p[2]).toFixed(1), r: 3.5, class: 'al' }));
  return svg;
}

function timeline(a, sec) {
  const rows = [...a.perTrip].reverse().map((t) => h('li', { class: 'tt-row' },
    h('div', { class: 'tt-meta' },
      h('span', { class: 'tt-day', text: dayLabel(t.start) }),
      h('span', { class: 'tt-route', text: routeShort(t.route) || '–' }),
      h('span', { class: 'tt-tags' },
        h('span', { class: 'tt-dur', text: `${dur(t.mins)} ${T('h')}` }),
        t.demo ? h('span', { class: 'tt-tag', text: T('demoTimers') }) : null,
        t.sample ? h('span', { class: 'tt-tag', text: T('sampleTag') }) : null,
        t.alarms ? h('span', { class: 'tt-alarm', text: alarmsN(t.alarms) }) : null)),
    spark(t)));
  return sec('trips-timeline', h('p', { class: 'tr-label', text: T('timeline') }), h('p', { class: 'tr-sub tt-sub', text: T('timelineSub') }), h('ol', { class: 'tt-list' }, rows));
}

function fleet(sec) {
  const items = T('fleetItems');
  return sec('trips-fleet',
    h('h3', { class: 'tfl-title', text: T('fleetTitle') }),
    h('p', { text: T('fleetBody') }),
    h('ul', { class: 'tfl-list' }, (Array.isArray(items) ? items : []).map((x) => h('li', { text: x }))),
    h('p', { class: 'tfl-never', text: T('fleetNever') }),
    h('p', { class: 'tfl-consent', text: T('fleetConsent') }),
    h('p', { class: 'tfl-price', text: T('fleetPrice') }));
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
