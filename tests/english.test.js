// English intents mirror the Hindi usage cases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchIntent, parseYesNo, parseName, parsePhone, parseRoute, matchRoute } from '../public/lib/intent.js';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));
const S = JSON.parse(readFileSync(new URL('../public/stops.json', import.meta.url)));
const alarm = (t) => { const i = matchIntent(t, D.commands, ['ok', 'okAlarm', 'help']).intent; return i === 'okAlarm' ? 'ok' : i; };
const idle = (t) => matchIntent(t, D.commands, ['break', 'help', 'ok']).intent;
const answer = (t) => matchIntent(t, D.commands, ['help', 'break'], { inAnswer: true }).intent;
const start = (t) => matchIntent(t, D.commands, ['start']).intent;
const yn = (t) => parseYesNo(t, D.yes, D.no);

test('English commands', () => {
  for (const t of ['start', "let's go", 'Start the trip']) assert.equal(start(t), 'start', t);
  for (const t of ["I'm fine", 'I am fine', "I'm awake", 'im okay']) assert.equal(alarm(t), 'ok', t);
  for (const t of ['okay', 'all good', 'fine']) assert.equal(alarm(t), 'ok', t);
  for (const t of ['take a break', 'I need a break', 'tea break']) assert.equal(idle(t), 'break', t);
  for (const t of ['help', 'emergency', 'help me', 'call home']) assert.equal(idle(t), 'help', t);
});

test('English negation and look-alike guards', () => {
  for (const t of ["I'm not fine", 'I am not okay', "I don't feel fine"]) assert.equal(alarm(t), null, t);
  assert.equal(idle("don't take a break"), null);
  assert.equal(start('not start'), null);
  assert.equal(idle('the helper came with me'), null);
  assert.equal(answer('the brake failed on the ghat'), null);
  assert.equal(answer('my helper knows the road well'), null);
  assert.equal(idle('okay'), null); // alarm-only word does not force check-ins
});

test('English yes / no', () => {
  for (const t of ['yes', 'yeah sure', 'correct', "that's right", 'no problem']) assert.equal(yn(t), 'yes', t);
  for (const t of ['no', 'nope', 'not right', 'wrong']) assert.equal(yn(t), 'no', t);
});

test('English setup answers', () => {
  assert.equal(parseName('My name is Raju').name, 'Raju');
  assert.equal(parseName("I'm Raju").name, 'Raju');
  assert.equal(parsePhone('nine eight seven six five four three two one zero').digits, '9876543210');
  assert.equal(parsePhone('nine eight double seven six five four three two one').digits, '9877654321');
  const r = parseRoute('I am going from Nagpur to Hyderabad');
  assert.equal(matchRoute(r, S.routes).id, 'nh44-ngp-hyd');
});
