// Mix theme, driver start screen: voice-first language pill, no language row, no score, no loanwords or "sample" labels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url), 'utf8'));
const start = html.match(/<section id="screenStart"[\s\S]*?<\/section>/)[0];

test('start screen: no language button row, only the compact pill', () => {
  assert.doesNotMatch(start, /lang-pick|role="radiogroup"|data-lang=/);
  assert.match(start, /id="langPill"/);
  // the full language list (all languages in lines.json) lives once, in the ☰ sheet
  const pick = html.match(/<div id="langPick"[\s\S]*?<\/div>/)[0];
  for (const l of Object.keys(D.langs)) assert.match(pick, new RegExp(`data-lang="${l}"`));
  assert.ok(html.indexOf('id="langPick"') > html.indexOf('id="settingsSheet"'));
});

test('start screen: no score gauge and no sample labels; Tara\'s orb instead', () => {
  assert.doesNotMatch(start, /startDial|odo|\/100|sample|नमूना/i);
  assert.match(start, /id="startOrb"/);
});

const DRIVER_UI = ['startOwn', 'resume', 'demoCta', 'heroSub', 'tagline', 'langAskShort', 'stateOk', 'stateFirm', 'endTrip', 'endTripLabel', 'endTripTapAgain',
  'settingsTitle', 'settingsLang', 'settingsDark', 'settingsLog', 'helpBtn', 'okBtn', 'listening', 'speaking', 'escInTo'];
const LOAN = /ट्रिप|डेमो|लॉगिन|सेटिंग|ਟ੍ਰਿਪ|ਡੈਮੋ|ਲੌਗਇਨ|ਸੈਟਿੰਗ|ட்ரிப்|டெமோ|லாகின்|ಟ್ರಿಪ್|ಡೆಮೋ|ಲಾಗಿನ್|ಸೆಟ್ಟಿಂಗ್|नमूना|ਨਮੂਨਾ|மாதிரி|ಮಾದರಿ/;

test('driver-path strings: no English loanwords (trip, demo, login, settings) and no "sample" in any Indian language', () => {
  for (const l of Object.keys(D.langs)) {
    if (l === 'en') continue;
    const u = D.ui[l];
    const strings = [...DRIVER_UI.map((k) => u[k]), ...Object.values(u.tripEnd || {}), D.trips[l]?.open, D.trips[l]?.title];
    for (const s of strings) if (typeof s === 'string') assert.doesNotMatch(s, LOAN, `${l}: ${s}`);
  }
  assert.equal(D.trips.hi.open, 'मेरे सफ़र');
  assert.equal(D.ui.hi.heroSub, 'एक बार दबाओ, फिर सब बोलकर।');
  assert.equal(D.ui.hi.langAskShort, 'बोलो, कौन सी भाषा?');
});

test('theme: light by default; the pill asks by voice first', () => {
  assert.match(html, /<html lang="en" data-theme="day">/);
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /langPill'\)\?\.addEventListener\('click', async[\s\S]*?await askLanguage\(\)/);
});
