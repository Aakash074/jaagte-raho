// Guard: product wording the team retired must not come back anywhere in the repo.
// The phrases are base64-encoded here so this file does not trip its own check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const BANNED = ['4KSw4KS+4KSkIOCkleCkviDgpLjgpL7gpKXgpYA=', 'cmFhdCBrYSBzYWF0aGk=', '4Kiw4Ki+4KikIOCopuCoviDgqLjgqL7gqKXgqYA=', 'aHVtc2FmYXI=', '4KS54KSu4KS44KSr4KS84KSw', '4KS54KSu4KS44KSr4KSw', 'Y28tZHJpdmVy', 'Y29kcml2ZXI=', 'c2FhdGhp', '4KS44KS+4KSl4KWA', '4Ki44Ki+4Kil4KmA', '4K6a4K6+4K6k4K+N4K6k4K6/', 'S2VlcCB0YWxraW5nLCBrZWVwIGdvaW5n', 'TmlnaHQtZHJpdmUgY28tZHJpdmVy'].map((b) => Buffer.from(b, 'base64').toString());
const SKIP = new Set(['.git', 'node_modules']);

function* files(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* files(p);
    else if (/\.(js|json|html|css|md|yml|yaml|txt|example)$|Dockerfile$/.test(p)) yield p;
  }
}

test('retired names and descriptors appear nowhere in the repo', () => {
  const hits = [];
  for (const f of files(ROOT)) {
    const text = readFileSync(f, 'utf8').toLowerCase();
    for (const w of BANNED) if (text.includes(w.toLowerCase())) hits.push(`${f.replace(ROOT, '')}: ${BANNED.indexOf(w)}`);
  }
  assert.deepEqual(hits, []);
});
