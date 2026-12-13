// docker-compose.yml works on every Compose v2 with or without a .env; empty values mean "not set".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { twilioConfigured, createAlertService } from '../alerts.js';
import { configBody } from '../server.js';

const compose = readFileSync(new URL('../docker-compose.yml', import.meta.url), 'utf8');

test('compose uses interpolation with empty defaults, not env_file (which needs Compose >= 2.24)', () => {
  assert.doesNotMatch(compose, /env_file|required:/);
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'DEMO_CONTACT']) assert.match(compose, new RegExp(`- ${k}=\\$\\{${k}:-\\}`));
  assert.match(compose, /- PORT=3000/);
});

test('empty strings from compose are "not set": no SMS, no demo contact, nothing fetched', async () => {
  const env = { TWILIO_ACCOUNT_SID: '', TWILIO_AUTH_TOKEN: '', TWILIO_FROM: '', DEMO_CONTACT: '', PORT: '3000' };
  assert.equal(twilioConfigured(env), false);
  assert.deepEqual(configBody(env), { sms: 'key not set', demoContact: false });
  let n = 0;
  const svc = createAlertService({ env, fetchImpl: async () => { n++; return { ok: true, status: 201, json: async () => ({}) }; } });
  const base = { tripId: 'c1', name: 'Ramesh', reason: 'no-answer', route: 'NH44', km: 3, time: Date.now() };
  assert.equal((await svc.send({ ...base, alertId: 'c1', contact: '9812345610' })).state, 'key-not-set');
  assert.equal((await svc.send({ ...base, alertId: 'c2', tripId: 'c2', contact: '9876543210', demo: true })).state, 'demo-off');
  assert.equal(n, 0);
});
