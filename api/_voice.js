// Shared by api/tts.js and api/stt.js (files starting with "_" are not routes): one Sarvam proxy
// per warm instance, so the TTS cache and the per-IP rate limits live in memory, as in server.js.
import { createSarvam } from '../lib/sarvam.js';

let proxy = null;
export const sarvam = () => (proxy ||= createSarvam({ env: process.env }));
