// The next-stop plate stays consistent through one check-in: question, re-ask and alarm name the SAME stop
// with the km counting down, and move on only once the truck has reached it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { heldStopNow, stopAhead } from '../public/lib/stops.js';
import { nextStop } from '../public/lib/intent.js';

const stops = JSON.parse(readFileSync(new URL('../public/stops.json', import.meta.url)));
const route = stops.routes[0];
const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

test('stopAhead is the same as nextStop (one rule for the first pick)', () => {
  for (const km of [0, 3.2, 9.9, 25, 60, 999]) assert.deepEqual(stopAhead(route, km), nextStop(route, km), `km ${km}`);
});

test('a held stop keeps its name while the truck closes in, with the km updated', () => {
  const first = route.stops[0];
  const kmAtQuestion = first.km - 4.2; // the check-in says "<first stop> 4 km"
  const held = nextStop(route, kmAtQuestion);
  assert.equal(held.name.en, first.name.en);
  assert.equal(held.distanceKm, 4);
  // re-ask and alarm 3.6 km later (demo speed): within 0.5 km of it, nextStop alone would already skip it
  const later = heldStopNow(held, route, first.km - 0.3);
  assert.equal(later.name.en, first.name.en, 'same stop on the alarm plate');
  assert.equal(later.distanceKm, 1);
  assert.notEqual(nextStop(route, first.km - 0.3).name.en, first.name.en); // the old behaviour that broke trust
  // only once it is actually reached does the plate move on
  const passed = heldStopNow(held, route, first.km + 0.1);
  assert.equal(passed.name.en, route.stops[1].name.en);
  assert.equal(heldStopNow(null, route, 2).name.en, nextStop(route, 2).name.en);
});

test('app: every surface of a check-in reads the held stop through heldStopNow', () => {
  const fn = app.slice(app.indexOf('function currentStop()'), app.indexOf('\n}\n', app.indexOf('function currentStop()')));
  assert.match(fn, /heldStopNow\(S\.heldStop, route\(\), tripKm\(\)\)/);
  assert.doesNotMatch(fn, /S\.heldStop\.km > km \+ 0\.5/);
  assert.match(app, /const stop = S\.heldStop \? currentStop\(\) : nextStop\(route\(\), tripKm\(\)\);\n\s*S\.heldStop = stop; \/\/ held until the alarm ends/);
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  assert.match(sw, /'\/lib\/stops\.js'/);
});

test('trip-end time uses the localised unit, never "min" inside a Hindi trip', () => {
  for (const l of ['en', 'hi', 'pa', 'ta']) { assert.match(D.ui[l].tripEnd.mins, /\{m\}/); assert.match(D.ui[l].tripEnd.hours, /\{h\}.*\{m\}/); }
  assert.equal(D.ui.hi.tripEnd.mins.replace('{m}', 2), '2 मिनट');
  assert.doesNotMatch(D.ui.hi.tripEnd.mins + D.ui.pa.tripEnd.mins + D.ui.ta.tripEnd.mins, /\bmin\b/);
  assert.match(app, /fill\(c\.mins, \{ m \}\)/);
  assert.doesNotMatch(app, /`\$\{m\} min`/);
});

test('the stop a check-in names is one he cannot pass before its alarm could end (demo: 7.5 km ahead)', async () => {
  const { stopForCheckin } = await import('../public/lib/stops.js');
  const { timings, kmTravelled } = await import('../public/lib/schedule.js');
  const t = timings(true);
  const lead = kmTravelled(t.escalateAt, t);
  assert.equal(lead, 7.5);
  const first = route.stops[0];
  const km = first.km - 4; // 4 km short of the first stop: it would be passed during the re-ask at demo speed
  const s = stopForCheckin(route, km, lead);
  assert.equal(s.name.en, route.stops[1].name.en);
  // and through the whole ladder (30 s) that stop stays on the plate
  const atSms = heldStopNow(s, route, km + lead);
  assert.equal(atSms.name.en, s.name.en);
  // real timers: 46 s at 45 km/h is about 0.6 km, so a 4 km stop is still named
  const r = timings(false);
  assert.equal(stopForCheckin(route, km, kmTravelled(r.escalateAt, r)).name.en, first.name.en);
  assert.match(app, /const stop = stopForCheckin\(route\(\), km, kmTravelled\(t\.escalateAt, t\)\);/);
});

test('bug-bash 3 P2: the SMS text drops "approx km 0" at trip start (server and preview agree)', async () => {
  const { alertText: server } = await import('../alerts.js');
  const { alertText: preview } = await import('../public/lib/smstext.js');
  const a = { name: 'Ramesh', reason: 'no-answer', route: 'Nagpur → Hyderabad', km: 0.2, time: Date.UTC(2026, 11, 12, 21, 40) };
  assert.doesNotMatch(server(a), /approx km/);
  assert.equal(server(a), preview(a));
  assert.match(server({ ...a, km: 12.6 }), /approx km 13/);
});
