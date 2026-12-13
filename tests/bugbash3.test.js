// Finale bug-bash 3 fixes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));

test('bug-bash 3 P0-1: on the public demo, help → yes says the demo line, never "message didn\'t go"', () => {
  for (const l of ['en', 'hi', 'pa', 'ta']) assert.match(D.lines[l].alertDemo, /\{contact\}/, l);
  assert.equal(D.lines.hi.alertDemo.replace('{contact}', 'सुनीता'), 'डेमो है, असली सफ़र में ये मैसेज सुनीता को जाता।');
  assert.match(app, /state === 'demo-off' \? fill\(L\(\)\.alertDemo, \{ contact: contactName\(\) \}\)/);
  assert.equal((app.match(/alertLine\(/g) || []).length, 3); // the three places that report the SMS
  assert.doesNotMatch(app, /out\.state === 'sent' \? L\(\)\.alertSent : L\(\)\.alertNotSent/);
  assert.doesNotMatch(app, /\} else await say\(L\(\)\.alertNotSent/);
});

test('bug-bash 3 P1-1: Help shows 112 / contact at once, the alarm clears a queued help, button sits above the SMS card', () => {
  const tap = app.slice(app.indexOf('function tapHelp()'), app.indexOf('\n}\n', app.indexOf('function tapHelp()')));
  assert.ok(tap.indexOf('showHelpCalls(true)') > 0 && tap.indexOf('showHelpCalls(true)') < tap.indexOf('S.inCheckin'));
  const raise = app.slice(app.indexOf('async function raiseAlarm'), app.indexOf('\n}\n', app.indexOf('async function raiseAlarm')));
  assert.match(raise, /S\.helpAsked = false; showHelpCalls\(false\);/);
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.ok(html.indexOf('id="helpBtn"') < html.indexOf('id="whyPhoneSlot"'), 'help above the Why / SMS preview slot on the phone');
});
