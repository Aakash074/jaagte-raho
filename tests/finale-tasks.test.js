// Finale small tasks (10:00 batch): help button, contact name, screen-on, quiet mic, trip end, timer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const LANGS = ['en', 'hi', 'pa', 'ta', 'kn'];
const fn = (name) => { const i = app.indexOf(`function ${name}(`); return app.slice(i, app.indexOf('\n}\n', i)); };

test('1: the Help button takes the same path as saying "madad", with the spoken confirm and 112 / contact calls', () => {
  for (const id of ['helpBtn', 'helpPanel', 'call112', 'callContact']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(fn('askedHelp'), /handleCommand\(S\.data\.commands\.help\[0\], \['help'\]\)/);
  assert.equal(D.commands.help[0], 'madad');
  assert.match(fn('idle'), /if \(S\.helpAsked\) return askedHelp\(\);/);
  // the confirm is still asked before any SMS
  const help = app.slice(app.indexOf("} else if (m.intent === 'help') {"), app.indexOf("} else if (m.intent === 'ok') {"));
  assert.ok(help.indexOf('askConfirm()') < help.indexOf("escalate('help'"));
  assert.match(help, /showHelpCalls\(true\)/); assert.match(help, /finally \{ showHelpCalls\(false\); \}/);
  const calls = fn('showHelpCalls');
  assert.match(calls, /if \(demo\) a112\.removeAttribute\('href'\); else a112\.href = 'tel:112';/); // never dialled from the demo
  for (const l of LANGS) for (const k of ['helpBtn', 'helpQueued', 'call112', 'callContact', 'yourContact']) assert.ok(D.ui[l][k], `${l}.${k}`);
  assert.equal(D.ui.hi.helpBtn, 'मदद');
});

test('2: the alarm SMS line names the contact and reuses the same countdown (#alarmSmsLine)', () => {
  assert.match(html, /<span id="alarmSmsLine"><\/span>/);
  assert.match(app, /\$\('alarmSmsLine'\)\.textContent = fill\(U\(\)\.escInTo, \{ n: left, who: contactName\(\) \}\)/);
  // the countdown value is the one already computed from a.escalateAt: no timing change
  const tick = app.slice(app.indexOf('function renderTick()'), app.indexOf("$('alarmSmsLine')"));
  assert.match(tick, /const left = Math\.ceil\(Math\.max\(0, a\.escalateAt - now\) \/ 1000\);/);
  for (const l of LANGS) { assert.match(D.ui[l].escInTo, /\{n\}/); assert.match(D.ui[l].escInTo, /\{who\}/); }
  assert.equal(D.ui.hi.escInTo.replace('{n}', '13').replace('{who}', D.demoContactName.hi), '13 सेकंड में सुनीता को मैसेज जाएगा');
  assert.match(app, /contactName: S\.data\.demoContactName\?\.\[S\.lang\]/);
});

test('3: no wake lock (missing or released) shows "screen on" with a one-tap retry', () => {
  const w = fn('requestWakeLock');
  assert.match(w, /if \(!\('wakeLock' in navigator\)\) throw/);
  assert.match(w, /addEventListener\?\.\('release'/);
  assert.match(w, /screenOnBanner\(\)/);
  assert.match(fn('screenOnBanner'), /\{ label: U\(\)\.screenOnRetry, run: requestWakeLock \}/);
  for (const l of LANGS) { assert.equal(D.ui[l].screenOn.length, 2); assert.ok(D.ui[l].screenOnRetry); }
  assert.equal(D.ui.hi.screenOn[0], 'स्क्रीन चालू रखो');
});

test('4: a faint voice for 3 replies in a row shows "keep the phone closer"; mic-blocked copy is in his language', () => {
  const q = fn('quietCheck');
  assert.match(q, /if \(ratio == null\) return;/); // not measurable: skipped
  assert.match(app, /const QUIET_RATIO = 0\.4, QUIET_REPLIES = 3;/);
  assert.match(app, /quietCheck\(res\.loudnessRatio\);/);
  for (const l of LANGS) assert.equal(D.ui[l].quietMic.length, 2);
  assert.equal(D.ui.hi.quietMic[1], 'आवाज़ कम है, फ़ोन पास रखो।');
  for (const l of ['hi', 'pa', 'ta']) for (const k of ['mic', 'micUnavailable', 'micLost', 'micAllow']) {
    assert.ok(D.ui[l].banners[k] && D.ui[l].banners[k] !== D.ui.en.banners[k], `${l}.banners.${k}`);
  }
  for (const l of ['hi', 'pa', 'ta']) assert.notEqual(D.ui[l].errors['mic-denied'][1], D.ui.en.errors['mic-denied'][1]);
});

test('5: End trip shows #tripEnd (thanks, time driven, stops, alarms) before My trips, with a link to it', () => {
  for (const id of ['tripEnd', 'tripEndTitle', 'tripEndTime', 'tripEndStops', 'tripEndAlarms', 'tripEndTrips', 'tripEndClose']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(fn('endTrip'), /if \(ended\) showTripEnd\(ended, who\);/);
  assert.doesNotMatch(fn('endTrip'), /openTrips\(/);
  assert.match(fn('showTripEnd'), /\$\('tripEndTrips'\)\.onclick = \(\) => \{ showScreen\('screenStart'\); openTrips\(\{ ended \}\); \};/);
  for (const l of LANGS) for (const k of ['title', 'time', 'stops', 'alarms', 'trips', 'close']) assert.ok(D.ui[l].tripEnd[k], `${l}.${k}`);
});

test('6: #tripTimer shows elapsed time; End trip by tap needs a second tap within 5 s', () => {
  assert.match(html, /<p id="tripTimer"[^>]*hidden><\/p>/);
  assert.match(fn('renderClock'), /fill\(U\(\)\.tripTimer, \{ t: txt \}\)/);
  assert.match(app, /\$\('endTripBtn'\)\.onclick = tapEndTrip;/);
  const t = fn('tapEndTrip');
  assert.match(t, /Date\.now\(\) - S\.endArmedAt < END_TAP_MS\) \{[^}]*return endTrip\(\);/);
  assert.match(app, /const END_TAP_MS = 5000;/);
  for (const l of LANGS) { assert.match(D.ui[l].tripTimer, /\{t\}/); assert.ok(D.ui[l].endTripTapAgain); }
});

test('End trip is on the live screen too (#endTripLive), with the same tap-twice confirm, hidden during the alarm', () => {
  assert.match(html, /<button id="endTripLive" class="secondary[^"]*" type="button" hidden>/);
  assert.match(app, /\$\('endTripLive'\)\.onclick = tapEndTrip;/);
  assert.match(app, /\$\('endTripLive'\)\.hidden = !\(S\.phase === 'trip' && !tr\.alarm\);/);
  const e2e = readFileSync(new URL('./e2e/typed-demo.mjs', import.meta.url), 'utf8');
  assert.match(e2e, /await tap\('#endTripLive'\); await sleep\(300\); await tap\('#endTripLive'\);/);
});

test('Forget is off the start screen: account line and forget live under My data in the menu, with a tap-twice confirm', () => {
  const start = html.slice(html.indexOf('id="screenStart"'), html.indexOf('</section>', html.indexOf('id="screenStart"')));
  assert.doesNotMatch(start, /authWho|memForget/);
  const log = html.slice(html.indexOf('<aside id="log"'));
  assert.match(log, /id="myData"[\s\S]*id="authWho"/);
  const auth = readFileSync(new URL('../public/auth.js', import.meta.url), 'utf8');
  assert.match(auth, /if \(!forgetArmed \|\| Date\.now\(\) - forgetArmed > 5000\) \{/);
  assert.equal(D.memory.hi.forgetNote, 'तारा की याद, सफ़र की गिनती और खाता मिटा दें।');
  assert.equal(D.memory.hi.myData, 'मेरा डेटा');
});
