// Intent matching and setup parsing over lines.json phrases.
// Works on Devanagari, Gurmukhi, Tamil and Latin (Hinglish) transcripts with a
// small fuzzy match, because Chrome spells the same word many ways
// ("theek"/"thik", "हूँ"/"हूं", "चलो"/"chalo").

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
// Whole words only: a one-word command must equal a spoken word, so "हेल्पर" / "helper" /
// "madadgaar" never match "help" / "madad". Multi-word phrases allow small spelling drift
// per word and spacing differences ("theekhoon"), but never inside a longer word.
// fuzzySingle: allow fuzzy one-word matches (city and language names only).
export function phraseScore(tt, phrase, { fuzzySingle = false } = {}) {
  const p = tokens(phrase);
  if (!p.length || !tt.length) return 0;
  if (p.length === 1) {
    if (tt.includes(p[0])) return 1;
    if (!fuzzySingle || p[0].length <= 3) return 0;
  } else {
    const joined = p.join('');
    if (tt.join('').includes(joined) && !tt.some((t) => t.length > joined.length + 2 && t.includes(joined))) return 1;
  }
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

// Negation words. "ठीक नहीं हूँ" / "chai break nahi" / "ਠੀਕ ਨਹੀਂ" is never ok, break or start.
const NEGATION = new Set(['nahi', 'nahin', 'nai', 'nhi', 'नहीं', 'नही', 'नई', 'ਨਹੀਂ', 'ਨਈਂ', 'இல்ல', 'இல்லை',
  'not', 'dont', 'don', 'cant', 'cannot', 'isn', 'never'].map(normalize));
export const hasNegation = (transcript) => tokens(transcript).some((t) => NEGATION.has(t));
const GUARDED = new Set(['ok', 'okAlarm', 'break', 'start']);

/**
 * Best command in a transcript, or { intent: null }.
 * inAnswer: the words came while a check-in question was open, so a single help word
 * ("मदद") only counts in a short reply (3 words or fewer) and a break phrase only in a
 * reply of 5 words or fewer ("चाय ब्रेक पे दाल रोटी खाई" is an answer, not a command).
 */
export function matchIntent(transcript, commands, allowed = null, { inAnswer = false, threshold = 0.8 } = {}) {
  const tt = tokens(transcript);
  let best = { intent: null, score: 0, phrase: null };
  for (const [intent, phrases] of Object.entries(commands || {})) {
    if (allowed && !allowed.includes(intent)) continue;
    for (const ph of phrases) {
      const s = phraseScore(tt, ph);
      if (s > best.score) best = { intent, score: s, phrase: ph };
    }
  }
  const none = { intent: null, score: best.score, phrase: null };
  if (best.score < threshold) return none;
  if (GUARDED.has(best.intent) && tt.some((t) => NEGATION.has(t))) return none;
  if (inAnswer && best.intent === 'help' && tt.length > 3 && tokens(best.phrase).length === 1) return none;
  if (inAnswer && best.intent === 'break' && tt.length > 5) return none;
  return best;
}

// Phrases that contain a "no" word but mean yes.
const YES_PHRASES = ['नहीं नहीं ठीक है', 'कोई बात नहीं', 'कोई दिक्कत नहीं', 'no problem', 'koi baat nahi', 'koi dikkat nahi', 'हाँ ना', 'ठीक है ना', 'haan na', 'ਕੋਈ ਗੱਲ ਨਹੀਂ'];
const TAG_PARTICLES = new Set(['ना', 'na', 'न'].map(normalize));

// "haan sahi hai" -> yes, "nahi galat" / "sahi nahi hai" -> no.
// Yes-phrases are checked first; then a tag "ना" after the first word is dropped
// ("हाँ ना" = "yes, right?"); then a "no" word wins over a "yes" word.
export function parseYesNo(transcript, yesWords, noWords) {
  let tt = tokens(transcript);
  if (YES_PHRASES.some((p) => phraseScore(tt, p) >= 0.85)) return 'yes';
  tt = tt.filter((t, i) => !(i > 0 && TAG_PARTICLES.has(t)));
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
      const s = phraseScore(tt, n, { fuzzySingle: true });
      if (s > bestScore) { bestScore = s; best = lang; }
    }
  }
  return bestScore >= 0.75 ? best : null;
}

const DIGIT_WORDS = {
  0: ['zero', 'oh', 'shunya', 'sunya', 'जीरो', 'ज़ीरो', 'ओ', 'ज़ीरो', 'शून्य', 'सुन्ना', 'ਜ਼ੀਰੋ', 'ਸਿਫ਼ਰ', 'ਸਿਫਰ', 'பூஜ்யம்', 'ஜீரோ', 'சைபர்'],
  1: ['one', 'ek', 'एक', 'वन', 'ਇੱਕ', 'ਇਕ', 'ஒன்று', 'ஒன்னு', 'ஒண்ணு'],
  2: ['two', 'do', 'दो', 'टू', 'ਦੋ', 'இரண்டு', 'ரெண்டு'],
  3: ['three', 'teen', 'तीन', 'थ्री', 'ਤਿੰਨ', 'மூன்று', 'மூணு'],
  4: ['four', 'char', 'chaar', 'चार', 'फोर', 'फ़ोर', 'ਚਾਰ', 'நான்கு', 'நாலு'],
  5: ['five', 'panch', 'paanch', 'पांच', 'पाँच', 'फाइव', 'फ़ाइव', 'ਪੰਜ', 'ஐந்து', 'அஞ்சு'],
  6: ['six', 'chhe', 'chhah', 'छह', 'छः', 'छे', 'सिक्स', 'ਛੇ', 'ஆறு'],
  7: ['seven', 'saat', 'सात', 'सेवन', 'ਸੱਤ', 'ஏழு'],
  8: ['eight', 'aath', 'आठ', 'एट', 'एइट', 'ਅੱਠ', 'எட்டு'],
  9: ['nine', 'nau', 'नौ', 'नाइन', 'ਨੌਂ', 'ਨੌ', 'ஒன்பது'],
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
  'i', 'am', "i'm", 'im', 'this', 'speaking', 'here', 'bol', 'raha', 'rha', 'bolta', 'call', 'me', 'it', "it's", 'its', 'myself',
  'मेरा', 'नाम', 'मैं', 'में', 'हूं', 'हूँ', 'हू', 'है', 'जी', 'भाई', 'बोल', 'रहा', 'रही', 'बोलता', 'मै',
  'ਮੇਰਾ', 'ਨਾਮ', 'ਨਾਂ', 'ਮੈਂ', 'ਹਾਂ', 'ਹੈ', 'ਜੀ', 'ਬੋਲ', 'ਰਿਹਾ',
  'என்', 'பேர்', 'பெயர்', 'நான்', 'என்னோட', 'அண்ணா', 'பேசறேன்'].map(normalize));

// "मेरा नाम राजू है" / "I am Raju" / "राजू बोल रहा हूँ" -> name. Up to 3 words; long names are
// cut to 30 characters instead of being refused.
export function parseName(transcript) {
  const original = String(transcript || '').replace(/[.,!?।]/g, ' ').split(/\s+/).filter(Boolean);
  const keep = original.filter((w) => !NAME_FILLER.has(normalize(w)));
  const picked = keep.slice(0, 3).map((w) => (/^[a-z]/i.test(w) ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w));
  const name = picked.join(' ').slice(0, 30).trim();
  return { ok: name.length >= 2, name };
}

const ROUTE_SPLIT = /\s+(?:se|sey|से|ਤੋਂ|ton|to|from)\s+|(?:இலிருந்து|லிருந்து|ல\s*இருந்து|இருந்து)\s*/i;
const ROUTE_TAIL = new Set(['tak', 'तक', 'ਤੱਕ', 'jana', 'जाना', 'ja', 'जा', 'rahe', 'रहे', 'raha', 'रहा', 'rha', 'hoon', 'हूं', 'हूँ', 'हू', 'hu', 'hai', 'है', 'hain', 'हैं',
  'ਜਾਣਾ', 'ਜਾ', 'ਰਹੇ', 'ਰਿਹਾ', 'ਹਾਂ', 'ਹੈ', 'போறேன்', 'போகணும்', 'வரை', 'जाऊंगा', 'जाना है', 'jaunga'].map(normalize));
const stripTail = (text) => {
  const w = text.split(/\s+/).filter(Boolean);
  while (w.length > 1 && ROUTE_TAIL.has(normalize(w[w.length - 1]))) w.pop();
  return w.join(' ');
};

export function parseRoute(transcript) {
  const text = String(transcript || '').replace(/[.,!?।]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:(?:i am|i'm|im|we are)\s+)?(?:(?:going|driving)\s+)?from\s+/i, '');
  const parts = text.split(ROUTE_SPLIT);
  if (parts.length >= 2) {
    const from = parts[0].trim();
    const to = stripTail(parts.slice(1).join(' ')).replace(/(?:க்கு|ku)$/i, '').trim();
    if (from && to) return { ok: true, from, to, text: `${from} → ${to}` };
  }
  return { ok: text.length >= 3, from: null, to: null, text: stripTail(text) };
}

// Find a bundled route preset whose cities both appear in what he said.
export function matchRoute(parsed, presets) {
  const said = tokens(`${parsed.from || ''} ${parsed.to || ''} ${parsed.text || ''}`);
  for (const r of presets) {
    const fromHit = r.fromNames.some((n) => phraseScore(said, n, { fuzzySingle: true }) >= 0.75);
    const toHit = r.toNames.some((n) => phraseScore(said, n, { fuzzySingle: true }) >= 0.75);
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
