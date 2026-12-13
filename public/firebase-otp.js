// SMS code sign-in through Firebase Phone Auth. Loaded lazily, only when the driver taps "code by SMS",
// so the app never depends on Firebase. The SDK comes from gstatic at an exact pinned version.
// loadSdk is injectable so tests never touch the network.
export const FIREBASE_VERSION = '10.12.2';
const CDN = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;

export async function defaultLoadSdk() {
  const [app, auth] = await Promise.all([import(`${CDN}/firebase-app.js`), import(`${CDN}/firebase-auth.js`)]);
  return { ...app, ...auth };
}

let cached = null;
// -> { confirm(code) -> { ok, idToken?, error? } } or throws { code }
export async function sendCode(phone10, { config, container, lang = 'en', loadSdk = defaultLoadSdk } = {}) {
  if (!config) throw Object.assign(new Error('no config'), { code: 'no-config' });
  const sdk = await loadSdk();
  if (!cached || cached.config !== config) {
    const app = sdk.getApps?.().length ? sdk.getApp() : sdk.initializeApp(config);
    cached = { config, sdk, auth: sdk.getAuth(app), verifier: null };
  }
  const { auth } = cached;
  try { auth.languageCode = lang; } catch { /* ignore */ }
  try { cached.verifier?.clear?.(); } catch { /* ignore */ }
  cached.verifier = new sdk.RecaptchaVerifier(auth, container, { size: 'invisible' });
  const result = await sdk.signInWithPhoneNumber(auth, `+91${phone10}`, cached.verifier);
  return {
    async confirm(code) {
      try {
        const cred = await result.confirm(String(code));
        let idToken = null;
        try { idToken = await cred.user.getIdToken(); } catch { /* optional */ }
        const p = String(cred.user?.phoneNumber || '').replace(/^\+91/, '');
        if (p && p !== phone10) return { ok: false, error: 'codeWrong' };
        return { ok: true, idToken };
      } catch { return { ok: false, error: 'codeWrong' }; }
    },
  };
}
export const resetForTests = () => { cached = null; };
