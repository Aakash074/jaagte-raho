// GET /api/firebase-config: the public Firebase web config for the "code by SMS" option, read at runtime
// from env FIREBASE_WEB_CONFIG (a JSON string), so no key-like string lives in public/.
// -> { configured: true, config: {apiKey, authDomain, projectId, appId, ...} } or { configured: false }.
const FIELDS = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId'];
const NEED = ['apiKey', 'authDomain', 'projectId', 'appId'];

export function firebaseConfigBody(env = {}) {
  let raw;
  try { raw = JSON.parse(env.FIREBASE_WEB_CONFIG || 'null'); } catch { return { configured: false }; }
  if (!raw || typeof raw !== 'object') return { configured: false };
  const config = {};
  for (const k of FIELDS) if (typeof raw[k] === 'string' && raw[k] && raw[k].length <= 200) config[k] = raw[k];
  return NEED.every((k) => config[k]) ? { configured: true, config } : { configured: false };
}
