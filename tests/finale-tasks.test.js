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
