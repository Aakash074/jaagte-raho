// The word "sample" (and नमूना / ਨਮੂਨਾ / மாதிரி / ಮಾದರಿ) is gone from every visible surface (user request).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
// The user asked for the word gone from every visible surface, even for demo data: say "demo" instead.
const BANNED = /\bsamples?\b|नमूना|नमूने|ਨਮੂਨਾ|ਨਮੂਨੇ|மாதிரி|ಮಾದರಿ/i;
const PUB = new URL('../public/', import.meta.url);
const read = (f) => readFileSync(new URL(f, PUB), 'utf8');

test('no "sample" / नमूना / ਨਮੂਨਾ / மாதிரி / ಮಾದರಿ in any lines.json value', () => {
  const hits = [];
  const walk = (o, p) => { if (typeof o === 'string') { if (BANNED.test(o)) hits.push(`${p}: ${o}`); } else if (o && typeof o === 'object') for (const k of Object.keys(o)) walk(o[k], `${p}.${k}`); };
  walk(D, 'lines');
  walk(JSON.parse(read('stops.json')), 'stops');
  assert.deepEqual(hits, []);
});

test('no such word in the visible text of the html pages or in user-facing JS strings', () => {
  for (const f of ['index.html', 'eval.html', 'mentor.html']) {
    const text = read(f).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '').replace(/<[^>]*>/g, ' ');
    assert.doesNotMatch(text, BANNED, f);
    for (const m of read(f).matchAll(/(?:aria-label|title|placeholder|alt|content)="([^"]*)"/g)) assert.doesNotMatch(m[1], BANNED, `${f}: ${m[1]}`);
  }
  for (const f of ['app.js', 'auth.js', 'trips.js', 'ears.js', 'eval.js', 'tryit.js', 'answerbar.js', 'typed.js', 'pwa.js', 'cloud-voice.js']) {
    // string literals with a space or a bracket in them are copy; class names and identifiers are not
    for (const m of read(f).matchAll(/(['"`])((?:(?!\1)[^\n\\]|\\.)*)\1/g)) {
      const s = m[2];
      if (/[\s()]/.test(s) && BANNED.test(s.replace(/[\w-]*-samples?\b|\bsamples?-[\w-]*/g, ''))) assert.fail(`${f}: ${s.slice(0, 80)}`);
    }
  }
});

test('the three sample labels are deleted from the markup, and app.js no longer fills them', () => {
  const html = read('index.html'), app = read('app.js');
  for (const id of ['signNote', 'startSample', 'previewNote']) { assert.doesNotMatch(html, new RegExp(`id="${id}"`)); assert.doesNotMatch(app, new RegExp(`\\$\\('${id}'\\)`)); }
  for (const l of Object.keys(D.ui)) assert.ok(!('sampleStop' in D.ui[l]) && !('sampleReading' in D.ui[l]), l);
});
