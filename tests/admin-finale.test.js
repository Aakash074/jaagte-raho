// Finale admin tasks: Kannada in the language question, admin language, no "sample" wording.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const D = JSON.parse(readFileSync(new URL('../public/lines.json', import.meta.url)));

test('the language question offers Kannada in every language', () => {
  const kn = { en: /Kannada/, hi: /कन्नड़/, pa: /ਕੰਨੜ/, ta: /கன்னடம்/, kn: /ಕನ್ನಡ/ };
  for (const [l, re] of Object.entries(kn)) assert.match(D.lines[l].langAsk, re, l);
});
