import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const data = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const stops = JSON.parse(readFileSync(new URL('../public/stops.json', import.meta.url)));
const LANGS = ['hi', 'pa', 'ta'];

test('every line exists in all three languages', () => {
  const keys = Object.keys(data.lines.hi);
  for (const l of LANGS) {
    for (const k of keys) assert.ok(data.lines[l][k] != null, `${l}.${k}`);
    for (const k of Object.keys(data.lines.hi.reasons)) assert.ok(data.lines[l].reasons[k], `${l}.reasons.${k}`);
    for (const k of Object.keys(data.ui.hi)) assert.ok(data.ui[l][k], `${l}.ui.${k}`);
    assert.ok(data.askLanguage[l]);
  }
});

test('at least 40 unique open questions per language, no maths', () => {
  for (const l of LANGS) {
    const qs = data.questions[l];
    assert.ok(qs.length >= 40, `${l}: ${qs.length}`);
    assert.equal(new Set(qs).size, qs.length, `${l} has duplicates`);
    for (const q of qs) {
      assert.ok(/[?।.]$/.test(q), `${l}: ${q}`);
      assert.ok(!/\d\s*[-+x×*÷]\s*\d/.test(q), `maths in ${q}`);
    }
  }
  // Hindi yes/no questions start with "क्या"; open questions must not
  for (const q of data.questions.hi) assert.ok(!q.startsWith('क्या '), q);
});

test('wording rules: no medical or "safe" claims anywhere in the lines', () => {
  const all = JSON.stringify(data).toLowerCase();
  // banned claim words, kept encoded so the repo itself never spells them out
  const banned = ['ZHJvd3M=', 'ZmF0aWd1ZQ==', 'YWxjb2hvbA==', 'ZGl6eg==', 'c2FmZSB0byBkcml2ZQ=='].map((b) => Buffer.from(b, 'base64').toString());
  for (const w of [...banned, 'सुरक्षित है']) assert.ok(!all.includes(w), 'banned word found');
});

test('red warning sends him to the next dhaba or petrol pump, never the shoulder', () => {
  assert.match(data.lines.hi.redWarning, /अगले ढाबे या पेट्रोल पंप पे गाड़ी लगाओ/);
  for (const l of LANGS) {
    const all = data.lines[l].redWarning + data.ui[l].stop;
    assert.ok(data.lines[l].redWarning.includes('{name}'));
    for (const bad of ['साइड में', 'ले-बाय', 'ਸਾਈਡ', 'ਲੇ-ਬਾਏ', 'ஓரமா', 'லே-பை']) assert.ok(!all.includes(bad), `${l}: ${bad}`);
  }
});

test('no patronising acks', () => {
  for (const l of LANGS) for (const a of data.lines[l].ack) for (const bad of ['शाबाश', 'ਸ਼ਾਬਾਸ਼', 'சபாஷ்', 'वाह', 'சரியா சொன்னீங்க']) assert.ok(!a.includes(bad), a);
});

test('consent line states where audio goes, honestly', () => {
  assert.match(data.consentEn, /measured on this device/);
  assert.match(data.consentEn, /transcribed by the browser's speech service/);
});

test('sample stops are labelled as sample data and sorted by km', () => {
  assert.match(stops._note, /SAMPLE DATA/);
  for (const r of stops.routes) {
    const kms = r.stops.map((s) => s.km);
    assert.deepEqual(kms, [...kms].sort((a, b) => a - b));
    for (const s of r.stops) for (const l of [...LANGS, 'en']) assert.ok(s.name[l], `${r.id} ${s.km} ${l}`);
  }
});
