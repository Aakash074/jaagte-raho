import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, applyBand, applyMiss } from '../public/lib/levels.js';

test('starts steady', () => assert.equal(initialState().level, 'steady'));

test('steady -> amber on mid, -> red on bad', () => {
  assert.equal(applyBand(initialState(), 'mid').level, 'amber');
  assert.equal(applyBand(initialState(), 'bad').level, 'red');
  assert.equal(applyBand(initialState(), 'steady').level, 'steady');
});

test('amber: second mid in a row goes red; steady band recovers', () => {
  let s = applyBand(initialState(), 'mid');
  assert.equal(s.level, 'amber');
  const back = applyBand(s, 'steady');
  assert.equal(back.level, 'steady');
  assert.ok(back.improved);
  s = applyBand(s, 'mid');
  assert.equal(s.level, 'red');
  assert.ok(s.worsened);
});

test('red recovers one step at a time', () => {
  let s = { level: 'red', midStreak: 0 };
  assert.equal(applyBand(s, 'mid').level, 'red');
  assert.equal(applyBand(s, 'bad').level, 'red');
  s = applyBand(s, 'steady');
  assert.equal(s.level, 'amber');
  assert.ok(s.improved);
  assert.equal(applyBand(s, 'steady').level, 'steady');
});

test('calibration never changes the level', () => {
  const s = applyBand(initialState(), 'bad', { calibrating: true });
  assert.equal(s.level, 'steady');
  assert.equal(s.changed, false);
});

test('a miss goes red from anywhere', () => {
  for (const level of ['steady', 'amber', 'red']) assert.equal(applyMiss({ level, midStreak: 1 }).level, 'red');
});
