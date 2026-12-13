// Post-R1 fixes: one regression block per item (reviews: post-r1 list).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const app = read('../public/app.js');
const body = (src, name) => { const i = src.indexOf(name); assert.ok(i >= 0, name); return src.slice(i, src.indexOf('\n}\n', i)); };

test('#3: endTrip after a demo turns demo timers off and clears the Try-it state', () => {
  const end = body(app, 'function endTrip()');
  assert.match(end, /setDemo\(false, \{ persist: false \}\)/);
  assert.match(end, /S\.sim = initialSim\(\)/);
  // and it happens before the start screen is shown again (where "New trip" starts a real trip)
  assert.ok(end.indexOf('setDemo(false') < end.indexOf('bootStartScreen()'));
});
