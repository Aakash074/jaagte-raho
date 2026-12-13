// Design r8: Indic names survive in the SMS; one held stop everywhere; break pauses the route.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { alertText } from '../alerts.js';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const app = read('../public/app.js');
const D = JSON.parse(read('../public/lines.json'));
const t = Date.UTC(2026, 10, 29, 16);

test('P1-1: Hindi, Punjabi and Tamil names keep their vowel signs in the SMS', () => {
  for (const name of ['रमेश', 'ਰਮੇਸ਼', 'ரமேஷ்', 'श्रीकांत', 'ਗੁਰਪ੍ਰੀਤ', 'கிருஷ்ணன்']) {
    const txt = alertText({ name, reason: 'no-answer', route: 'नागपुर → हैदराबाद (NH44)', km: 12, time: t });
    assert.ok(txt.includes(`Jaagte Raho: ${name} `), `${name} -> ${txt}`);
    assert.ok(txt.includes(`Please call ${name} now`), name);
  }
  assert.match(alertText({ name: 'रमेश', reason: 'help', route: 'नागपुर → हैदराबाद (NH44)', km: 1, time: t }), /नागपुर → हैदराबाद/);
  assert.doesNotMatch(alertText({ name: 'Ramesh<script>', reason: 'help', route: '', km: 1, time: t }), /[<>]/); // still sanitised
});

test('P1-2: "nearest dhaba" uses the held stop, refreshed only once it is passed', () => {
  const near = app.slice(app.indexOf('function showNearest'), app.indexOf('function tapOrb'));
  assert.match(near, /const stop = currentStop\(\);/);
  const cur = app.slice(app.indexOf('function currentStop'), app.indexOf('const persist'));
  assert.match(cur, /heldStopNow\(S\.heldStop, route\(\), tripKm\(\)\)/); // same stop until it is reached (lib/stops.js)
  assert.match(cur, /if \(S\.trip\?\.alarm && \(moved \|\| .*\) fillAlarmSign\(s\);/); // the alarm plate follows its km and a passed stop
});

test('chai break: route km pause, scene idles, heard line cleared; baseline label; recovery line', () => {
  const km = new Function('S', 'kmTravelled', 'T', `${app.slice(app.indexOf('function tripKm'), app.indexOf('// The stop that was spoken'))}; return tripKm;`);
  const T = () => ({ unit: 1000, kmPerHour: 60 });
  const kmT = (ms, t) => (ms / t.unit / 60) * t.kmPerHour;
  const S = { trip: { startedAt: 0, pausedMs: 0, pausedUntil: 0, pauseStart: 0 } };
  const f = km(S, kmT, T);
  assert.equal(f(60_000), 60);
  S.trip.pauseStart = 60_000; S.trip.pausedUntil = 80_000;
  assert.equal(f(70_000), 60); // parked: no km while on the break
  assert.equal(f(80_000), 60);
  assert.match(app, /S\.trip\.calibDone >= 2 && !S\.trip\.pausedUntil \? 'drive' : 'idle'/);
  assert.match(app, /tr\.pauseStart = Date\.now\(\);\n\s+setHeard\(''\);/);
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) for (const k of ['recovering', 'baselineLabel', 'demoConsent']) assert.ok(D.ui[l][k], `${l}.${k}`);
  assert.match(app, /level === 'calibrating' \? U\(\)\.baselineLabel/);
  assert.match(D.ui.en.demoConsent, /Demo driver: \{name\} · sample route/);
});
