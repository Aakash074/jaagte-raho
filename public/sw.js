// Jaagte Raho service worker: opens the app with no signal, never serves a stale build while online.
//
// RELEASE: bump VERSION on every deploy that changes a file in public/ (e.g. the short git SHA
// of the release commit, or a date stamp). Vercel runs no build step here, so this string is the
// cache key: a new value makes browsers install the new worker, precache the new shell and drop
// the old cache. The page then shows "New version, tap to reload" (it never reloads by itself).
const VERSION = '2026-12-13final7';
const CACHE = `jr-${VERSION}`;
const FONT_CACHE = 'jr-fonts-1'; // Google Fonts files are immutable; kept across releases

// The app shell. tests/pwa.test.js checks every entry exists in public/.
const SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/voice.js',
  '/cloud-voice.js',
  '/scene.js',
  '/orb.js',
  '/dial.js',
  '/audio-chain.js',
  '/noise-meter.js',
  '/ears.js',
  '/lib/ears.js',
  '/pwa.js',
  '/typed.js',
  '/trips.js',
  '/trips.css',
  '/theme.css',
  '/ambient.css',
  '/nav.css',
  '/nav.js',
  '/langpop.js',
  '/install.js',
  '/install.css',
  '/ambient.js',
  '/tara.js',
  '/auth.js',
  '/ui/landing.js',
  '/lib/auth.js',
  '/firebase-otp.js',
  '/lib/baseline.js',
  '/memory-client.js',
  '/lib/tripstats.js',
  '/db-client.js',
  '/lib/dbsync.js',
  '/lib/intent.js',
  '/lib/flow.js',
  '/lib/memory.js',
  '/lib/ladder.js',
  '/lib/levels.js',
  '/lib/listen.js',
  '/lib/voicecmd.js',
  '/lib/plain.js',
  '/lib/schedule.js',
  '/lib/scoring.js',
  '/lib/signals.js',
  '/lib/sms.js',
  '/lib/speech.js',
  '/lib/trace.js',
  '/lib/vad.js',
  '/lib/callpause.js',
  '/lib/smstext.js',
  '/lib/stops.js',
  '/lib/offline.js',
  '/lib/simulate.js',
  '/lib/answerbar.js',
  '/answerbar.js',
  '/tryit.js',
  '/depth.css',
  '/eval.html',
  '/mentor.html',
  '/eval.js',
  '/eval-harness.js',
  '/eval.css',
  '/redteam.json',
  '/redteam-2.json',
  '/noise-eval.json',
  '/eval-data/utterances-r5.json',
  '/eval-data/utterances-r6.json',
  '/eval-data/utterances-r7.json',
  '/eval-data/utterances-r8.json',
  '/eval-data/utterances-finale.json',
  '/eval-data/utterances-kn.json',
  '/eval-data/redteam-blind.json',
  '/eval-data/redteam-blind-2.json',
  '/tested.json',
  '/voice-sim.json',
  '/lines.json',
  '/voice/manifest.json',
  '/lib/voiceclip.js',
  '/lib/voicequeue.js',
  '/stops.json',
  '/manifest.webmanifest',
  '/icon.svg',
  '/favicon.ico',
  '/apple-touch-icon.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
];
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;600;700&family=Barlow:wght@400;500;600&family=Noto+Sans+Devanagari:wght@400;500;600;700&family=Noto+Sans+Gurmukhi:wght@400;500;600;700&family=Noto+Sans+Tamil:wght@400;500;600;700&family=Noto+Sans+Kannada:wght@400;500;600;700&display=swap';
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })));
    // Fonts are best effort: offline the app falls back to system fonts.
    try { const f = await caches.open(FONT_CACHE); await f.add(new Request(FONT_CSS, { mode: 'cors' })); } catch { /* no fonts offline */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('jr-') && k !== CACHE && k !== FONT_CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// /api/* (tts, stt, alert, config, health) is network only: never read from or written to a cache.
function isApi(url) { return url.pathname.startsWith('/api/'); }

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return; // POSTs (alerts) go straight to the network
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (isApi(url)) return; // network only
    // Tara's pre-rendered clips (/voice/<lang>/<hash>.mp3): cache first, stored on first use, not
    // precached (install stays light). They live in the release cache, so a re-render ships with a
    // VERSION bump and old clips go with the old cache. manifest.json itself is in SHELL.
    if (url.pathname.startsWith('/voice/') && url.pathname !== '/voice/manifest.json') { e.respondWith(voiceClip(req)); return; }
    e.respondWith(networkFirst(req));
    return;
  }
  if (FONT_HOSTS.includes(url.hostname)) e.respondWith(cacheFirst(req));
});

// Network first, cache fallback. A slow network (highway "lie-fi") falls back after 6 s if a cached copy exists.
async function networkFirst(req) {
  const c = await caches.open(CACHE);
  const isNav = req.mode === 'navigate';
  const cached = () => c.match(req, { ignoreSearch: isNav }).then((r) => r || (isNav ? c.match('/') : undefined));
  const net = fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') c.put(isNav ? '/' : req, res.clone()).catch(() => {});
    return res;
  });
  try {
    return await Promise.race([net, new Promise((_, rej) => setTimeout(() => cached().then((r) => (r ? rej(r) : null)), 6000))]);
  } catch (r) {
    if (r instanceof Response) return r;
    const hit = await cached();
    if (hit) return hit;
    throw r;
  }
}

// A clip is stored only whole: status 200, no Range request, no Content-Range, and the body as long
// as Content-Length says. A partial copy (206, a dropped connection) would cut Tara off mid-word on
// every later play. A Range request (the media element seeking) is passed to the network untouched.
// cache: 'reload' (cloud-voice.js re-fetch after a size mismatch) skips the stored copy and replaces it.
function storableClip(req, res, bodyLength) {
  if (!res || res.status !== 200 || res.type !== 'basic') return false;
  if (req.headers.get('range') || res.headers.get('content-range')) return false;
  const len = Number(res.headers.get('content-length'));
  return !(Number.isFinite(len) && len > 0 && bodyLength !== len) && bodyLength > 0;
}
async function voiceClip(req) {
  if (req.headers.get('range')) return fetch(req);
  const c = await caches.open(CACHE);
  if (req.cache !== 'reload') { const hit = await c.match(req); if (hit) return hit; }
  const res = await fetch(req);
  if (res.status === 200) {
    const copy = res.clone();
    copy.arrayBuffer().then((b) => { if (storableClip(req, res, b.byteLength)) return c.put(req, new Response(b, { status: 200, headers: res.headers })); return c.delete(req); }).catch(() => {});
  }
  return res;
}

async function cacheFirst(req, name = FONT_CACHE) {
  const c = await caches.open(name);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || (res.type === 'opaque' && name === FONT_CACHE)) c.put(req, res.clone()).catch(() => {});
  return res;
}
