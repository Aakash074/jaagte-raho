// Ad-blocker safety: no file or folder under public/ may have a name that blocker lists catch.
// A blocked module (lib/analytics.js, live P0 fixed in 019a98f) breaks the whole import graph and the
// app loads blank. The coordinator's pattern is /analytics|ads?[-_./]|track|beacon|pixel|telemetry/i;
// the "ad"/"ads" part is applied at a name boundary (start of the name or after - _ .), the way
// blocker rules like "/ad.js" and "-ads-" do, so "vad.js" and hashed clips like "c10530ad.mp3" pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const BLOCKED = /analytics|track|beacon|pixel|telemetry|(?:^|[-_.])ads?(?:[-_.]|$)/i;

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    yield p;
    if (e.isDirectory()) yield* walk(p);
  }
}

const blockedName = (name) => BLOCKED.test(name);

test('the pattern catches what blockers catch and spares our own names', () => {
  for (const n of ['analytics.js', 'ads.js', 'ad.js', 'ad-banner.js', 'my_ads.css', 'tracker.js', 'beacon.js', 'pixel.png', 'telemetry.js', 'Analytics.JS'])
    assert.ok(blockedName(n), n);
  for (const n of ['vad.js', 'c10530ad.mp3', 'tripstats.js', 'trips.js', 'baseline.js', 'readme.js', 'load.js']) assert.ok(!blockedName(n), n);
});

test('no file or folder under public/ has an ad-blocker-bait name', () => {
  const hits = [...walk(PUBLIC)].map((p) => relative(PUBLIC, p)).filter((rel) => rel.split(/[\\/]/).some(blockedName));
  assert.deepEqual(hits, []);
});
