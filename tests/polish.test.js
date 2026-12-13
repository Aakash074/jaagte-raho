// Share-ready polish: metadata, icons, judge-readable log wording in all four languages.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url));
const html = read('../public/index.html').toString();
const app = read('../public/app.js').toString();
const D = JSON.parse(read('../public/lines.json'));

test('share metadata and icons', () => {
  for (const re of [/<title>Jaagte Raho — With you to every stop<\/title>/, /og:title/, /og:description/, /og:type" content="website"/, /og:url" content="https:\/\/jaagte-raho-mu\.vercel\.app"/,
    /og:image" content="https:\/\/jaagte-raho-mu\.vercel\.app\/og\.png"/, /twitter:card" content="summary_large_image"/, /apple-touch-icon\.png/, /favicon\.ico/]) assert.match(html, re);
  const png = read('../public/og.png');
  assert.equal(png.readUInt32BE(16), 1200); assert.equal(png.readUInt32BE(20), 630);
  assert.equal(read('../public/apple-touch-icon.png').readUInt32BE(16), 180);
  assert.equal(read('../public/favicon.ico').readUInt16LE(2), 1); // an ICO file
});

test('trip-log wording is judge-readable and localised', () => {
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) {
    const t = D.ui[l].logText;
    for (const k of ['smsPreview', 'alarmTapped', 'alarmCancelled', 'noAnswer']) assert.ok(t[k], `${l}.${k}`);
    for (const k of ['none', 'twilio', 'public']) assert.ok(t.sms[k], `${l}.sms.${k}`);
    assert.ok(D.ui[l].openInChrome && D.ui[l].copyLink);
    assert.doesNotMatch(D.ui[l].errors['mic-denied'][1], /lock icon/i);
  }
  assert.equal(D.ui.en.logText.smsPreview, 'SMS preview shown (demo, nothing sent)');
  assert.equal(D.ui.en.logText.sms.public, 'off on public demo');
  assert.doesNotMatch(app, /cancelAlarm\('\(tapped मैं/); // no Hindi label in other languages' logs
  assert.match(app, /e\.missed \? LT\(\)\.noAnswer/);
  assert.match(html, /id="scoreNum" class="odo" aria-hidden="true"><\/span><span id="scoreSr" class="sr-only" aria-live="polite">/);
});
