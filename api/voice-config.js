// GET /api/voice-config -> {sarvam: true|false}. Says only whether a key is set, nothing else.
import { voiceConfigBody } from '../lib/sarvam.js';
import { send } from './_shared.js';

export default function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'GET only' });
  return send(res, 200, voiceConfigBody(process.env));
}
