// Demo names: Ramesh Yadav (demo driver, called "ji", never "bhai" by default), Sunita (his wife, the
// emergency contact), fleet sample drivers and a fictional fleet company. The retired demo names are
// base64-encoded here so this file does not trip its own check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const D = JSON.parse(readFileSync(join(ROOT, 'public/lines.json'), 'utf8'));
const LANGS = Object.keys(D.langs);
const OLD = ["UmFqdQ==","4KSw4KS+4KSc4KWC","4Kiw4Ki+4Kic4KmC","4K6w4K6+4K6c4K+B","4LKw4LK+4LKc4LOB","TXVubmk=","4KSu4KWB4KSo4KWN4KSo4KWA","4Kiu4KmB4Kmw4Kio4KmA","4K6u4K+B4K6p4K+N4K6p4K6/","4LKu4LOB4LKo4LON4LKo4LK/","UGF0ZWwgUm9hZHdheXM="].map((b) => Buffer.from(b, 'base64').toString());

function* files(dir) {
  for (const name of readdirSync(dir)) {
    if (['.git', 'node_modules', 'voice'].includes(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* files(p);
    else if (/\.(js|mjs|json|html|md|css)$/.test(p)) yield p;
  }
}

test('no retired demo names anywhere in public/, tests/, lib/, scripts/ or the README', () => {
  const hits = [];
  for (const dir of ['public', 'tests', 'lib', 'scripts']) for (const f of files(join(ROOT, dir))) {
    const t = readFileSync(f, 'utf8');
    for (const w of OLD) if (t.includes(w)) hits.push(`${f.replace(ROOT, '')}: ${OLD.indexOf(w)}`);
  }
  for (const f of ['README.md', 'alerts.js', 'server.js']) { try { const t = readFileSync(join(ROOT, f), 'utf8'); for (const w of OLD) if (t.includes(w)) hits.push(`${f}: ${OLD.indexOf(w)}`); } catch {} }
  assert.deepEqual(hits, []);
});

test('demo driver, contact, honorific and fleet names exist in every language', () => {
  for (const l of LANGS) {
    assert.ok(D.demoName[l] && D.demoContactName[l], l);
    assert.ok(!['bhai', 'भाई', 'ਵੀਰੇ', 'அண்ணா', 'ಅಣ್ಣ'].includes(D.langs[l].honorific), `${l}: default honorific is respectful`);
    assert.ok(D.ui[l].stateOk && D.ui[l].endTrip, l);
  }
  assert.equal(D.demoName.en, 'Ramesh'); assert.equal(D.demoContactName.hi, 'सुनीता');
  assert.deepEqual(D.fleetDrivers, ['Ramesh Yadav', 'Gurpreet Singh', 'Senthil Kumar', 'Manjunath Gowda']);
  assert.equal(D.fleetCompany, 'Shree Ganesh Transport');
  assert.equal(D.ui.hi.escInTo.replace('{n}', '13').replace('{who}', D.demoContactName.hi), '13 सेकंड में सुनीता को मैसेज जाएगा');
});
