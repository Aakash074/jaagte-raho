import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalize, matchIntent, parseYesNo, parseLanguage, parsePhone, spellDigits, parseName, parseRoute, matchRoute, nextStop, fill, similarity } from '../public/lib/intent.js';

const data = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const stops = JSON.parse(readFileSync(new URL('../public/stops.json', import.meta.url)));
const C = data.commands;

test('normalize folds chandrabindu, nukta and punctuation', () => {
  assert.equal(normalize('मैं ठीक हूँ।'), normalize('मैं ठीक हूं'));
  assert.equal(normalize('ज़रा'), normalize('जरा'));
  assert.equal(normalize('  Saathi,   CHALO! '), 'saathi chalo');
});

test('commands in Devanagari and Hinglish', () => {
  assert.equal(matchIntent('साथी चलो', C).intent, 'start');
  assert.equal(matchIntent('sathi chalo', C).intent, 'start');
  assert.equal(matchIntent('साथ ही चलो', C).intent, 'start');
  assert.equal(matchIntent('chai break', C).intent, 'break');
  assert.equal(matchIntent('चाय ब्रेक लेते हैं', C).intent, 'break');
  assert.equal(matchIntent('मैं ठीक हूँ', C).intent, 'ok');
  assert.equal(matchIntent('main thik hun', C).intent, 'ok');
  assert.equal(matchIntent('मैं जाग रहा हूं', C).intent, 'ok');
  assert.equal(matchIntent('मदद', C).intent, 'help');
  assert.equal(matchIntent('madad karo', C).intent, 'help');
});

test('commands in Punjabi and Tamil', () => {
  assert.equal(matchIntent('ਸਾਥੀ ਚੱਲੋ', C).intent, 'start');
  assert.equal(matchIntent('ਮੈਂ ਠੀਕ ਹਾਂ', C).intent, 'ok');
  assert.equal(matchIntent('நான் நல்லா இருக்கேன்', C).intent, 'ok');
  assert.equal(matchIntent('உதவி', C).intent, 'help');
});

test('ordinary answers do not trigger commands', () => {
  for (const t of ['आज ढाबे पे दाल रोटी खाई', 'चाय पी थी अभी', 'बच्चे आठ में हैं', 'gaana sun raha hoon']) {
    assert.equal(matchIntent(t, C, ['break', 'help']).intent, null, t);
  }
});

test('allowed list restricts intents', () => {
  assert.equal(matchIntent('साथी चलो', C, ['ok']).intent, null);
});

test('yes / no, with "no" winning', () => {
  assert.equal(parseYesNo('हाँ सही है', data.yes, data.no), 'yes');
  assert.equal(parseYesNo('haan ji', data.yes, data.no), 'yes');
  assert.equal(parseYesNo('सही नहीं है', data.yes, data.no), 'no');
  assert.equal(parseYesNo('nahi galat', data.yes, data.no), 'no');
  assert.equal(parseYesNo('ਹਾਂਜੀ', data.yes, data.no), 'yes');
  assert.equal(parseYesNo('சரி', data.yes, data.no), 'yes');
  assert.equal(parseYesNo('मेरा नाम', data.yes, data.no), null);
});

test('language names in any script', () => {
  assert.equal(parseLanguage('हिंदी', data.languageNames), 'hi');
  assert.equal(parseLanguage('Punjabi', data.languageNames), 'pa');
  assert.equal(parseLanguage('तमिल में', data.languageNames), 'ta');
  assert.equal(parseLanguage('पता नहीं', data.languageNames), null);
});

test('phone numbers: digits, words, double, +91', () => {
  assert.deepEqual(parsePhone('98765 43210'), { ok: true, digits: '9876543210' });
  assert.equal(parsePhone('नौ आठ सात छह पांच चार तीन दो एक शून्य').digits, '9876543210');
  assert.equal(parsePhone('nau aath double saat chhe paanch chaar teen do ek').digits, '9877654321');
  assert.equal(parsePhone('+91 98765 43210').digits, '9876543210');
  assert.equal(parsePhone('०९८७६५४३२१०').digits, '9876543210');
  assert.equal(parsePhone('12345').ok, false);
  // Regression (bug bash P2-3): English digits heard in Devanagari
  assert.equal(parsePhone('नाइन एट सेवन सिक्स फाइव फोर थ्री टू वन ज़ीरो').digits, '9876543210');
  assert.equal(parsePhone('1234567890').ok, false);
  assert.equal(spellDigits('9876543210'), '9 8 7 6 5, 4 3 2 1 0');
});

test('names strip filler words', () => {
  assert.equal(parseName('मेरा नाम राजू है').name, 'राजू');
  assert.equal(parseName('main raju hoon').name, 'Raju');
  assert.equal(parseName('Raju').name, 'Raju');
  assert.equal(parseName('है').ok, false);
  // Regression (bug bash P2-1)
  assert.equal(parseName('I am Raju').name, 'Raju');
  assert.equal(parseName('राजू बोल रहा हूँ').name, 'राजू');
  assert.equal(parseName('राम प्रसाद यादव').name, 'राम प्रसाद यादव');
  const long = parseName('Chandrasekharan Venkataraghavan');
  assert.ok(long.ok);
  assert.ok(long.name.length <= 30);
});

test('routes in Hindi, Hinglish and Tamil, matched to presets', () => {
  const r = parseRoute('नागपुर से हैदराबाद जा रहा हूं');
  assert.equal(r.from, 'नागपुर');
  assert.equal(r.to, 'हैदराबाद');
  assert.equal(matchRoute(r, stops.routes).id, 'nh44-ngp-hyd');
  assert.equal(matchRoute(parseRoute('nagpur se haidrabad'), stops.routes).id, 'nh44-ngp-hyd');
  const ta = parseRoute('சென்னையிலிருந்து பெங்களூர்');
  assert.ok(ta.from && ta.to, JSON.stringify(ta));
  assert.equal(matchRoute(ta, stops.routes)?.id, 'nh48-che-blr');
  // Regression (bug bash P2-2): chandrabindu tail word stripped
  assert.equal(parseRoute('पुणे से बेंगलुरु जा रहा हूँ').to, 'बेंगलुरु');
  const unknown = parseRoute('पुणे से नासिक');
  assert.equal(matchRoute(unknown, stops.routes), null);
  assert.ok(unknown.ok);
});

test('next stop ahead on the route', () => {
  const r = stops.routes[0];
  const s = nextStop(r, 40);
  assert.equal(s.km, 48);
  assert.equal(s.distanceKm, 8);
  assert.equal(nextStop(r, 10_000), null);
  assert.equal(nextStop(null, 1), null);
});

test('fill and similarity helpers', () => {
  assert.equal(fill('{name} भाई, {x}', { name: 'राजू' }), 'राजू भाई, ');
  assert.equal(similarity('theek', 'thik') >= 0.6, true);
});
