// Language r8: break confirm and consent are structural; copy and localisation contracts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseConfirm, alarmDecision, saysNotOk, matchIntent } from '../public/lib/intent.js';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const app = read('../public/app.js');
const D = JSON.parse(read('../public/lines.json'));

test('break confirm: "I am fine / no need" is never a yes (it would pause check-ins while he drives)', () => {
  for (const t of ['main theek hoon', 'ठीक हूँ भाई', 'ਮੈਂ ਠੀਕ ਆਂ', "I'm fine", "I'm good", 'leave it', 'later', 'baad mein', 'chalte raho', 'haan main theek hoon', 'ok fine']) assert.notEqual(parseConfirm(t, { mode: 'break' }), 'yes', t);
  for (const t of ['haan', 'theek hai', 'ruko', 'haan ruk jaate hain', 'ok', 'சரி']) assert.equal(parseConfirm(t, { mode: 'break' }), 'yes', t);
});

test('consent: "fine / alright / no problem / koi baat nahi" are a yes; only a refusal is a no; unsure never ends setup', () => {
  for (const t of ["it's fine", 'fine', 'alright', 'no problem', 'koi baat nahi', 'haan', 'theek hai', 'ਕੋਈ ਗੱਲ ਨਹੀਂ', 'சரி']) assert.equal(parseConfirm(t, { mode: 'consent' }), 'yes', t);
  for (const t of ['nahi', 'no', 'mat karo', 'வேண்டாம்', "I don't agree"]) assert.equal(parseConfirm(t, { mode: 'consent' }), 'no', t);
  for (const t of ['hmm', 'pata nahi', 'kya?']) assert.equal(parseConfirm(t, { mode: 'consent' }), null, t);
  assert.match(app, /askConfirm\('consent'\)/);
  const step = app.slice(app.indexOf('async function stepConsent'), app.indexOf('async function runSetup'));
  assert.match(step, /if \(\+\+nos >= 2\) break;/); // only two explicit refusals end setup
});

test('consent line says the SMS carries the time and that what he says is kept in the trip log on this phone', () => {
  assert.match(D.lines.en.consent, /and the time\. What you say is saved in the trip log on this phone/);
  assert.match(D.lines.hi.consent, /और समय/); assert.match(D.lines.hi.consent, /लॉग में सेव/);
  assert.match(D.lines.pa.consent, /ਟਾਈਮ/); assert.match(D.lines.pa.consent, /ਲੌਗ/);
  assert.match(D.lines.ta.consent, /நேரமும்/); assert.match(D.lines.ta.consent, /லாக்/);
  for (const l of ['hi', 'pa', 'ta']) assert.doesNotMatch(D.lines[l].consent, /\(/, `${l}: no spoken parentheses`);
});

test('new phrases: Latin-script help loanwords, sleepy idioms, "chalo ek minute ruko" is not start', () => {
  assert.equal(alarmDecision('accident ஆயிடுச்சு', D.commands), 'help');
  assert.equal(alarmDecision('accident ho gaya', D.commands), 'help');
  for (const t of ['running on fumes, bhai', "I'm knackered", 'आँखें भारी हो रही हैं']) assert.equal(saysNotOk(t), true, t);
  assert.equal(matchIntent('chalo ek minute ruko', D.commands, ['start']).intent, null);
  assert.equal(matchIntent("let's roll", D.commands, ['start']).intent, 'start');
});

test('copy: demo preview, Tamil baseline, offline and speech lines, paused and step-down', () => {
  assert.match(D.ui.ta.sms.demoPreview, /குடுத்த நம்பருக்கு போயிருக்கும்/);
  assert.match(D.ui.hi.sms.demoPreview, /के दिए नंबर पे/); assert.match(D.ui.pa.sms.demoPreview, /ਦੇ ਦਿੱਤੇ ਨੰਬਰ ਤੇ/);
  assert.equal(D.ui.ta.baselineSet, 'உங்க வழக்கமான பேச்சு வேகம் தெரிஞ்சுக்கிட்டேன்');
  assert.doesNotMatch(JSON.stringify(D.ui.hi), /आपकी सफ़र/);
  assert.match(D.lines.en.network, /No internet/); assert.match(D.lines.hi.network, /नेट नहीं चल रहा/); assert.match(D.lines.ta.network, /நெட் இல்ல/);
  assert.equal(D.ui.en.speechUnreachable, "Can't make out your words — speech service not reachable");
  assert.equal(D.ui.hi.offlinePaused, 'सवाल बंद'); assert.equal(D.ui.pa.offlinePaused, 'ਸਵਾਲ ਬੰਦ');
  assert.equal(D.ui.en.stepDown, 'One quick reply brings this down a step');
});

test('every banner label and error text comes from lines.json in all four languages', () => {
  for (const l of ['en', 'hi', 'pa', 'ta']) {
    for (const k of ['noVoice', 'mic', 'micUnavailable', 'micLost', 'micAllow', 'hidden', 'offline', 'speech', 'sound', 'sms']) assert.ok(D.ui[l].banners[k], `${l}.banners.${k}`);
    for (const k of ['unsupported', 'insecure', 'mic-denied', 'no-mic', 'other-tab', 'consent', 'error']) assert.equal(D.ui[l].errors[k].length, 2, `${l}.errors.${k}`);
  }
  // no hard-coded English banner label left at a call site
  assert.doesNotMatch(app.replace(/const UB_EN = [^\n]+/, ''), /banner\('[a-z]+', '[a-z]+', '(No voice|Microphone|Offline|Speech|Sound|Tab was hidden|SMS)'/);
  assert.match(app, /t\.lang = S\.lang;/);
});
