// Pre-rendered Sarvam clips (public/voice/): the text key shared by scripts/prerender.mjs and
// cloud-voice.js. Both import THIS file, so the script and the browser hash a line the same way.
//
// key = FNV-1a 32-bit over the UTF-8 bytes of the normalised text (whitespace runs -> one space,
// trimmed), as 8 lowercase hex digits. Clips are looked up per language: manifest.clips[lang][key].

export const normText = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

export function fnv1a(str) {
  const bytes = new TextEncoder().encode(String(str));
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export const clipKey = (text) => fnv1a(normText(text));

// Sentences, punctuation kept: "A. B? C।" -> ["A.", "B?", "C।"]
export const sentences = (text) => normText(text).split(/(?<=[.!?।…])\s+/).filter(Boolean);

// The clip files that speak `text`, in order, or null if some part has no clip.
// First the whole line; else the fewest runs of whole sentences that each have a clip
// (app.js joins lines with a space: "{name} bhai! " + a re-ask, the red warning + the dhaba line).
// `has(key)` -> file path or undefined.
export function planClips(text, has) {
  const t = normText(text);
  if (!t) return null;
  const whole = has(clipKey(t));
  if (whole) return [whole];
  const s = sentences(t);
  if (s.length < 2 || s.length > 12) return null;
  // best[i] = fewest clips covering s[0..i)
  const best = new Array(s.length + 1).fill(null);
  best[0] = [];
  for (let i = 0; i < s.length; i++) {
    if (!best[i]) continue;
    for (let j = i + 1; j <= s.length; j++) {
      const f = has(clipKey(s.slice(i, j).join(' ')));
      if (f && (!best[j] || best[j].length > best[i].length + 1)) best[j] = [...best[i], f];
    }
  }
  return best[s.length];
}
