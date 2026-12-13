// POST /api/tts {text, lang, pace} -> audio/wav. Only the app's own lines (lib/sarvam.js).
import { sarvam } from './_voice.js';
import { body, clientIp, send } from './_shared.js';
import { writeAnswer } from '../lib/sarvam.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  const { body: input, status } = await body(req);
  if (status) return send(res, status === 413 ? 413 : 400, { error: status === 413 ? 'body too large' : 'invalid json' });
  return writeAnswer(res, await sarvam().tts(input, clientIp(req)));
}
