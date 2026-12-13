// Installable app: manifest, icons, service worker shell and the network-only API rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from '../server.js';

const PUB = new URL('../public/', import.meta.url).pathname;
const manifest = JSON.parse(readFileSync(join(PUB, 'manifest.webmanifest'), 'utf8'));
const sw = readFileSync(join(PUB, 'sw.js'), 'utf8');
const html = readFileSync(join(PUB, 'index.html'), 'utf8');
const pngSize = (f) => { const b = readFileSync(f); assert.equal(b.toString('ascii', 1, 4), 'PNG'); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
const shell = () => JSON.parse(sw.match(/const SHELL = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"').replace(/,\s*\]/, ']'));

test('manifest has the install fields', () => {
  assert.equal(manifest.name, 'Jaagte Raho');
  assert.equal(manifest.short_name, 'Jaagte Raho');
  assert.equal(manifest.start_url, '/?source=pwa');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.orientation, 'portrait');
  const css = readFileSync(join(PUB, 'styles.css'), 'utf8');
  assert.ok(css.includes(`--bg-1: ${manifest.theme_color}`), 'theme_color is the dark --bg-1 token');
  assert.ok(css.includes(`--bg-0: ${manifest.background_color}`), 'background_color is the dark --bg-0 token');
  assert.ok(html.includes(`<meta name="theme-color" content="${manifest.theme_color}">`));
});

test('manifest icons exist at their declared sizes, incl. a 512 maskable', () => {
  const want = [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']];
  for (const [sizes, purpose] of want) {
    const icon = manifest.icons.find((i) => i.sizes === sizes && i.purpose === purpose);
    assert.ok(icon, `${sizes} ${purpose}`);
    assert.equal(icon.type, 'image/png');
    const [w, h] = pngSize(join(PUB, icon.src));
    assert.equal(`${w}x${h}`, sizes);
  }
});

test('index.html links the manifest, iOS tags, install button and pwa.js', () => {
  for (const s of ['<link rel="manifest" href="manifest.webmanifest">', '<link rel="apple-touch-icon"', 'name="apple-mobile-web-app-capable" content="yes"',
    'name="apple-mobile-web-app-status-bar-style" content="black-translucent"', 'name="apple-mobile-web-app-title" content="Jaagte Raho"',
    'id="installBtn"', '<script src="pwa.js" defer></script>']) assert.ok(html.includes(s), s);
  // the install button sits on the start screen only
  const start = html.slice(html.indexOf('id="screenStart"'), html.indexOf('</section>', html.indexOf('id="screenStart"')));
  assert.ok(start.includes('id="installBtn"'));
});

test('sw.js: versioned cache, skipWaiting + clients.claim, /api/ never cached', () => {
  assert.match(sw, /const VERSION = '[^']+';/);
  assert.match(sw, /const CACHE = `jr-\$\{VERSION\}`/);
  assert.ok(sw.includes('skipWaiting()') && sw.includes('clients.claim()'));
  assert.ok(sw.includes("url.pathname.startsWith('/api/')"));
  assert.match(sw, /if \(isApi\(url\)\) return;/, 'API requests are not intercepted');
  assert.match(sw, /if \(req\.method !== 'GET'\) return;/, 'POSTs are not intercepted');
  assert.ok(!shell().some((u) => u.startsWith('/api')), 'no API route in the precache');
  assert.ok(!/location\.reload|clients\.navigate/.test(sw), 'the worker never reloads a page by itself');
});

test('every precached shell file exists, and every app module is precached', () => {
  const list = shell();
  for (const u of list) if (u !== '/') assert.ok(existsSync(join(PUB, u)), u);
  const mods = [...readdirSync(PUB).filter((f) => f.endsWith('.js') && f !== 'sw.js'), ...readdirSync(join(PUB, 'lib')).filter((f) => f.endsWith('.js')).map((f) => `lib/${f}`)];
  for (const m of mods) assert.ok(list.includes(`/${m}`), `${m} not precached`);
  for (const f of ['/index.html', '/styles.css', '/lines.json', '/stops.json', '/manifest.webmanifest']) assert.ok(list.includes(f), f);
  for (const i of manifest.icons) assert.ok(list.includes(i.src), i.src);
});

test('install copy exists in all four languages', () => {
  const ui = JSON.parse(readFileSync(join(PUB, 'lines.json'), 'utf8')).ui;
  for (const l of ['en', 'hi', 'pa', 'ta', 'kn']) for (const k of ['installApp', 'installIos', 'newVersion']) assert.ok(ui[l][k], `${l}.${k}`);
  assert.equal(ui.en.installIos, 'Install: Share → Add to Home Screen');
});

test('server serves the manifest as application/manifest+json and sw.js as JS', async () => {
  const srv = createServer({ env: {} });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const m = await fetch(`${base}/manifest.webmanifest`);
    assert.equal(m.status, 200);
    assert.equal(m.headers.get('content-type'), 'application/manifest+json');
    const s = await fetch(`${base}/sw.js`);
    assert.match(s.headers.get('content-type'), /javascript/);
  } finally { srv.close(); }
});
