// Finale bug-bash 2: flow fixes (logic and markup hooks only).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const fn = (name) => { const i = app.indexOf(`function ${name}(`); return app.slice(i, app.indexOf('\n}\n', i)); };

test('P1-3: End trip and the error screen release a pending tap / type answer (no 8 s dead demo button)', () => {
  assert.match(fn('endTrip'), /stopHearing\(\)/);
  assert.match(fn('showFatal'), /stopHearing\(\)/);
  assert.match(fn('stopHearing'), /TI\.cancel\(\)/);
});
