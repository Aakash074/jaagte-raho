// Trip self-analytics ("My trips"). Pure functions only: no DOM, no network.
// A finished trip is reduced to a compact summary (no audio, no transcripts, no phone number),
// kept on this device. The same numbers, summed over many trucks, are the fleet view a fleet
// owner would pay for; that view is never sent from here and needs the driver's consent.

import { timings, nextCheckinAt, kmTravelled } from './schedule.js';
import { scoreReply, computeBaseline } from './scoring.js';
import { applyBand, applyMiss } from './levels.js';

export const STORE_KEY = 'jr.trips';
export const MAX_TRIPS = 60;
const MIN = 60_000;
const LVL = { steady: 's', amber: 'a', red: 'r' };
// point flags
export const F_REASK = 1, F_MISSED = 2, F_CAL = 4;

// ---------------------------------------------------------------- small maths
export function median(xs) {
  const v = (xs || []).filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const round1 = (x) => Math.round(x * 10) / 10;

// 2-hour band that a local clock hour falls in: 3 -> { from: 2, to: 4 }
export function hourBand(hour, size = 2) {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  const from = h - (h % size);
  return { from, to: from + size };
}

// Minutes of [start, end) that fall in the night window 22:00-06:00 local time.
export function nightMinutes(start, end) {
  if (!(end > start)) return 0;
  let mins = 0;
  const step = 5 * MIN; // 5-minute slices: exact enough, and cheap for a 12-hour trip
  for (let t = start; t < end; t += step) {
    const h = new Date(t).getHours();
    if (h >= 22 || h < 6) mins += Math.min(step, end - t) / MIN;
  }
  return Math.round(mins);
}

// Trips in a row, newest first, without an alarm.
export function streak(trips) {
  let n = 0;
  for (const t of [...trips].sort((a, b) => b.start - a.start)) { if (t.alarms > 0) break; n++; }
  return n;
}

// ---------------------------------------------------------------- one trip -> summary
// Chai-break pauses from the event list: "break" command ... "break-end" (a declined break is not a pause).
function pauses(events) {
  const out = [];
  let open = null;
  for (const e of events || []) {
    const at = Date.parse(e.at);
    if (e.type === 'command' && e.intent === 'break') open = at;
    else if (e.type === 'break-declined') open = null;
    else if (e.type === 'break-end' && open != null) { out.push([open, at]); open = null; }
  }
  return out;
}

export function summarizeTrip(trip, profile = {}, { endedAt = Date.now() } = {}) {
  if (!trip || !Array.isArray(trip.log)) return null;
  const events = Array.isArray(trip.events) ? trip.events : [];
  const startEv = events.find((e) => e.type === 'trip-start');
  const demo = Boolean(startEv?.demo);
  const t = timings(demo);
  const ps = pauses(events);
  const pausedBefore = (at) => sum(ps.map(([a, b]) => Math.max(0, Math.min(at, b) - a)));
  const start = trip.startedAt;
  const pts = trip.log.map((e) => {
    const at = Date.parse(e.at);
    const km = Math.round(kmTravelled(Math.max(0, at - start - pausedBefore(at)), t) * 10) / 10;
    const flags = (e.reasked ? F_REASK : 0) | (e.missed ? F_MISSED : 0) | (e.kind === 'calibration' ? F_CAL : 0);
    return [Math.round((at - start) / 1000), e.missed ? null : (e.latencyMs ?? null), e.score ?? 0, LVL[e.levelAfter] || 's', flags, km];
  });
  const cancels = events.filter((e) => e.type === 'alarm-cancelled');
  const sms = events.filter((e) => e.type === 'sms');
  return {
    v: 1, id: trip.id, demo, preset: Boolean(profile?.demoPreset),
    start, end: endedAt, mins: Math.round((endedAt - start) / MIN), nightMins: nightMinutes(start, endedAt),
    route: profile?.routeEn || startEv?.route || null, routeId: profile?.routeId || null, rev: Boolean(profile?.routeReversed),
    base: trip.baseline?.latencyMs ?? null,
    pts,
    alarms: events.filter((e) => e.type === 'alarm').length,
    cancelVoice: cancels.filter((e) => e.heard !== '(tapped)').length,
    cancelButton: cancels.filter((e) => e.heard === '(tapped)').length,
    sms: { preview: sms.filter((e) => e.state === 'demo-off').length, sent: sms.filter((e) => e.state === 'sent').length, other: sms.filter((e) => !['demo-off', 'sent'].includes(e.state)).length },
    breaks: ps.length,
    stops: ps.map(([a]) => Math.round((a - start) / 1000)), // stops taken, seconds from trip start
    reminders: events.filter((e) => e.type === 'break-reminder').length,
  };
}

// ---------------------------------------------------------------- storage (corrupt-safe)
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
export function validSummary(s) {
  return Boolean(s && typeof s === 'object' && s.v === 1 && typeof s.id === 'string' && isNum(s.start) && isNum(s.end) && s.end >= s.start
    && Array.isArray(s.pts) && s.pts.every((p) => Array.isArray(p) && p.length >= 5 && isNum(p[0]) && isNum(p[2]))
    && isNum(s.alarms));
}

export function parseTrips(raw) {
  let v = raw;
  if (typeof raw === 'string') { try { v = JSON.parse(raw); } catch { return []; } }
  return Array.isArray(v) ? v.filter(validSummary) : [];
}

export function loadTrips(storage) {
  try { return parseTrips(storage?.getItem(STORE_KEY)); } catch { return []; }
}

// Returns the list that is now stored (or would be, if storage is unavailable).
export function saveTrip(storage, summary) {
  if (!validSummary(summary)) return loadTrips(storage);
  const list = [...loadTrips(storage).filter((s) => s.id !== summary.id), summary].sort((a, b) => a.start - b.start).slice(-MAX_TRIPS);
  try { storage?.setItem(STORE_KEY, JSON.stringify(list)); } catch { /* private mode or full: the screen still shows this session */ }
  return list;
}

// ---------------------------------------------------------------- many trips -> the numbers
// routes: { [routeId]: route from stops.json } (optional; needed only for the slowest stretch)
export function aggregate(trips, { routes = {}, orient = (r) => r } = {}) {
  const list = (trips || []).filter(validSummary);
  const out = {
    trips: list.length, hours: 0, nightHours: 0, checkins: 0, answered: 0, answeredPct: null,
    medianMs: null, baselineMs: null, slowerPct: null,
    reasks: 0, alarms: 0, reasksPerTrip: null, alarmsPerTrip: null, cancelVoice: 0, cancelButton: 0,
    breaks: 0, suggested: 0, smsPreview: 0, smsSent: 0, riskyBand: null, bands: [], slowStretch: null,
    streak: streak(list), perTrip: [],
  };
  if (!list.length) return out;
  out.hours = round1(sum(list.map((t) => t.mins)) / 60);
  out.nightHours = round1(sum(list.map((t) => t.nightMins || 0)) / 60);
  const lat = [];
  const bands = new Map();
  const stretches = new Map();
  for (const t of list) {
    const base = t.base || null;
    const route = t.routeId && routes[t.routeId] ? orient(routes[t.routeId], t.rev) : null;
    for (const [sec, ms, score, , flags, km] of t.pts) {
      out.checkins++;
      if (!(flags & F_MISSED)) out.answered++;
      if (flags & F_REASK) out.reasks++;
      if (flags & F_CAL) continue; // the start-of-trip questions are the baseline, not a measurement
      if (ms != null && !(flags & F_MISSED)) lat.push(ms);
      const hour = new Date(t.start + sec * 1000).getHours();
      const { from } = hourBand(hour);
      const b = bands.get(from) || { from, to: from + 2, n: 0, scoreSum: 0, ratios: [], missed: 0 };
      b.n++; b.scoreSum += score; if (flags & F_MISSED) b.missed++;
      if (base && ms != null) b.ratios.push(ms / Math.max(base, 800));
      bands.set(from, b);
      if (route && isNum(km) && base && ms != null) {
        const i = route.stops.findIndex((s) => s.km > km + 0.5);
        const prev = i === -1 ? route.stops[route.stops.length - 1] : route.stops[i - 1];
        const next = i === -1 ? null : route.stops[i];
        if (next) {
          const key = `${t.routeId}:${t.rev}:${next.km}`;
          const s = stretches.get(key) || { routeId: t.routeId, road: (/\((NH\s?\d+)\)/.exec(route.label.en) || [])[1] || null, from: prev || null, to: next, fromKm: prev ? prev.km : 0, toKm: next.km, ratios: [] };
          s.ratios.push(ms / Math.max(base, 800));
          stretches.set(key, s);
        }
      }
    }
    out.alarms += t.alarms; out.cancelVoice += t.cancelVoice || 0; out.cancelButton += t.cancelButton || 0;
    out.breaks += t.breaks || 0; out.suggested += (t.alarms || 0) + (t.reminders || 0); out.smsPreview += t.sms?.preview || 0; out.smsSent += t.sms?.sent || 0;
    out.perTrip.push({ id: t.id, start: t.start, mins: t.mins, nightMins: t.nightMins || 0, route: t.route, demo: t.demo, sample: Boolean(t.sample), alarms: t.alarms, base, pts: t.pts, stops: Array.isArray(t.stops) ? t.stops : [] });
  }
  out.answeredPct = out.checkins ? Math.round((out.answered / out.checkins) * 100) : null;
  out.medianMs = median(lat);
  out.baselineMs = median(list.map((t) => t.base));
  if (out.medianMs != null && out.baselineMs) out.slowerPct = Math.round((out.medianMs / out.baselineMs - 1) * 100);
  out.reasksPerTrip = round1(out.reasks / list.length);
  out.alarmsPerTrip = round1(out.alarms / list.length);
  out.bands = [...bands.values()].map((b) => ({ from: b.from, to: b.to, n: b.n, meanScore: Math.round(b.scoreSum / b.n), missed: b.missed, ratio: b.ratios.length ? Math.round(median(b.ratios) * 100) / 100 : null }))
    .sort((a, b) => ((a.from + 12) % 24) - ((b.from + 12) % 24)); // evening first, through the night
  out.riskyBand = riskiest(out.bands);
  out.slowStretch = slowest([...stretches.values()]);
  return out;
}

// Lowest mean score wins (missed answers score 0); needs 2+ check-ins in the band when any band has them.
export function riskiest(bands) {
  const pool = bands.some((b) => b.n >= 2) ? bands.filter((b) => b.n >= 2) : bands;
  if (!pool.length) return null;
  return [...pool].sort((a, b) => a.meanScore - b.meanScore || b.missed - a.missed || a.from - b.from)[0];
}

function slowest(stretches) {
  const pool = stretches.filter((s) => s.ratios.length >= 2);
  if (!pool.length) return null;
  const best = pool.map((s) => ({ ...s, ratio: median(s.ratios), n: s.ratios.length })).sort((a, b) => b.ratio - a.ratio)[0];
  if (best.ratio < 1.15) return null; // no stretch where answers really slowed
  const { ratios, ...rest } = best;
  return { ...rest, ratio: Math.round(best.ratio * 100) / 100 };
}

// ---------------------------------------------------------------- sample week (demo data)
// Seven nights simulated with the app's own schedule (real-mode timings), scoring, level machine
// and alarm/break rules, then summarised by the same summarizeTrip as a real trip. Deterministic:
// the same anchor date always gives the same week. Every summary is flagged sample: true.
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// how much slower answers get through the night (0 = like the start), per night of the week
const NIGHTS = [
  { k: 0.45, startMin: 22 * 60 + 5, route: 'nh44-ngp-hyd', rev: false },
  { k: 1.0, startMin: 22 * 60 + 15, route: 'nh44-ngp-hyd', rev: true },
  { k: 0.5, startMin: 22 * 60 + 10, route: 'nh48-del-jai', rev: false },
  { k: 1.15, startMin: 22 * 60 + 30, route: 'nh44-ngp-hyd', rev: false },
  { k: 0.4, startMin: 22 * 60 + 20, route: 'nh48-che-blr', rev: false },
  { k: 0.35, startMin: 22 * 60, route: 'nh44-ngp-hyd', rev: true },
  { k: 0.3, startMin: 22 * 60 + 25, route: 'nh48-del-jai', rev: true },
];
const ROUTE_KM = { 'nh44-ngp-hyd': 500, 'nh48-del-jai': 270, 'nh48-che-blr': 350 };
const ROUTE_EN = { 'nh44-ngp-hyd': ['Nagpur', 'Hyderabad', 'NH44'], 'nh48-del-jai': ['Delhi', 'Jaipur', 'NH48'], 'nh48-che-blr': ['Chennai', 'Bengaluru', 'NH48'] };

function tiredness(date, k, elapsedH, recovered) {
  const h = date.getHours() + date.getMinutes() / 60;
  const x = h < 12 ? h : h - 24; // hours after midnight (negative before)
  const peak = Math.exp(-((x - 3.2) ** 2) / (2 * 1.3 ** 2));
  return Math.max(0, k * peak + 0.08 * elapsedH / 8) * (recovered ? 0.35 : 1);
}

export function simulateNight(i, anchor) {
  const N = NIGHTS[i % NIGHTS.length];
  const t = timings(false);
  const r = rng(1009 + i * 7919);
  const day = new Date(anchor); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() - (NIGHTS.length - i));
  const start = day.getTime() + N.startMin * MIN;
  const [a, b, road] = ROUTE_EN[N.route];
  const routeEn = N.rev ? `${b} → ${a} (${road})` : `${a} → ${b} (${road})`;
  const endAt = start + Math.min(ROUTE_KM[N.route] / t.kmPerHour * 60, 8 * 60 - (N.startMin - 22 * 60)) * MIN; // inside the 22:00-06:00 night
  const iso = (ms) => new Date(ms).toISOString();
  const trip = { id: `sample-${i + 1}`, startedAt: start, baseline: null, log: [], events: [{ at: iso(start), type: 'trip-start', demo: false, route: routeEn }] };
  const ev = (ms, type, data = {}) => trip.events.push({ at: iso(ms), type, ...data });
  let level = 'steady', midStreak = 0, calibDone = 0, lastEnd = start, lastBreakAt = start, recoverUntil = 0, pausedMs = 0;
  const samples = [];
  const baseLat = 950 + Math.round(r() * 250), baseWps = 2.1 + r() * 0.3;
  for (let guard = 0; guard < 200; guard++) {
    const scoredDone = trip.log.filter((e) => e.kind !== 'calibration').length;
    const due = nextCheckinAt({ startedAt: start, calibDone, lastEnd, level, now: lastEnd, scoredDone }, t);
    if (due >= endAt) break;
    if (calibDone >= 2 && due >= lastBreakAt + t.breakEvery) {
      lastBreakAt += t.breakEvery; ev(lastBreakAt, 'break-reminder', { stop: null });
      if (r() < 0.4) { // he stops at the suggested dhaba this time
        const bs = lastBreakAt + 60_000; ev(bs, 'command', { intent: 'break', heard: 'chai break' }); ev(bs + t.chaiBreak, 'break-end');
        pausedMs += t.chaiBreak; lastBreakAt = bs + t.chaiBreak; lastEnd = lastBreakAt; continue;
      }
    }
    const calibrating = calibDone < 2;
    const tired = calibrating ? 0 : tiredness(new Date(due), N.k, (due - start - pausedMs) / 3_600_000, due < recoverUntil);
    const noise = () => (r() - 0.5) * 0.12;
    const missed = !calibrating && tired > 1.0 && r() < 0.35;
    const reasked = missed || (!calibrating && tired > 0.75 && r() < 0.45);
    const levelBefore = level;
    const n = trip.log.length + 1;
    const kind = calibrating ? 'calibration' : 'check-in';
    if (missed) {
      level = applyMiss({ level }).level; midStreak = 0;
      trip.log.push({ n, kind, at: iso(due), reasked: true, latencyMs: null, score: 0, band: 'bad', levelBefore, levelAfter: 'red', missed: true });
    } else {
      const latencyMs = Math.round(baseLat * (1 + 2.1 * tired + noise()));
      const m = { latencyMs, words: 6, durationMs: 2800, wps: Math.round(baseWps * (1 - 0.42 * tired + noise()) * 100) / 100, peaksPerSec: null,
        pauseRatio: Math.round((0.12 + 0.28 * tired) * 100) / 100, longestPauseMs: tired > 0.85 ? 2300 : 700, loudness: null, confidence: 0.9, short: false, onTopic: true, reasked };
      const res = scoreReply(m, calibrating ? null : trip.baseline);
      if (calibrating) { samples.push(m); calibDone++; if (calibDone === 2) trip.baseline = computeBaseline(samples); }
      const lv = applyBand({ level, midStreak }, res.band, { calibrating });
      level = lv.level; midStreak = lv.midStreak;
      trip.log.push({ n, kind, at: iso(due), reasked, latencyMs, score: res.score, band: res.band, levelBefore, levelAfter: level, missed: false });
    }
    let end = due + 9000 + Math.round(r() * 4000);
    const alarm = missed || (!calibrating && level === 'red' && trip.log[trip.log.length - 1].band !== 'steady');
    if (alarm) {
      const since = due + (missed ? 16_000 : 6000);
      ev(since, 'alarm', { reason: missed ? 'no-answer' : 'red-level' });
      const after = 5000 + Math.round(r() * 12_000);
      const byVoice = r() < 0.7;
      if (!byVoice) ev(since + after, 'alarm-tap', { afterMs: after });
      ev(since + after, 'alarm-cancelled', { afterMs: after, heard: byVoice ? "I'm awake" : '(tapped)' });
      // he takes the chai break the alarm asked for
      const bStart = since + after + 30_000;
      ev(bStart, 'command', { intent: 'break', heard: 'chai break' });
      const bEnd = bStart + t.chaiBreak;
      ev(bEnd, 'break-end');
      pausedMs += t.chaiBreak;
      lastBreakAt = bEnd; recoverUntil = bEnd + 90 * MIN;
      if (level === 'red') { level = 'amber'; midStreak = 0; }
      end = bEnd;
    }
    lastEnd = end;
  }
  ev(endAt, 'trip-end');
  const routeId = N.route;
  return { ...summarizeTrip(trip, { routeEn, routeId, routeReversed: N.rev }, { endedAt: endAt }), sample: true };
}

export function sampleWeek(anchor = Date.now()) {
  return NIGHTS.map((_, i) => simulateNight(i, anchor));
}
