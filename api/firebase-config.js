// GET /api/firebase-config -> { configured, config? } from env FIREBASE_WEB_CONFIG (see lib/firebase.js).
import { firebaseConfigBody } from '../lib/firebase.js';
import { send } from './_shared.js';

export default function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'GET only' });
  return send(res, 200, firebaseConfigBody(process.env));
}
