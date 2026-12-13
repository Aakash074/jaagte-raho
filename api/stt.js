// POST /api/stt?lang=hi-IN, body = the recorded reply (audio/webm, ogg or mp4, <= 300 KB) -> {transcript}.
import { sarvam } from './_voice.js';
import { clientIp, send } from './_shared.js';
import { readRaw, writeAnswer } from '../lib/sarvam.js';

export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  const lang = new URL(req.url || '/', 'http://local').searchParams.get('lang') || '';
  const { body: audio, status } = await readRaw(req);
  if (status) return send(res, status === 413 ? 413 : 400, { error: status === 413 ? 'clip too long' : 'bad body' });
  return writeAnswer(res, await sarvam().stt(audio, { lang, type: req.headers['content-type'] }, clientIp(req)));
}
