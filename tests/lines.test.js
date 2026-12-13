import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const data = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const stops = JSON.parse(readFileSync(new URL('../public/stops.json', import.meta.url)));
const LANGS = ['en', 'hi', 'pa', 'ta', 'kn'];

test('every line exists in all three languages', () => {
  const keys = Object.keys(data.lines.hi);
  for (const l of LANGS) {
    for (const k of keys) assert.ok(data.lines[l][k] != null, `${l}.${k}`);
    for (const k of Object.keys(data.lines.hi.reasons)) assert.ok(data.lines[l].reasons[k], `${l}.reasons.${k}`);
    for (const k of Object.keys(data.ui.hi)) assert.ok(data.ui[l][k], `${l}.ui.${k}`);
    // exact key parity both ways
    assert.deepEqual(Object.keys(data.lines[l]).sort(), Object.keys(data.lines.hi).sort(), `${l} line keys`);
    assert.deepEqual(Object.keys(data.ui[l]).sort(), Object.keys(data.ui.hi).sort(), `${l} ui keys`);
    assert.ok(data.langs[l] && data.demoName[l]);
  }
});

const flatQ = (o) => (typeof o === 'string' ? [o] : Object.values(o).flatMap(flatQ));
test('at least 40 unique open questions per language, no maths', () => {
  for (const l of LANGS) {
    const qs = flatQ(data.questions[l]);
    assert.ok(qs.length >= 40, `${l}: ${qs.length}`);
    assert.equal(new Set(qs).size, qs.length, `${l} has duplicates`);
    for (const q of qs) {
      assert.ok(/[?।.]$/.test(q), `${l}: ${q}`);
      assert.ok(!/\d\s*[-+x×*÷]\s*\d/.test(q), `maths in ${q}`);
    }
  }
  // Hindi yes/no questions start with "क्या"; open questions must not
  for (const q of flatQ(data.questions.hi)) assert.ok(!q.startsWith('क्या '), q);
});

test('wording rules: no medical or "safe" claims anywhere in the lines', () => {
  const all = JSON.stringify(data).toLowerCase();
  // banned claim words, kept encoded so the repo itself never spells them out
  const banned = ['ZHJvd3M=', 'ZmF0aWd1ZQ==', 'YWxjb2hvbA==', 'ZGl6eg==', 'c2FmZSB0byBkcml2ZQ=='].map((b) => Buffer.from(b, 'base64').toString());
  for (const w of [...banned, 'सुरक्षित है']) assert.ok(!all.includes(w), 'banned word found');
});

test('red warning sends him to the next dhaba or petrol pump, never the shoulder', () => {
  assert.match(data.lines.hi.redWarning, /अगले ढाबे या पेट्रोल पंप पे गाड़ी लगाओ/);
  assert.match(data.lines.en.redWarning, /Stop at the next dhaba or petrol pump and sleep for twenty minutes/);
  for (const l of LANGS) {
    const all = data.lines[l].redWarning + data.ui[l].stop;
    assert.ok(data.lines[l].redWarning.includes('{name}'));
    for (const bad of ['साइड में', 'ले-बाय', 'ਸਾਈਡ', 'ਲੇ-ਬਾਏ', 'ஓரமா', 'லே-பை', 'side of the road', 'shoulder', 'lay-by']) assert.ok(!all.includes(bad), `${l}: ${bad}`);
  }
});

test('no patronising acks', () => {
  for (const l of LANGS) for (const a of data.lines[l].ack) for (const bad of ['शाबाश', 'ਸ਼ਾਬਾਸ਼', 'சபாஷ்', 'वाह', 'சரியா சொன்னீங்க', 'Well done', 'Good boy', 'Wow']) assert.ok(!a.includes(bad), a);
});

test('English is the default language and has natural questions', () => {
  assert.equal(Object.keys(data.langs)[0], 'en');
  assert.equal(data.langs.en.code, 'en-IN');
  for (const q of flatQ(data.questions.en)) assert.ok(!/^(Do|Did|Are|Is|Have|Can|Will) /.test(q), `yes/no question: ${q}`);
  assert.deepEqual(data.ui.en.tagline, 'With you to every stop.');
  assert.equal(data.ui.hi.tagline, 'हर पड़ाव तक, आपके साथ');
});

test('consent line states where audio goes, honestly', () => {
  assert.match(data.consentEn, /measured on this device/);
  assert.match(data.consentEn, /audio is sent to the browser's speech service/);
});

test('sample stops are labelled as sample data and sorted by km', () => {
  assert.match(stops._note, /SAMPLE DATA/);
  for (const r of stops.routes) {
    const kms = r.stops.map((s) => s.km);
    assert.deepEqual(kms, [...kms].sort((a, b) => a - b));
    for (const s of r.stops) for (const l of [...LANGS, 'en']) assert.ok(s.name[l], `${r.id} ${s.km} ${l}`);
  }
});
