// Intent matching and setup parsing over lines.json phrases.
// Works on Devanagari, Gurmukhi, Tamil and Latin (Hinglish) transcripts with a
// small fuzzy match, because Chrome spells the same word many ways
// ("theek"/"thik", "हूँ"/"हूं", "साथी"/"साथ ही").

export function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[़਼]/g, '')          // nukta
    .replace(/ँ/g, 'ं')            // chandrabindu -> anusvara
    .replace(/ੰ/g, 'ਂ')            // Gurmukhi tippi -> bindi
    .replace(/[̀-ͯ]/g, '')         // Latin accents
    .replace(/[.,!?।॥'"`’‘“”;:()\[\]{}\-–—_/\\|*+=~@#$%^&]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const tokens = (s) => normalize(s).split(' ').filter(Boolean);

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

export function similarity(a, b) {
  const m = Math.max(a.length, b.length);
  return m ? 1 - levenshtein(a, b) / m : 1;
}

// How well a phrase appears (in order) in the transcript tokens, 0..1.
export function phraseScore(tt, phrase) {
  const p = tokens(phrase);
  if (!p.length || !tt.length) return 0;
  if (tt.join('').includes(p.join(''))) return 1; // "theekhoon", spacing differences
  let from = 0, total = 0;
  for (const w of p) {
    let best = 0, at = -1;
    for (let i = from; i < tt.length; i++) {
      const s = similarity(w, tt[i]);
      if (s > best) { best = s; at = i; }
    }
    const need = w.length <= 3 ? 1 : 0.7;
    if (best < need) return 0;
    total += best; from = at + 1;
  }
  return total / p.length;
}

export function matchIntent(transcript, commands, allowed = null, threshold = 0.8) {
  const tt = tokens(transcript);
  let best = { intent: null, score: 0, phrase: null };
  for (const [intent, phrases] of Object.entries(commands || {})) {
    if (allowed && !allowed.includes(intent)) continue;
    for (const ph of phrases) {
      const s = phraseScore(tt, ph);
      if (s > best.score) best = { intent, score: s, phrase: ph };
    }
  }
  return best.score >= threshold ? best : { intent: null, score: best.score, phrase: null };
}

// "haan sahi hai" -> yes, "nahi galat" / "sahi nahi hai" -> no. A "no" word wins.
export function parseYesNo(transcript, yesWords, noWords) {
  const tt = tokens(transcript);
  const hit = (list) => list.some((w) => {
    const wt = tokens(w);
    if (wt.length > 1) return phraseScore(tt, w) >= 0.85;
    return tt.some((t) => t === wt[0] || (wt[0].length > 3 && similarity(t, wt[0]) >= 0.8));
  });
  if (hit(noWords)) return 'no';
  if (hit(yesWords)) return 'yes';
  return null;
}

export function parseLanguage(transcript, names) {
  const tt = tokens(transcript);
  let best = null, bestScore = 0;
  for (const [lang, list] of Object.entries(names)) {
    for (const n of list) {
      const s = phraseScore(tt, n);
      if (s > bestScore) { bestScore = s; best = lang; }
    }
  }
  return bestScore >= 0.75 ? best : null;
}

const DIGIT_WORDS = {
  0: ['zero', 'shunya', 'sunya', 'जीरो', 'ज़ीरो', 'शून्य', 'सुन्ना', 'ਜ਼ੀਰੋ', 'ਸਿਫ਼ਰ', 'ਸਿਫਰ', 'பூஜ்யம்', 'ஜீரோ', 'சைபர்'],
  1: ['one', 'ek', 'एक', 'ਇੱਕ', 'ਇਕ', 'ஒன்று', 'ஒன்னு', 'ஒண்ணு'],
  2: ['two', 'do', 'दो', 'ਦੋ', 'இரண்டு', 'ரெண்டு'],
  3: ['three', 'teen', 'तीन', 'ਤਿੰਨ', 'மூன்று', 'மூணு'],
  4: ['four', 'char', 'chaar', 'चार', 'ਚਾਰ', 'நான்கு', 'நாலு'],
  5: ['five', 'panch', 'paanch', 'पांच', 'पाँच', 'ਪੰਜ', 'ஐந்து', 'அஞ்சு'],
  6: ['six', 'chhe', 'chhah', 'छह', 'छः', 'छे', 'ਛੇ', 'ஆறு'],
  7: ['seven', 'saat', 'सात', 'ਸੱਤ', 'ஏழு'],
  8: ['eight', 'aath', 'आठ', 'ਅੱਠ', 'எட்டு'],
  9: ['nine', 'nau', 'नौ', 'ਨੌਂ', 'ਨੌ', 'ஒன்பது'],
};
const WORD_TO_DIGIT = new Map();
for (const [d, ws] of Object.entries(DIGIT_WORDS)) for (const w of ws) WORD_TO_DIGIT.set(normalize(w), d);
const SCRIPT_DIGITS = { '०': 0, '१': 1, '२': 2, '३': 3, '४': 4, '५': 5, '६': 6, '७': 7, '८': 8, '९': 9,
  '੦': 0, '੧': 1, '੨': 2, '੩': 3, '੪': 4, '੫': 5, '੬': 6, '੭': 7, '੮': 8, '੯': 9,
  '௦': 0, '௧': 1, '௨': 2, '௩': 3, '௪': 4, '௫': 5, '௬': 6, '௭': 7, '௮': 8, '௯': 9 };
const REPEAT = { double: 2, डबल: 2, ਡਬਲ: 2, டபுள்: 2, triple: 3, ट्रिपल: 3, ਟ੍ਰਿਪਲ: 3 };

// "98765 43210", "नौ आठ सात…", "double five" -> { ok, digits }
export function parsePhone(transcript) {
  const raw = String(transcript || '').replace(/[०-९੦-੯௦-௯]/g, (c) => SCRIPT_DIGITS[c]);
  let out = '';
  let repeat = 1;
  for (const t of raw.toLowerCase().split(/[\s,.\-]+/).filter(Boolean)) {
    const n = normalize(t);
    if (REPEAT[t] || REPEAT[n]) { repeat = REPEAT[t] || REPEAT[n]; continue; }
    let piece = null;
    if (/^\+?\d+$/.test(t)) piece = t.replace('+', '');
    else if (WORD_TO_DIGIT.has(n)) piece = WORD_TO_DIGIT.get(n);
    if (piece == null) continue;
    out += repeat > 1 && piece.length === 1 ? piece.repeat(repeat) : piece;
    repeat = 1;
  }
  let digits = out;
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return { ok: /^[6-9]\d{9}$/.test(digits), digits };
}

// "9876543210" -> "9 8 7 6 5, 4 3 2 1 0" so TTS reads it digit by digit.
export const spellDigits = (d) => `${d.slice(0, 5).split('').join(' ')}, ${d.slice(5).split('').join(' ')}`;

// filler words, normalised the same way as transcripts
const NAME_FILLER = new Set(['mera', 'naam', 'name', 'is', 'my', 'main', 'mai', 'hoon', 'hun', 'hu', 'hai', 'he', 'ji', 'jee', 'bhai',
  'मेरा', 'नाम', 'मैं', 'में', 'हूं', 'हू', 'है', 'जी', 'भाई', 'ਮੇਰਾ', 'ਨਾਮ', 'ਨਾਂ', 'ਮੈਂ', 'ਹਾਂ', 'ਹੈ', 'ਜੀ',
  'என்', 'பேர்', 'பெயர்', 'நான்', 'என்னோட', 'அண்ணா'].map(normalize));

export function parseName(transcript) {
  const original = String(transcript || '').replace(/[.,!?।]/g, ' ').split(/\s+/).filter(Boolean);
  const keep = original.filter((w) => !NAME_FILLER.has(normalize(w)));
  const picked = keep.slice(0, 2).map((w) => (/^[a-z]/i.test(w) ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w));
  const name = picked.join(' ');
  return { ok: name.length >= 2 && name.length <= 30, name };
}

const ROUTE_SPLIT = /\s+(?:se|sey|से|ਤੋਂ|ton|to|from)\s+|(?:இலிருந்து|லிருந்து|ல\s*இருந்து|இருந்து)\s*/i;
const ROUTE_TAIL = /\s+(?:tak|तक|ਤੱਕ|jana|जाना|ja|जा|rahe|रहे|raha|रहा|rha|hoon|हूं|hai|है|hain|हैं|ਜਾਣਾ|ਜਾ|ਰਹੇ|ਰਿਹਾ|ਹਾਂ|ਹੈ|போறேன்|போகணும்|வரை)(?=\s|$)/gi;

export function parseRoute(transcript) {
  const text = String(transcript || '').replace(/[.,!?।]/g, ' ').replace(/\s+/g, ' ').trim();
  const parts = text.split(ROUTE_SPLIT);
  if (parts.length >= 2) {
    const from = parts[0].trim();
    const to = parts.slice(1).join(' ').replace(ROUTE_TAIL, '').replace(/(?:க்கு|ku)$/i, '').trim();
    if (from && to) return { ok: true, from, to, text: `${from} → ${to}` };
  }
  return { ok: text.length >= 3, from: null, to: null, text };
}

// Find a bundled route preset whose cities both appear in what he said.
export function matchRoute(parsed, presets) {
  const said = tokens(`${parsed.from || ''} ${parsed.to || ''} ${parsed.text || ''}`);
  for (const r of presets) {
    const fromHit = r.fromNames.some((n) => phraseScore(said, n) >= 0.75);
    const toHit = r.toNames.some((n) => phraseScore(said, n) >= 0.75);
    if (fromHit && toHit) return r;
  }
  return null;
}

export function nextStop(route, km) {
  if (!route) return null;
  const s = route.stops.find((x) => x.km > km + 0.5);
  return s ? { ...s, distanceKm: Math.max(1, Math.round(s.km - km)) } : null;
}

export function fill(template, vars) {
  return String(template).replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
}
