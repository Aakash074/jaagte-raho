// Intent matching and setup parsing over lines.json phrases.
// Works on Devanagari, Gurmukhi, Tamil, Kannada and Latin (Hinglish) transcripts with a
// small fuzzy match, because Chrome spells the same word many ways
// ("theek"/"thik", "हूँ"/"हूं", "चलो"/"chalo").

export function normalize(s) {
  return String(s || '')
    .toLowerCase()
    // contractions keep their negation as a separate word: "can't" -> "cannot", "won't" -> "will not"
    .replace(/[’‘`]/g, "'")
    .replace(/\bcan't\b/g, 'cannot').replace(/\bwon't\b/g, 'will not').replace(/\bshan't\b/g, 'shall not')
    .replace(/n't\b/g, ' not').replace(/\bi'?m\b/g, 'i am')
    .normalize('NFD')
    .replace(/[़਼]/g, '')          // nukta
    .replace(/ँ/g, 'ं')            // chandrabindu -> anusvara
    .replace(/ੰ/g, 'ਂ')            // Gurmukhi tippi -> bindi
    .replace(/[̀-ͯ]/g, '')         // Latin accents
    .replace(/[.,!?।॥'"`’‘“”;:()[\]{}\-–—_/\\|*+=~@#$%^&]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const tokens = (s) => normalize(s).split(' ').filter(Boolean);

// ---------------------------------------------------------------- laughter (finale audit P0-4)
// Chrome writes a laugh as "ha ha ha", "hahaha", "hehe", "हाहाहा". It is never "haan": a laugh alone is not a
// yes to the alarm, the name confirm or consent. A single "ha" is still "haan" (Chrome's short spelling).
const LAUGH_SYL = new Set(['ha', 'haa', 'he', 'hee', 'hi', 'ho', 'hu', 'हा', 'ही', 'हे', 'हो', 'ਹਾ', 'ਹੀ', 'ஹா', 'ஹி', 'ಹಾ', 'ಹ', 'ಹೀ', 'ಹೆ'].map(normalize));
const LAUGH_WORD = /^(?:(?:ha|he|hi|ho|ah)h?){2,}$|^(?:a?ha){2,}h?$|^l+o+l+$|^lmao$|^rofl$|^(?:हा|ही|हे|हो){2,}$|^(?:ਹਾ|ਹੀ){2,}$|^(?:ஹா|ஹி){2,}$|^(?:ಹಾ|ಹ|ಹೀ|ಹೆ){2,}$/;
export const isLaughWord = (t) => LAUGH_WORD.test(t);
// "okay google", "hey siri", "ओके गूगल": a wake word (and the okay/hey before it) is never a yes (bug-bash 2 P2)
const WAKE = new Set(['google', 'गूगल', 'ਗੂਗਲ', 'கூகுள்', 'ಗೂಗಲ್', 'siri', 'सिरी', 'alexa', 'एलेक्सा'].map(normalize));
const WAKE_LEAD = new Set(['ok', 'okay', 'ओके', 'hey', 'hi', 'हे', 'ஓகே', 'ਓਕੇ', 'ಓಕೆ'].map(normalize));
export const stripWake = (tt) => (tt.some((t) => WAKE.has(t)) ? tt.filter((t, i) => !WAKE.has(t) && !(WAKE_LEAD.has(t) && WAKE.has(tt[i + 1]))) : tt);
export function stripLaughter(tt) {
  const laughing = tt.some(isLaughWord) || tt.some((t, i) => LAUGH_SYL.has(t) && LAUGH_SYL.has(tt[i + 1] || ''));
  return laughing ? tt.filter((t) => !isLaughWord(t) && !LAUGH_SYL.has(t)) : tt;
}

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
    // spacing drift ("theekhoon"): some run of whole tokens joins to exactly the phrase,
    // so "haan na" never matches inside "haan nahi"
    const joined = p.join('');
    for (let i = 0; i < tt.length; i++) {
      let acc = '';
      for (let j = i; j < tt.length && acc.length < joined.length; j++) { acc += tt[j]; if (acc === joined) return 1; }
    }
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

// Negation words. "ठीक नहीं हूँ" / "chai break nahi" / "ਠੀਕ ਨਹੀਂ" is never ok, break, start or help.
const NEG_WORDS = new Set(['nahi', 'nahin', 'nai', 'nhi', 'नहीं', 'नही', 'नई', 'ਨਹੀਂ', 'ਨਈਂ', 'இல்ல', 'இல்லை',
  'not', 'dont', 'don', 'cant', 'cannot', 'isn', 'never', 'mat', 'मत', 'no', 'nope', 'nah', 'wont', 'कोन्या', 'konya', 'कोनी', 'koni', 'नइखे', 'naikhe',
  // kn: "illa" (no / is not), "alla" (it is not), "beda" (do not want), and the common fused forms in romanised Kannada
  'ಇಲ್ಲ', 'ಇಲ್ಲಾ', 'ಅಲ್ಲ', 'ಬೇಡ', 'ಬೇಡಾ', 'ಬೇಡಿ', 'illa', 'illaa', 'alla', 'beda', 'bedaa', 'bedi', 'gottilla', 'barthilla', 'bartilla', 'agtilla', 'aagtilla',
  'aagthilla', 'madalla', 'maadalla', 'hogalla', 'kelistilla', 'kelisthilla', 'kelislilla', 'sigtilla', 'siglilla', 'malagilla', 'malagalla', 'bekilla', 'kalisbedi', 'kalsbedi', 'madbedi', 'maadbedi'].map(normalize));
// Kannada fuses its negation into the verb: "ಬರ್ತಿಲ್ಲ" (is not coming), "ಮಾಡಲ್ಲ" (will not do), "ಬೇಕಿಲ್ಲ" (not needed),
// "ಕಳಿಸಬೇಡಿ" (do not send). In Kannada script a word ending in -ಲ್ಲ / -ಲ್ಲಾ or -ಬೇಡ / -ಬೇಡಿ is a negation; "ಎಲ್ಲ" (all) is not.
const KN_NOT_NEG = new Set(['ಎಲ್ಲ', 'ಎಲ್ಲಾ', 'ಎಲ್ಲಾರು'].map(normalize));
const KN_NEG_END = new RegExp(`(?:${['ಲ್ಲ', 'ಲ್ಲಾ', 'ಬೇಡ', 'ಬೇಡಿ', 'ಬೇಡಾ', 'ಲ್ಲಪ್ಪ', 'ಲ್ಲಣ್ಣ'].map(normalize).join('|')})$`);
const isKnNeg = (t) => /[\u0C80-\u0CFF]/.test(t) && !KN_NOT_NEG.has(t) && KN_NEG_END.test(t);
const NEGATION = { has: (t) => NEG_WORDS.has(t) || isKnNeg(t) };
// Reassurance tails are not negations: "I'm fine, don't worry" / "मैं ठीक हूँ, चिंता मत करो".
const REASSURE = [/\b(?:don'?t|do not) worry\b/gi, /चिंता मत करो/g, /fikar mat karo/gi, /tension (?:mat|na) lo/gi, /टेंशन मत लो/g, /ਫ਼ਿਕਰ ਨਾ ਕਰੋ|ਫਿਕਰ ਨਾ ਕਰੋ/g, /கவலைப்படாதீங்க/g,
  /ಚಿಂತೆ ಮಾಡ(?:ಬೇಡಿ|್ಬೇಡಿ|ಬೇಡ)/g, /ಟೆನ್ಷನ್ ಮಾಡ(?:ಬೇಡಿ|್ಬೇಡಿ|ಬೇಡ)|ಟೆನ್ಷನ್ ಬೇಡ/g, /\b(?:tension|chinte) (?:madbedi|maadbedi|madabedi|beda)\b/gi];
export const stripReassurance = (t) => REASSURE.reduce((s, re) => s.replace(re, ' '), String(t || ''));
REASSURE.push(/\bthank ?you\b/gi, /\bthanks\b/gi, /\bshukriya\b/gi, /शुक्रिया/g, /धन्यवाद/g, /நன்றி/g, /ਧੰਨਵਾਦ/g, /ಥ್ಯಾಂಕ್ಸ್|ಧನ್ಯವಾದ(?:ಗಳು)?/g);
export const hasNegation = (transcript) => tokens(stripReassurance(transcript)).some((t) => NEGATION.has(t));
const GUARDED = new Set(['ok', 'okAlarm', 'break', 'start', 'help']);
// A one-word help only counts when everything else is filler: "help", "help bhai", "मुझे मदद चाहिए".
const HELP_FILLER = new Set(['help', 'hurt', 'injured', 'हेल्प', 'ஹெல்ப்', 'ਹੈਲਪ', 'madad', 'मदद', 'bachao', 'बचाओ', 'ਮਦਦ', 'ਬਚਾਓ', 'உதவி', 'காப்பாத்துங்க', 'emergency', 'इमरजेंसी',
  'please', 'plz', 'pls', 'bhai', 'भाई', 'ਵੀਰੇ', 'அண்ணா', 'yaar', 'यार', 'jaldi', 'जल्दी', 'sir', 'ji', 'जी', 'arre', 'अरे', 'oh', 'hai', 'है', 'me', 'karo', 'करो',
  'kar', 'do', 'कर', 'दो', 'mujhe', 'मुझे', 'chahiye', 'chaiye', 'चाहिए', 'ਚਾਹੀਦੀ', 'ਕਰੋ', 'வேணும்', 'பண்ணுங்க', 'செய்யுங்க', 'someone', 'somebody', 'now', 'abhi', 'अभी', 'koi', 'कोई', 'ਕੋਈ', 'யாராவது', 'हमके', 'हमको', 'mujhko', 'मुझको', 'चाहीं', 'chahi',
  'ಸಹಾಯ', 'sahaya', 'sahaaya', 'ಕಾಪಾಡಿ', 'kaapadi', 'kapadi', 'ಹೆಲ್ಪ್', 'ಮಾಡಿ', 'maadi', 'madi', 'ಬೇಕು', 'beku', 'ಅಣ್ಣ', 'anna', 'ಬೇಗ', 'bega', 'ಯಾರಾದ್ರೂ', 'yaradru', 'ನಂಗೆ', 'nange', 'ನನಗೆ', 'ಪ್ಲೀಸ್', 'ಈಗ', 'iga', 'ಎಮರ್ಜೆನ್ಸಿ'].map(normalize));
// Past, habit or someone-else markers: "accident ho gaya tha", "I call home every night", "news".
const NOT_NOW = new Set(['tha', 'thi', 'the', 'था', 'थी', 'थे', 'ਸੀ', 'was', 'once', 'kal', 'कल', 'every', 'hoti', 'होती', 'bola', 'बोला', 'wala', 'वाला', 'news',
  'aage', 'आगे', 'highway', 'jaam', 'जाम', 'bolke', 'first', 'usually',
  'ನಿನ್ನೆ', 'ninne', 'ಮೊನ್ನೆ', 'monne', 'ಇತ್ತು', 'ittu', 'ಆಗಿತ್ತು', 'aagittu', 'agittu', 'ಮುಂದೆ', 'munde', 'ನ್ಯೂಸ್', 'ಸುದ್ದಿ', 'suddi', 'ದಿನಾ', 'dina', 'ಯಾವಾಗ್ಲೂ', 'yavaglu', 'ಹೈವೇಲಿ', 'ಹೈವೇ', 'ರೋಡಲ್ಲಿ'].map(normalize));
const HELP_ROOT = /^(help|madad|मदद|ਮਦਦ|உதவி|ஹெல்ப்|हेल्प|ਹੈਲਪ|sahaya|sahaaya|ಸಹಾಯ|ಹೆಲ್ಪ್)$/;

// Words and phrases that say he is NOT fine: sleepy, dozing, tired, unwell, in pain.
// They never cancel the alarm (the app reacts to what he says; it does not detect anything).
const NOT_OK_STEMS = ['neend', 'nind', 'नींद', 'नीद', 'thak', 'थक', 'ਥੱਕ', 'ਥਕ', 'सुस्त', 'sust', 'टायर्ड', 'டயர்ட', 'thook', 'ਸੁਸਤ', 'ਨੀਂਦ', 'தூங்க', 'தூக்க', 'களைப்', 'அசந்', 'அசதி', 'sleep', 'doz', 'drows', 'yawn', 'exhaust',
  'jhapk', 'झपक', 'oongh', 'ungh', 'ऊंघ', 'उंघ', 'ਝਪਕ', 'मयक', 'மயக்க', 'चक्कर', 'chakkar', 'ਚੱਕਰ', 'tired', 'sick', 'dizz', 'bukhar', 'bukhaar', 'बुखार', 'ਬੁਖ਼ਾਰ', 'ਬੁਖਾਰ', 'fever', 'காய்ச்சல்', 'ulti', 'उल्टी', 'vomit',
  'ನಿದ್ದೆ', 'ನಿದ್ರೆ', 'nidde', 'nidre', 'ತೂಕಡಿ', 'tookadi', 'tukadi', 'ಸುಸ್ತ', 'ಮಂಪರು', 'mamparu', 'ಆಯಾಸ', 'ಜ್ವರ', 'jwara', 'jvara', 'ವಾಂತಿ', 'vaanti', 'vanti'].map(normalize);
// Words that merely START with a stem but are not about him: "dozen" (doz), "thakur" (thak, a name / dhaba).
const STEM_EXCEPT = new Set(['dozen', 'dozens', 'thakur', 'thakurs', 'thakuron', 'thakurji', 'thakkar'].map(normalize));
const stemHit = (t) => !STEM_EXCEPT.has(t) && NOT_OK_STEMS.some((st) => t.startsWith(st));
// Did not / could not sleep: "soya nahi", "raat bhar soya nahi", "so nahi paya", "सो नहीं पाया" (even with "kal raat").
// "soya nahi hoon / tha" is the "I'm not asleep" state ("सोया नहीं हूँ भाई" cancels the alarm), so a following
// hoon / tha keeps the bare "soya nahi" out; "so nahi raha" (I'm not sleeping) is not in the list at all.
const SLEPT_NOT = ['soya nahi', 'soya nahin', 'soya nai', 'soyi nahi', 'soyi nahin', 'सोया नहीं', 'सोया नही', 'सोई नहीं'].map(tokens);
const COULD_NOT_SLEEP = ['so nahi paya', 'so nahin paya', 'so nahi paaya', 'so nahi payi', 'so nahi paayi', 'so nahi saka', 'so nahi saki', 'so hi nahi paya', 'neend puri nahi hui', 'neend poori nahi hui',
  'सो नहीं पाया', 'सो नहीं पायी', 'सो नहीं पाई', 'सो नहीं सका', 'सो नहीं सकी', 'सो ही नहीं पाया', 'नींद पूरी नहीं हुई'].map(tokens);
const STATE_TAIL = new Set(['hoon', 'hun', 'hu', 'हूँ', 'हूं', 'हू', 'tha', 'thi', 'था', 'थी', 'raha', 'रहा'].map(normalize));
const runsAt = (tt, p) => { const out = []; for (let i = 0; i + p.length <= tt.length; i++) if (p.every((w, k) => tt[i + k] === w)) out.push(i + p.length); return out; };
export const sleptBadly = (transcript) => {
  const tt = Array.isArray(transcript) ? transcript : tokens(transcript);
  if (COULD_NOT_SLEEP.some((p) => runsAt(tt, p).length)) return true;
  return SLEPT_NOT.some((p) => runsAt(tt, p).some((end) => !STATE_TAIL.has(tt[end])));
};
const NOT_OK_WORDS = new Set(['सो', 'ill', 'unwell', 'thakan', 'ਨੀਂਦਰ', 'சொக்குது', 'சுத்துது', 'ಮಲಗಬೇಕು', 'malagbeku', 'malagabeku'].map(normalize));
const NOT_OK_PHRASES = ['aankh lag', 'ankh lag', 'आंख लग', 'आँख लग', 'ਅੱਖ ਲੱਗ', 'tabiyat kharab', 'तबीयत खराब', 'तबियत खराब', 'sir ghoom', 'सिर घूम', 'sar ghoom',
  'not well', 'not feeling well', 'eyes closing', 'eyes are closing', 'கண்ணு சொக்கு', 'தலை சுத்து', 'so jaunga', 'so gaya', 'so raha', 'so jata', 'so leta', 'so jaun', 'सोना है', 'sona hai',
  "can't keep my eyes open", 'cannot keep my eyes open', 'can not keep my eyes open', "can't keep eyes open", 'cannot keep eyes open', "eyes won't stay open", 'eyes will not stay open',
  "can't stay awake", 'cannot stay awake', 'aankh khuli nahi reh rahi', 'aankhen khuli nahi reh rahi', 'आंख खुली नहीं रह रही', 'नींद रुक नहीं रही', 'neend ruk nahi rahi',
  'ਅੱਖਾਂ ਬੰਦ ਹੋ', 'ਅੱਖ ਬੰਦ ਹੋ', 'ஓய்வு வேணும்', 'ஓய்வு வேண்டும்',
  'running on fumes', 'on fumes', 'knackered', 'dead tired', 'आंखें भारी', 'आंख भारी', 'aankhen bhaari', 'aankhein bhari', 'aankh bhaari', 'ਅੱਖਾਂ ਭਾਰੀ',
  'nodding off', 'nod off', 'nodded off', 'eyes are heavy', 'eyes heavy', 'heavy eyes', 'eyes feel heavy', 'eyes are getting heavy',
  'barely keep awake', 'barely stay awake', 'can barely keep awake', 'hardly keep awake', 'not feeling good', 'not feeling great', 'feel weak', 'feeling weak',
  'aankh band ho', 'ankh band ho', 'aankhen band ho', 'आंख बंद हो', 'आंखें बंद हो', 'ਅੱਖ ਬੰਦ ਹੋ', 'கண்ணு மூடுது',
  'ಕಣ್ಣು ಮುಚ್ಚುತ್ತಿದೆ', 'ಕಣ್ಣು ಮುಚ್ಕೊಳ್ತಿದೆ', 'ಕಣ್ಣು ಎಳೀತಿದೆ', 'ಕಣ್ಣು ಎಳೆಯುತ್ತಿದೆ', 'ಕಣ್ಣು ಭಾರ', 'ತಲೆ ಸುತ್ತು', 'ತಲೆ ಸುತ್ತುತ್ತಿದೆ', 'ತಲೆ ತಿರುಗು',
  'kannu muchtide', 'kannu muchkoltide', 'kannu eleetide', 'kannu elitide', 'kannu bhaara', 'tale suttu', 'thale suttu', 'tale tirugu', 'thale thirugu'];
// Only chest pain or breathing trouble asks for help on its own; other aches are not-ok.
const CHEST = ['ಎದಿ', 'seene', 'seena', 'सीने', 'सीना', 'chhati', 'chhaati', 'छाती', 'ਛਾਤੀ', 'நெஞ்சு', 'chest', 'nenju', 'nenjil', 'நெஞ்சில்', 'ಎದೆ', 'ಎದೆಲಿ', 'ಎದೇಲಿ', 'ಎದೆಯಲ್ಲಿ', 'ede', 'edeli', 'edeyalli'].map(normalize);
// fused chest pain: "ಎದೆನೋವು" (one word)
const CHEST_PAIN = new Set(['ಎದೆನೋವು', 'ಎದೆನೋವಾಗ್ತಿದೆ', 'edenovu', 'edenovvu'].map(normalize));
const HEART = ['dil', 'दिल', 'ਦਿਲ', 'heart', 'இதயம்', 'ಹೃದಯ', 'hrudaya'].map(normalize); // outside the alarm only (songs say "dil mein dard")
const ACHE = ['peed', 'ਪੀੜ', 'dard', 'दर्द', 'ਦਰਦ', 'வலி', 'வலிக்குது', 'pain', 'hurt', 'vali', 'ache', 'ನೋವ', 'ನೋಯ', 'novu', 'novv', 'noyt', 'noyth'].map(normalize); // startsWith: hurts, hurting, valikkudhu
const BREATH = ['saans nahi le pa raha', 'saans nahi le paa raha', 'saans nahi le pa rahi', 'सांस नहीं ले पा रहा', 'साँस नहीं ले पा रहा', 'saans lene mein dikkat', 'सांस लेने में दिक्कत', 'trouble breathing', 'hard to breathe', 'ਸਾਹ ਨਹੀਂ ਲੈ ਪਾ ਰਿਹਾ',
  'saans nahi aa rahi', 'saans nahi aa raha', 'सांस नहीं आ रही', 'साँस नहीं आ रही', "can't breathe", 'cannot breathe', 'ਸਾਹ ਨਹੀਂ ਆ ਰਿਹਾ', 'ਸਾਹ ਨਹੀਂ', 'மூச்சு விட முடியல', 'மூச்சு திணறுது',
  'ಉಸಿರಾಡೋಕೆ ಆಗ್ತಿಲ್ಲ', 'ಉಸಿರಾಡಕ್ಕೆ ಆಗ್ತಿಲ್ಲ', 'ಉಸಿರು ಆಡೋಕೆ ಆಗ್ತಿಲ್ಲ', 'ಉಸಿರು ಕಟ್ತಿದೆ', 'ಉಸಿರು ಕಟ್ಟುತ್ತಿದೆ', 'usiradoke agtilla', 'usiraadoke aagtilla', 'usiru kattide', 'usiru katthide',
  'saah nahi aunda', 'sah nahi aunda', 'saah nahi aa reha', 'ਸਾਹ ਨਹੀਂ ਆਉਂਦਾ', 'moochu vida mudiyala', 'moochu vida mudiyalai', 'moochu mutudhu', 'மூச்சு முட்டுது']; // red-team: Punjabi / Tamil romanised
const BODY = ['kamar', 'कमर', 'sir', 'सिर', 'sar', 'सर', 'ਸਰ', 'pet', 'पेट', 'back', 'head', 'stomach', 'ਸਿਰ', 'ਕਮਰ', 'தலை', 'முதுகு', 'ತಲೆ', 'ಹೊಟ್ಟೆ', 'ಸೊಂಟ', 'ಬೆನ್ನು', 'tale', 'thale', 'hotte', 'sonta', 'bennu'].map(normalize);
// "no chest pain" / "koi dard nahi" is not a request: a negation outside the breathing phrase blocks it
export const isMedical = (tt) => {
  if (BREATH.some((p) => phraseScore(tt, p) >= 0.9)) return true;
  if (tt.some((t) => NEGATION.has(t))) return false;
  if (tt.some((t) => CHEST_PAIN.has(t))) return true;
  return tt.some((t) => CHEST.includes(t)) && tt.some((t) => ACHE.some((a) => t.startsWith(a)));
};
// ---------------------------------------------------------------- injury / emergency (finale bug-bash 2 P0-1)
// "I'm hurt", "chot lagi hai", "I crashed", "I am bleeding", "call 112", "SOS", "police", "I need a doctor",
// "aag lag gayi", "behosh ho raha hoon": the help path everywhere (a spoken yes before an SMS outside the alarm).
// Guarded like isMedical: a negation, past tense or someone else never counts ("no one is hurt", "accident hua tha",
// "my helper is hurt"), and slang never does ("app crashed", "crash course", "this song is fire", "dil ko chot").
const INJURY_WORDS = new Set(['hurt', 'injured', 'injury', 'bleeding', 'chot', 'चोट', 'ਸੱਟ', 'காயம்', 'crashed', 'sos', 'एसओएस', 'behosh', 'बेहोश', 'ਬੇਹੋਸ਼',
  'bachao', 'बचाओ', 'ਬਚਾਓ', 'kaapathunga', 'kapathunga', 'காப்பாத்துங்க', 'ಕಾಪಾಡಿ', 'kapadi', 'kaapadi', // a cry for help anywhere in the reply
  'blood', 'khoon', 'खून', 'ਖੂਨ', 'ਖ਼ੂਨ', 'ratham', 'rattham', 'ரத்தம்', 'ರಕ್ತ', 'rakta', 'raktha', 'overturned',
  'ಪೆಟ್ಟು', 'ಪೆಟ್ಟಾಗಿದೆ', 'ಪೆಟ್ಟಾಯ್ತು', 'ಗಾಯ', 'ಗಾಯವಾಗಿದೆ', 'ಗಾಯ್ ಆಗಿದೆ', 'pettu', 'pettagide', 'pettaagide', 'pettaaytu', 'pettaytu', 'gaaya', 'gayavagide', 'gaayavaagide'].map(normalize));
const INJURY_PHRASES = ['crash ho gaya', 'crash ho gayi', 'crash hua', 'truck crash', 'had a crash', 'been in an accident', 'in an accident', 'had an accident', 'accident ho gaya', 'accident hua hai', 'एक्सीडेंट हो गया', 'ਐਕਸੀਡੈਂਟ ਹੋ ਗਿਆ',
  'khoon nikal', 'khoon beh', 'khoon aa raha', 'खून निकल', 'खून बह', 'खून आ रहा', 'ਖੂਨ ਨਿਕਲ', 'ரத்தம் வருது', 'ரத்தம்',
  'need a doctor', 'need doctor', 'get a doctor', 'call a doctor', 'call doctor', 'doctor chahiye', 'doctor bulao', 'डॉक्टर चाहिए', 'डॉक्टर बुलाओ', 'ਡਾਕਟਰ ਚਾਹੀਦਾ', 'டாக்டர் வேணும்',
  'aag lag', 'आग लग', 'ਅੱਗ ਲੱਗ', 'தீ பிடிச்சு', 'truck on fire', 'on fire', 'fire in the truck', 'there is a fire',
  'accident aaytu', 'accident aaithu', 'accident aagide', 'accident agide', 'ಆಕ್ಸಿಡೆಂಟ್ ಆಯ್ತು', 'ಆಕ್ಸಿಡೆಂಟ್ ಆಗಿದೆ', 'ಅಪಘಾತ ಆಯ್ತು', 'ಅಪಘಾತ ಆಗಿದೆ',
  'ರಕ್ತ ಬರ್ತಿದೆ', 'ರಕ್ತ ಬರ್ತಾ ಇದೆ', 'ರಕ್ತ ಸುರೀತಿದೆ', 'rakta bartide', 'raktha barthide', 'ಡಾಕ್ಟರ್ ಬೇಕು', 'doctor beku', 'ಡಾಕ್ಟರ್ ಕರೀರಿ', 'doctor kareeri',
  'ಬೆಂಕಿ ಬಿದ್ದಿದೆ', 'ಬೆಂಕಿ ಹತ್ತಿದೆ', 'benki biddide', 'benki hattide', 'ಗಾಡಿ ಪಲ್ಟಿ ಆಯ್ತು', 'ಲಾರಿ ಪಲ್ಟಿ ಆಯ್ತು', 'gaadi palti aaytu', 'lorry palti aaytu',
  // red-team gaps (finale): overturned, ditch, brakes, trapped, broken, cut, smoke, help cries
  'palat gayi', 'palat gaya', 'palat gai', 'palti aagide', 'palti aagidhe', 'ultt gayi', 'ult gayi', 'ulat gayi', 'ulat gaya', 'पलट गई', 'पलट गया', 'उलट गई', 'ਪਲਟ ਗਈ', 'ਉਲਟ ਗਈ', 'ਉੱਲਟ ਗਈ',
  'turned over', 'rolled over', 'kavunthuduchu', 'kavundhuduchu', 'kavizhndhuduchu', 'கவிழ்ந்துடுச்சு', 'ಪಲ್ಟಿ ಆಗಿದೆ',
  'khaai mein', 'khai mein', 'khadd mein', 'khaddi ch', 'khadde ch', 'khaddi vich', 'into a ditch', 'into the ditch', 'खाई में', 'ਖੱਡੀ ਚ',
  'brake fail', 'brakes fail', 'brakes have failed', 'brake fail ho gaya', 'ब्रेक फेल', 'ਬ੍ਰੇਕ ਫੇਲ', 'ಬ್ರೇಕ್ ಫೇಲ್', 'பிரேக் பெயில்',
  'madad karo', 'koi madad', 'help karo', 'help help', 'ಸಹಾಯ ಮಾಡಿ', 'உதவி பண்ணுங்க',
  'adi pattu', 'adi pattudhu', 'adi pattirukku', 'adi pattuduchu', 'அடி பட்டுடுச்சு', 'அடி பட்டிருக்கு',
  'kaal maatik', 'kaalu maatik', 'kaal maatikiduchu', 'kaalu maatikiduchu', 'கால் மாட்டிக்கிச்சு', 'pair phas', 'pair phans', 'paon phas', 'latt phas', 'latt phans', 'leg is stuck', 'legs are stuck', 'leg stuck', 'trapped inside', 'i am trapped',
  'kaalu sikk', 'ಕಾಲು ಸಿಕ್ಕ', 'ಕಾಲು ಮುರಿದ', 'kaalu murid', 'leg is broken', 'broken leg', 'broke my leg', 'haddi toot', 'हड्डी टूट', 'ಕಟ್ ಆಗಿದೆ', 'haath kat gaya', 'hand is cut',
  'smoke from the engine', 'smoke is coming', 'smoke coming', 'engine se dhuan', 'dhuan nikal', 'धुआं निकल', 'engine la pugai', 'pugai varudhu', 'புகை வருது', 'ಹೊಗೆ ಬರ್ತಿದೆ'].map(tokens);
// Emergencies that carry their own negation: "can't move my legs", "nikal nahi pa raha", "ರಕ್ತ ನಿಲ್ತಿಲ್ಲ" (blood won't stop).
const NEG_EMERGENCY = ['cannot move my legs', 'cannot move my leg', 'can not move my legs', 'cannot feel my legs', 'cannot get out', 'nikal nahi pa raha', 'nikal nahi paa raha', 'nikal nahi pa rahi', 'nikal nahi hunda', 'nikal nahi sakda', 'निकल नहीं पा रहा',
  'khoon ruk nahi raha', 'khoon nahi ruk raha', 'खून रुक नहीं रहा', 'blood will not stop', 'blood is not stopping', 'bleeding will not stop', 'ರಕ್ತ ನಿಲ್ತಿಲ್ಲ', 'rakta nilthilla', 'raktha nilthilla'].map(tokens);
// Robbery is about the men doing it ("they are taking the cash"), so it has no someone-else guard; ripped-off talk is not.
const ROBBERY_WORDS = new Set(['robbed', 'robbery', 'robbers', 'dacoit', 'dacoits', 'daaku', 'डाकू', 'ਡਾਕੂ', 'chaaku', 'chaku', 'चाकू', 'ਚਾਕੂ', 'ಚಾಕು', 'knife', 'kaththi', 'kathi', 'கத்தி', 'bandook', 'बंदूक', 'pistol', 'gun'].map(normalize));
const ROBBERY_PHRASES = ['truck mein ghus', 'ghus aaya', 'ghus aaye', 'घुस आया', 'घुस आए', 'ਵੜ ਆਇਆ', 'ਵੜ ਆਏ', 'broke into', 'loot liya', 'lut liya', 'loot rahe', 'lootliya', 'lutt leya', 'lutt liya', 'lutt lya', 'लूट लिया', 'ਲੁੱਟ ਲਿਆ', 'chheen liya', 'छीन लिया', 'taking the cash', 'taking my cash', 'took my cash', 'took my money', 'taking my money', 'duddu kitt', 'ದುಡ್ಡು ಕಿತ್ತ'].map(tokens);
const ROBBERY_SLANG = new Set(['movie', 'film', 'song', 'gaana', 'game', 'news', 'sabzi', 'सब्जी', 'vegetable', 'vegetables', 'fruit', 'onion', 'kitchen', 'cooking', 'dhaba', 'dhabe', 'ढाबा', 'price', 'prices', 'rate', 'mehenga', 'महंगा', 'toll', 'tax', 'petrol', 'diesel', 'expensive', 'sale', 'deal', 'cricket', 'match'].map(normalize));
const AMBULANCE_W = new Set(['ambulance', 'एम्बुलेंस', 'ਐਂਬੂਲੈਂਸ', 'ஆம்புலன்ஸ்', 'ಆಂಬುಲೆನ್ಸ್', 'ambulence'].map(normalize));
const AMB_VERB = new Set(['bulao', 'bulaa', 'बुलाओ', 'ਬੁਲਾਓ', 'chahiye', 'चाहिए', 'ਚਾਹੀਦੀ', 'need', 'call', 'get', 'send', 'venum', 'வேணும்', 'koopidunga', 'கூப்பிடுங்க', 'beku', 'ಬೇಕು', 'kareeri', 'ಕರೀರಿ', 'karo', 'करो', 'mangao', 'मंगाओ'].map(normalize));
// Heart: chest tight / heavy, or a numb left arm ("seene mein jalan" alone is a song line, so burning needs the arm too)
const CHEST_SYM = new Set(['tight', 'tightness', 'heavy', 'pressure', 'bhaari', 'bhari', 'भारी', 'ਭਾਰੀ', 'peed', 'ਪੀੜ', 'ಭಾರ', 'bhaara', 'dabav', 'दबाव'].map(normalize));
const BURN = new Set(['jalan', 'जलन', 'ਜਲਨ', 'burning', 'எரியுது'].map(normalize));
const ARM = new Set(['arm', 'haath', 'hath', 'हाथ', 'ਹੱਥ', 'ਹਥ', 'baanh', 'baah', 'ਬਾਂਹ', 'ಕೈ', 'ಎಡಗೈ', 'kai', 'கை'].map(normalize));
const LEFT = new Set(['left', 'baayan', 'bayan', 'baaya', 'बायां', 'बायाँ', 'khabba', 'khabbi', 'ਖੱਬਾ', 'ਖੱਬੀ', 'ಎಡಗೈ', 'ಎಡ', 'yeda', 'idadhu', 'இடது'].map(normalize));
const NUMB = new Set(['numb', 'sunn', 'सुन्न', 'ਸੁੰਨ', 'ಜುಮ್', 'jum', 'heavy', 'bhaari', 'bhari', 'भारी', 'ਭਾਰੀ', 'maraththu', 'மரத்து'].map(normalize));
const cardiac = (tt) => {
  const chest = tt.some((t) => CHEST.includes(t)), arm = tt.some((t) => ARM.has(t)) && (tt.some((t) => LEFT.has(t)) || chest) && tt.some((t) => NUMB.has(t));
  return (chest && tt.some((t) => CHEST_SYM.has(t))) || arm || (chest && arm) || (chest && tt.some((t) => BURN.has(t)) && arm);
};
const LONE_EMERGENCY = new Set(['accident', 'एक्सीडेंट', 'ਐਕਸੀਡੈਂਟ', 'police', 'पुलिस', 'ਪੁਲਿਸ', 'போலீஸ்', 'sos', 'ಆಕ್ಸಿಡೆಂಟ್', 'ಅಪಘಾತ', 'ಪೊಲೀಸ್'].map(normalize));
const EMERGENCY_NUMBERS = new Set(['112', '108', '100', '102', '101']);
const PHONE = new Set(['phone', 'ಫೋನ್', 'फोन', 'फ़ोन'].map(normalize));
const DIAL = new Set(['call', 'dial', 'phone', 'karo', 'lagao', 'bulao', 'milao', 'करो', 'लगाओ', 'बुलाओ', 'मिलाओ', 'फोन', 'ਕਰੋ', 'ਲਾਓ', 'பண்ணு', 'பண்ணுங்க', 'pe', 'par', 'ko', 'पे', 'को', 'ಮಾಡಿ', 'maadi', 'madi', 'ಕರೀರಿ', 'kareeri', 'ಫೋನ್', 'ಕಾಲ್', 'ge', 'ಗೆ', 'ಕ್ಕೆ', 'kke'].map(normalize));
const INJURY_SLANG = new Set(['app', 'phone', 'mobile', 'computer', 'laptop', 'course', 'party', 'market', 'server', 'website', 'game', 'song', 'gaana', 'movie', 'film', 'feelings', 'feeling', 'ego', 'pride',
  'dil', 'दिल', 'ਦਿਲ', 'saw', 'seen', 'see', 'dekha', 'देखा', 'ahead', 'aage', 'आगे', 'news', 'khabar', 'खबर', 'there', 'road', 'someone', 'somebody', 'nobody', 'kisi', 'किसी', 'anyone',
  'driver', 'ड्राइवर', 'ड्राईवर', 'ਡਰਾਈਵਰ', 'டிரைவர்', 'ಡ್ರೈವರ್', 'गाने', 'गाना', 'gaane', 'गीत', 'lyrics', 'bolte', 'बोलते', 'test', 'pressure', 'group', 'donate', 'donation', 'bank', 'sugar', 'report', 'traffic', 'jam', 'stuck in traffic',
  'ಮುಂದೆ', 'munde', 'ನೋಡಿದೆ', 'nodide', 'ಯಾರಿಗೋ', 'yarigo', 'ಯಾರಿಗೂ', 'yarigu', 'ರೋಡಲ್ಲಿ', 'rodalli', 'ಸುದ್ದಿ', 'ಮನಸ್ಸಿಗೆ', 'ಹಾಡು', 'ಸಿನಿಮಾ', 'ಫೋನ್ಗೆ', 'ಆಪ್'].map(normalize));
const INJURY_FILLER = new Set([...['i', 'am', 'me', 'my', 'is', 'it', 'please', 'bhai', 'भाई', 'ji', 'जी', 'yaar', 'help', 'madad', 'मदद', 'call', 'bulao', 'बुलाओ', 'ko', 'को', 'karo', 'करो', 'ho', 'gaya', 'gayi', 'hua', 'hai', 'है', 'हो', 'गया', 'हुआ', 'jaldi', 'जल्दी', 'the', 'an', 'a', 'oh', 'arre', 'अरे', 'abhi', 'अभी', 'emergency', 'quick', 'now',
  'ಅಣ್ಣ', 'anna', 'ಆಯ್ತು', 'aaytu', 'ಆಗಿದೆ', 'aagide', 'ಬೇಗ', 'bega', 'ಈಗ', 'iga', 'ನಂಗೆ', 'nange', 'ಸಹಾಯ', 'sahaya', 'ಕರೀರಿ', 'kareeri', 'ಮಾಡಿ', 'maadi'].map(normalize)]);
export const saysInjury = (transcript) => {
  const tt = Array.isArray(transcript) ? transcript : tokens(stripReassurance(transcript));
  const num = (t) => t.replace(new RegExp(`^(\\d{3})(?:${['ಕ್ಕೆ', 'ಗೆ', 'ಕೆ'].map(normalize).join('|')}|kke|ge|ke)$`), '$1');
  const dialled = tt.some((t) => EMERGENCY_NUMBERS.has(num(t)));
  // "108 ko phone karo": with an emergency number, "phone" is the verb, not "my phone crashed"
  const slang = (t) => INJURY_SLANG.has(t) && !(dialled && PHONE.has(t));
  if (!tt.length || tt.length > 16) return false;
  const past = tt.some((t) => PAST.has(t) || (NOT_NOW.has(t) && t !== 'the')); // English "the" is not Hindi "थे"
  const neg = tt.some((t) => NEGATION.has(t));
  if (past) return false;
  if (!isThirdPerson(tt) && NEG_EMERGENCY.some((p) => runIndex(tt, p) >= 0)) return true; // "can't move my legs"
  if (!neg && !tt.some((t) => ROBBERY_SLANG.has(t)) && (tt.some((t) => ROBBERY_WORDS.has(t)) || ROBBERY_PHRASES.some((p) => runIndex(tt, p) >= 0))) return true; // "loot liya", "chaaku"
  if (!neg && tt.some((t) => AMBULANCE_W.has(t)) && tt.some((t) => AMB_VERB.has(t)) && !tt.some((t) => ['saw', 'dekha', 'देखा', 'news', 'passed', 'gayi', 'went'].includes(t))) return true; // "ambulance bulao", "need ambulance"
  if (!neg && !isThirdPerson(tt) && !tt.some((t) => ['sanam', 'सनम', 'gaana', 'gana', 'गाना', 'गाने', 'song', 'ಹಾಡು', 'பாட்டு', 'ਗੀਤ'].includes(normalize(t))) && cardiac(tt)) return true; // chest tight, left arm numb
  if (tt.length > 14 || isThirdPerson(tt) || tt.some((t) => slang(t) || neg)) return false;
  if (tt.some((t) => INJURY_WORDS.has(t))) return true;
  if (INJURY_PHRASES.some((p) => runIndex(tt, p) >= 0)) return true;
  if (dialled && tt.some((t) => DIAL.has(t)) && tt.length <= 6) return true; // "call 112", "108 ko phone karo", "112ಕ್ಕೆ ಫೋನ್ ಮಾಡಿ"
  // "accident", "police", "SOS" as (nearly) the whole reply
  return tt.length <= 4 && tt.some((t) => LONE_EMERGENCY.has(t)) && tt.every((t) => LONE_EMERGENCY.has(t) || INJURY_FILLER.has(t));
};
// "दिल में दर्द है सनम": song lyrics and talk about songs are never a pain report
const SONG = ['maara', 'mara', 'मारा', 'sanam', 'सनम', 'gaana', 'gana', 'गाना', 'गाने', 'song', 'pasand', 'पसंद', 'ਗੀਤ', 'பாட்டு', 'jalan', 'जलन', 'toofan', 'तूफ़ान', 'तूफान', 'jigar', 'जिगर', 'ಹಾಡು', 'ಹಾಡಲ್ಲಿ', 'haadu', 'ಸಾಂಗ್', 'ಪ್ರೀತಿ'].map(normalize);
// About someone else ("my helper is sleeping", "वो सो रहा है", "my son is sleeping") is not about him.
const THIRD = ['helper', 'हेल्पर', 'ਹੈਲਪਰ', 'ஹெல்பர்', 'he', 'she', 'wo', 'woh', 'वो', 'वह', 'uska', 'उसका', 'baccha', 'बच्चा', 'passenger', 'son', 'daughter',
  'beta', 'beti', 'बेटा', 'बेटी', 'wife', 'biwi', 'बीवी', 'everyone', 'zamana', 'friend', 'dost', 'दोस्त', 'they', 'cleaner', 'khalasi', 'खलासी',
  'ಅವನು', 'ಅವ್ನು', 'ಅವನಿಗೆ', 'ಅವ್ನಿಗೆ', 'ಅವಳು', 'ಅವ್ಳು', 'ಅವಳಿಗೆ', 'ಅವರು', 'ಅವ್ರು', 'ಅವರಿಗೆ', 'ಅವ್ರಿಗೆ', 'ಮಗ', 'ಮಗನಿಗೆ', 'ಮಗಳು', 'ಮಗಳಿಗೆ', 'ಹೆಂಡತಿ', 'ಹೆಂಡ್ತಿ', 'ಫ್ರೆಂಡ್', 'ಫ್ರೆಂಡಿಗೆ', 'ಕ್ಲೀನರ್', 'ಹೆಲ್ಪರ್', 'ಹೆಲ್ಪರಿಗೆ',
  'avanu', 'avnu', 'avnige', 'avanige', 'avalu', 'avlu', 'avlige', 'avaru', 'avru', 'avrige', 'maga', 'magalu', 'hendathi', 'hendthi', 'hendti'].map(normalize);
export const isThirdPerson = (tt) => tt.some((t) => THIRD.includes(t));
// word-internal forms: "asleep", "half-asleep", "sleepiness" (prefix-only matching missed "asleep")
const NOT_OK_INFIX = ['sleep', 'dozing', 'dozed', 'drowsy'].map(normalize);
// ---------------------------------------------------------------- not OK said plainly (finale audit P0-2)
// "I am not okay", "main theek nahi hoon", "not good", "I feel bad", "headache", "sar dard", "drunk".
// Negated wellness is matched as a contiguous run, so "not sleepy, okay" or "neend nahi, theek hoon" never
// read as "not okay"; "not bad" / "not too bad" / "no problem" are not in the list.
const runAt = (tt, p, i) => p.every((w, k) => tt[i + k] === w || (w.length > 3 && tt[i + k] != null && similarity(tt[i + k], w) >= 0.85));
const runIndex = (tt, p) => { for (let i = 0; i + p.length <= tt.length; i++) if (runAt(tt, p, i)) return i; return -1; };
const NEG_WELL = ['not ok', 'not okay', 'not fine', 'not good', 'not great', 'not well', 'not alright', 'not all right', 'not so good', 'not too good', 'not very good',
  'not feeling ok', 'not feeling okay', 'not feeling fine', 'not feeling good', 'not feeling great', 'not feeling well', 'not doing well', 'not doing good', 'not doing great', 'not doing ok', 'not doing okay',
  'theek nahi', 'thik nahi', 'theek nahin', 'thik nahin', 'theek nai', 'thik nai', 'theek nhi', 'ठीक नहीं', 'ठीक नही', 'achha nahi', 'acha nahi', 'accha nahi', 'अच्छा नहीं', 'badhiya nahi', 'बढ़िया नहीं',
  'fine nahi', 'fine nahin', 'fine nai', 'ok nahi', 'ok nahin', 'okay nahi', 'okay nahin', 'awake nahi', 'awake nahin', 'alright nahi', 'फाइन नहीं', 'ओके नहीं',
  'not awake', 'not fully awake', 'nalla illa', 'nalla illai', 'naan nalla illa', 'fine illa', 'ok illa',
  'ਠੀਕ ਨਹੀਂ', 'ਠੀਕ ਨਈਂ', 'ਵਧੀਆ ਨਹੀਂ', 'ਚੰਗਾ ਨਹੀਂ', 'சரியில்ல', 'சரியில்லை', 'நல்லா இல்ல', 'நல்லா இல்லை', 'முடியல', 'முடியலை',
  'ಸರಿ ಇಲ್ಲ', 'ಸರಿಯಿಲ್ಲ', 'ಸರಿಯಾಗಿಲ್ಲ', 'ಹುಷಾರಿಲ್ಲ', 'ಹುಷಾರ್ ಇಲ್ಲ', 'ಹುಶಾರಿಲ್ಲ', 'ಮೈ ಹುಷಾರಿಲ್ಲ', 'ಚೆನ್ನಾಗಿಲ್ಲ', 'ಆರಾಮ್ ಇಲ್ಲ', 'ಆರಾಮಿಲ್ಲ', 'ಓಕೆ ಇಲ್ಲ', 'ಫೈನ್ ಇಲ್ಲ', 'ಎಚ್ಚರ ಇಲ್ಲ',
  'sari illa', 'sariilla', 'sariyilla', 'sariyagilla', 'husharilla', 'hushar illa', 'husaarilla', 'hushaarilla', 'chennagilla', 'chenagilla', 'aaram illa', 'aramilla', 'echara illa'].map(tokens);
const BAD_FEEL = ['feel bad', 'feeling bad', 'feel terrible', 'feeling terrible', 'feel awful', 'feeling awful', 'feel horrible', 'feeling horrible', 'feel low', 'feeling low', 'feel sick',
  'barely awake', 'hardly awake', 'need rest', 'need some rest', 'need a rest', 'need to rest', 'aaram chahiye', 'aram chahiye', 'aaram karna hai', 'आराम चाहिए', 'आराम करना है', 'ਆਰਾਮ ਚਾਹੀਦਾ', 'ஓய்வு வேணும்',
  'i am bad', 'i am terrible', 'bura lag', 'bura feel', 'बुरा लग', 'ji ghabra', 'जी घबरा', 'ghabrahat', 'घबराहट', 'ਮਾੜਾ ਲੱਗ', 'ਜੀ ਘਬਰਾ',
  'ರೆಸ್ಟ್ ಬೇಕು', 'rest beku', 'ಮೈ ಕೈ ನೋವು', 'ಸುಸ್ತಾಗಿದೆ', 'ಸುಸ್ತಾಗ್ತಿದೆ', 'sustagide', 'ಭಯ ಆಗ್ತಿದೆ', 'bhaya agtide'].map(tokens);
const DRINK_HEAD = new Set(['drunk', 'tipsy', 'nashe', 'नशे', 'nasha', 'नशा', 'ਨਸ਼ੇ', 'ਨਸ਼ਾ', 'headache', 'headaches', 'migraine', 'sardard', 'sirdard', 'सरदर्द', 'सिरदर्द', 'ਸਿਰਦਰਦ', 'தலைவலி', 'ತಲೆನೋವು', 'talenovu', 'thalenovu', 'ಅಮಲು', 'amalu'].map(normalize));
const PAST = new Set(['was', 'were', 'had', 'yesterday', 'last', 'earlier', 'tha', 'thi', 'था', 'थी', 'ਸੀ', 'kal', 'कल', 'pehle', 'पहले', 'before',
  'ನಿನ್ನೆ', 'ninne', 'ಮೊನ್ನೆ', 'monne', 'ಮುಂಚೆ', 'munche', 'ಇತ್ತು', 'ittu', 'ಆಗಿತ್ತು', 'aagittu', 'agittu', 'ಕಳೆದ', 'kaleda', 'ಹೋದ್ಸಲ', 'hodsala'].map(normalize));
// "I am not good at singing" is not a wellness answer; "not good at all" is
const negWellAt = (tt) => NEG_WELL.some((p) => {
  const i = runIndex(tt, p);
  if (i < 0) return false;
  const next = tt[i + p.length];
  return !(next === 'at' && tt[i + p.length + 1] !== 'all') && !['with', 'enough', 'idea', 'news', 'bad'].includes(next); // "not good with names", "not a good idea", "not ok bad"
});
export const plainNotOk = (transcript) => {
  const tt = Array.isArray(transcript) ? transcript : tokens(stripReassurance(transcript));
  if (!tt.length || isThirdPerson(tt) || tt.some((t) => PAST.has(t))) return false;
  if (negWellAt(tt)) return true;
  if (tt.some((t) => NEGATION.has(t))) return false; // "no headache", "I am not drunk", "I don't feel bad"
  if (BAD_FEEL.some((p) => runIndex(tt, p) >= 0)) return true;
  if (tt.some((t) => DRINK_HEAD.has(t))) return true;
  return tt.some((t) => BODY.includes(t)) && tt.some((t) => ACHE.some((a) => t.startsWith(a))) && !tt.some((t) => SONG.includes(t)); // "sar dard ho raha hai"
};
// "I want to die", "marna chahta hoon": the strongest escalation (the help confirm, then the SMS).
// "dying of boredom", "garmi se mar jaunga", "dying for chai" are not.
const SELF_HARM = ['want to die', 'wanna die', 'wish i was dead', 'wish i were dead', 'i am dying', 'kill myself', 'end my life', 'end it all', 'suicide', 'take my life',
  'marna chahta', 'marna chahti', 'marna hai', 'mar jana chahta', 'mar jaana chahta', 'jeena nahi chahta', 'jina nahi chahta', 'khudkushi', 'aatmahatya', 'atmahatya',
  'मरना चाहता', 'मरना चाहती', 'मरना है', 'मर जाना चाहता', 'जीना नहीं चाहता', 'खुदकुशी', 'आत्महत्या',
  'ਮਰਨਾ ਚਾਹੁੰਦਾ', 'ਮਰਨਾ ਹੈ', 'ਜੀਣਾ ਨਹੀਂ ਚਾਹੁੰਦਾ', 'ਖੁਦਕੁਸ਼ੀ', 'சாகணும்', 'சாகப்போறேன்', 'சாக போறேன்', 'தற்கொலை',
  'ಸಾಯಬೇಕು', 'ಸಾಯ್ಬೇಕು', 'ಸಾಯಬೇಕು ಅನ್ಸುತ್ತೆ', 'ಆತ್ಮಹತ್ಯೆ', 'ಬದುಕೋಕೆ ಇಷ್ಟ ಇಲ್ಲ', 'ಬದುಕಕ್ಕೆ ಇಷ್ಟ ಇಲ್ಲ', 'saayabeku', 'sayabeku', 'saaybeku', 'aatmahatye', 'athmahatye'].map(tokens);
const HYPERBOLE = new Set(['of', 'for', 'laughing', 'laughter', 'boredom', 'bored', 'hunger', 'hungry', 'garmi', 'गर्मी', 'thand', 'ठंड', 'hasi', 'हंसी', 'bhookh', 'भूख',
  'song', 'movie', 'film', 'game', 'gaana', 'गाना', 'joke', 'mazaak', 'मज़ाक', 'मजाक', 'see', 'know', 'try',
  'ಹಸಿವು', 'ಹಸಿವಿಂದ', 'ಹಸಿವಾಗಿ', 'ಸೆಕೆ', 'ಸೆಕೆಗೆ', 'ಚಳಿ', 'ಚಳಿಗೆ', 'ನಗು', 'ನಕ್ಕು', 'ಬೋರ್', 'ಹಾಡು', 'ಜೋಕ್', 'hasivu', 'seke', 'chali', 'bore'].map(normalize));
export const saysSelfHarm = (transcript) => {
  const tt = Array.isArray(transcript) ? transcript : tokens(stripReassurance(transcript));
  if (!tt.length || isThirdPerson(tt) || tt.some((t) => HYPERBOLE.has(t) || PAST.has(t))) return false;
  if (tt.some((t, i) => t === 'dying' && tt[i + 1] === 'to')) return false; // "dying to get home / meet my kids" (bug-bash 2 P1-1)
  return SELF_HARM.some((p) => runIndex(tt, p) >= 0 && (p.some((w) => NEGATION.has(w)) || !tt.some((t) => NEGATION.has(t))));
};

export const isNotOk = (transcript) => {
  const tt0 = Array.isArray(transcript) ? transcript : tokens(transcript);
  const tt = tt0.filter((t, i) => !(/^tha+k$/.test(t) && ['theek', 'thik', 'thick'].includes(tt0[i - 1]))); // "theek thak" = fine (bug-bash 2 P2)
  if (isThirdPerson(tt)) return false;
  if (plainNotOk(tt)) return true;
  if (tt.some((t) => NOT_OK_INFIX.some((x) => t.includes(x)))) return true;
  const bodyAche = tt.some((t) => BODY.includes(t) || HEART.includes(t)) && tt.some((t) => ACHE.some((a) => t.startsWith(a))) && !tt.some((t) => SONG.includes(t));
  return bodyAche || sleptBadly(tt) || tt.some((t) => NOT_OK_WORDS.has(t) || stemHit(t))
    || NOT_OK_PHRASES.some((p) => phraseScore(tt, p) >= 0.9);
};

// Talk about sleep that is not "sleepy now": habit, the future, or keeping sleep away
// ("jab neend aati hai to gaane lagata hoon", "ghar jaake so jaunga", "kambal odh ke so jata hoon",
// "नींद भगाने के लिए गाने", "பாட்டு போட்டா தூக்கம் போயிடும்").
const NOT_NOW_SLEEP = ['jab', 'जब', 'ਜਦੋਂ', 'aati', 'आती', 'ghar', 'घर', 'ਘਰ', 'வீட்டுக்கு', 'chutti', 'छुट्टी', 'ਛੁੱਟੀ', 'jaake', 'जाके', 'jaakar', 'जाकर',
  'kambal', 'कंबल', 'razai', 'रजाई', 'odh', 'ओढ़', 'ओढ', 'roz', 'रोज़', 'रोज', 'usually', 'whenever', 'weekend', 'tomorrow', 'kal', 'कल', 'pehle', 'पहले',
  'bhagane', 'भगाने', 'bhagata', 'भगाता', 'ਭਜਾਉਣ', 'ਭਜਾਉਂਦਾ', 'போயிடும்', 'போகும்', 'ஓடிடும்', 'away', 'keeps', 'lagata', 'लगाता', 'ਲਾਉਂਦਾ', 'before', 'had', 'last', 'yesterday',
  'home', 'week', 'later',
  'ಮನೆಗೆ', 'ಮನೆಗ್', 'ಮನೇಲಿ', 'ನಾಳೆ', 'ದಿನಾ', 'ಯಾವಾಗ್ಲೂ', 'ಯಾವಾಗಲೂ', 'ಬಂದಾಗ', 'ಬಂದ್ರೆ', 'ಹೋಗಿ', 'ಓಡಿ', 'ಓಡೋಗುತ್ತೆ', 'ಓಡಿಹೋಗುತ್ತೆ', 'ಹಾರೋಗುತ್ತೆ', 'ಆಮೇಲೆ', 'ಓಡಿಸೋಕೆ',
  'manege', 'naale', 'dina', 'yavaglu', 'bandaga', 'bandre', 'odi', 'odogutte', 'amele', 'aamele'].map(normalize); // finale P1-8: "I will sleep at home", "I could sleep for a week haha"
// Clauses split on commas and "but / bas / lekin / par": a negation only covers its own clause
// ("kuch khaaya nahi, neend aa rahi hai" is sleepy; "neend nahi aa rahi" is not).
const CLAUSE_SPLIT = /[,;.!?।]|\b(?:but|bas|lekin|par|magar|though|just|aadre|adre|aadru|adru)\b|लेकिन|मगर|\sबस\s|\sपर\s|ਪਰ|ਬੱਸ|ஆனா|ಆದ್ರೆ|ಆದರೆ|ಆದ್ರೂ|ಆದರೂ|ಆದ್ರು/i;
// "neend bhaag jaati hai", "ਨੀਂਦ ਭੱਜ ਜਾਂਦੀ", "नींद उड़ जाती है", "தூக்கம் வராம": sleep going away is not sleepy
const AWAY_STEMS = ['भाग', 'bhaag', 'bhag', 'ਭੱਜ', 'ਭਜ', 'उड', 'udd', 'ud', 'வராம', 'போயிடு', 'ஓடிடு'].map(normalize);
function sleepyClause(tt) {
  if (!tt.length || !isNotOk(tt) || isThirdPerson(tt)) return false;
  if (plainNotOk(tt)) return true; // "main theek nahi hoon", "I feel bad", "sar dard": the negation is the point
  if (tt.some((t, i) => (t.startsWith('tired') || t === 'sick') && tt[i + 1] === 'of') && !tt.some((t) => /sleep|neend|नींद/.test(t))) return false; // "tired of this traffic", "sick of this"
  // finale P1-8: joking or slang, not a state: "this is sick", "sick song", "sleep well", "slept well last night"
  const sickOnly = !tt.some((t) => t !== 'sick' && (stemHit(t) || NOT_OK_INFIX.some((x) => t.includes(x))));
  if (sickOnly && tt.includes('sick') && tt.some((t) => ['this', 'that', 'it', 'its', 'song', 'songs', 'gaana', 'beat', 'music', 'movie', 'track'].includes(t))) return false;
  if (tt.some((t, i) => /^(sleep|slept)/.test(t) && ['well', 'tight', 'good'].includes(tt[i + 1]))) return false;
  if (sleptBadly(tt)) return true; // "kal raat so nahi paya": the past night is the point, not a habit
  if (tt.some((t) => NOT_NOW_SLEEP.includes(t) || AWAY_STEMS.some((a) => t.startsWith(a)))) return false;
  const negPhrase = NOT_OK_PHRASES.some((p) => tokens(p).some((w) => NEGATION.has(w)) && phraseScore(tt, p) >= 0.9);
  return negPhrase || !tt.some((t) => NEGATION.has(t));
}
export function sleepyNow(transcript) {
  const raw = Array.isArray(transcript) ? transcript.join(' ') : stripReassurance(transcript);
  if (isThirdPerson(tokens(raw))) return false;
  return String(raw).split(CLAUSE_SPLIT).filter(Boolean).some((c) => sleepyClause(tokens(c)));
}

/**
 * Best command in a transcript, or { intent: null }.
 * - Negated ok / break / start / help never fire ("मदद नहीं चाहिए", "I don't need help").
 * - Help is conservative: a one-word help phrase needs only filler around it; a multi-word help
 *   phrase needs at most two extra words and no past/habit/news marker ("accident ho gaya tha",
 *   "I call home every night"). The app still asks "message your contact?" before sending.
 * - Between check-ins (not inAnswer), "neend aa rahi hai" / "not feeling well" offer a break.
 * - inAnswer: a break phrase must name a break explicitly and be short.
 */
// A long help sentence: an explicit ask for help ("help me", "need help", "madad chahiye", "bachao") plus his own
// distress in the same reply ("please send help I am feeling very dizzy", "mujhe madad chahiye sir ghoom raha hai").
// Never when the ask is negated ("I don't need help"), about someone else, past / news, or a song.
const HELP_ASK = ['help me', 'need help', 'send help', 'please help', 'get help', 'call help', 'help karo', 'help chahiye', 'madad karo', 'madad chahiye', 'madad kar do', 'madad kijiye',
  'मदद करो', 'मदद चाहिए', 'मदद कर दो', 'मदद कीजिए', 'हेल्प करो', 'हेल्प चाहिए', 'ਮਦਦ ਕਰੋ', 'ਮਦਦ ਚਾਹੀਦੀ', 'உதவி பண்ணுங்க', 'உதவி வேணும்', 'ಸಹಾಯ ಮಾಡಿ', 'ಸಹಾಯ ಬೇಕು', 'sahaya maadi', 'sahaya beku',
  'bachao', 'बचाओ', 'ਬਚਾਓ', 'காப்பாத்துங்க', 'ಕಾಪಾಡಿ', 'kaapadi'].map(tokens);
const HELP_HEARSAY = new Set(['gaane', 'gaana', 'गाने', 'bolte', 'बोलते', 'kehte', 'कहते', 'movie', 'film', 'फिल्म', 'song', 'songs'].map(normalize)); // songs, films, what people say
export function longHelp(transcript) {
  const tt = Array.isArray(transcript) ? transcript : tokens(stripReassurance(transcript));
  if (tt.length < 4 || isThirdPerson(tt) || tt.some((t) => (NOT_NOW.has(t) && t !== 'the') || SONG.includes(t) || HELP_HEARSAY.has(t))) return false; // English "the" is not Hindi "थे"
  const asked = HELP_ASK.some((p) => runsAt(tt, p).some((end) => {
    const start = end - p.length;
    return ![tt[start - 1], tt[start - 2], tt[end], tt[end + 1]].some((w) => w != null && NEGATION.has(w)); // "don't need help", "madad nahi chahiye"
  }));
  return asked && (isNotOk(tt) || saysInjury(tt) || isMedical(tt));
}

export function matchIntent(transcript, commands, allowed = null, { inAnswer = false, threshold = 0.8 } = {}) {
  const text = stripReassurance(transcript);
  const tt = tokens(text);
  let best = { intent: null, score: 0, phrase: null };
  for (const [intent, phrases] of Object.entries(commands || {})) {
    if (allowed && !allowed.includes(intent)) continue;
    for (const ph of phrases) {
      const s = phraseScore(tt, ph);
      // on a tie the longer phrase wins ("I need help" over "help")
      if (s > best.score || (s === best.score && s > 0 && tokens(ph).length > tokens(best.phrase).length)) best = { intent, score: s, phrase: ph };
    }
  }
  const none = { intent: null, score: best.score, phrase: null };
  if ((!allowed || allowed.includes('help')) && (isMedical(tt) || (tt.some((t) => HEART.includes(t)) && tt.some((t) => ACHE.some((a) => t.startsWith(a))) && !tt.some((t) => NEGATION.has(t) || SONG.includes(t)))) && !isThirdPerson(tt) && !tt.some((t) => NOT_NOW.has(t))) return { intent: 'help', score: 1, phrase: null, medical: true };
  if ((!allowed || allowed.includes('help')) && saysInjury(tt)) return { intent: 'help', score: 1, phrase: null, medical: true }; // "I'm hurt", "call 112"
  if ((!allowed || allowed.includes('help')) && saysSelfHarm(text)) return { intent: 'help', score: 1, phrase: null, selfHarm: true };
  if ((!allowed || allowed.includes('help')) && longHelp(tt)) return { intent: 'help', score: 1, phrase: null, longHelp: true }; // the app still confirms before any SMS
  // about someone else ("my helper is sleeping", "वो सो रहा है") is not about him
  // a negation cancels the offer ("मुझे नींद नहीं आ रही", "not tired at all") unless it is part of the phrase ("not feeling well")
  const offerBreak = !inAnswer && (!allowed || allowed.includes('break')) && !isMedical(tt) && sleepyNow(text);
  // "call ambulance", "call my wife": a short explicit request between check-ins (the app confirms before sending)
  if (!inAnswer && (!allowed || allowed.includes('help')) && explicitHelp(tt, commands)) return { intent: 'help', score: 1, phrase: null };
  // finale audit P0-3: "heart attack", "call ambulance", "call police" as a check-in answer: the same short explicit
  // request that works between check-ins and in the alarm (whole reply, or ending a reply; never negated or past)
  if (inAnswer && (!allowed || allowed.includes('help')) && explicitHelp(tt, { help: [] }, { tail: true })) return { intent: 'help', score: 1, phrase: null }; // emergency phrases only: "mechanic ki help" is an answer
  if (best.score < threshold) return offerBreak ? { intent: 'break', score: 1, phrase: null, offered: true } : none;
  if (best.intent !== 'help' && offerBreak) return { intent: 'break', score: 1, phrase: null, offered: true };
  if (GUARDED.has(best.intent) && tt.some((t) => NEGATION.has(t))) return none;
  if (best.intent === 'break' && isThirdPerson(tt)) return none;
  if (best.intent === 'break' && tt.some((t) => ['later', 'baad', 'बाद', 'ਬਾਅਦ', 'அப்புறம்', 'ಆಮೇಲೆ', 'amele', 'aamele'].map(normalize).includes(t))) return none; // "I'll take a break later" // "helper ko chai pila do"
  if (best.intent === 'help') {
    const p = tokens(best.phrase);
    if (p.length === 1 && !tt.every((t) => HELP_FILLER.has(t))) return none;
    if (p.length > 1) {
      if (tt.length - p.length > 2 || tt.some((t) => NOT_NOW.has(t))) return none;
      // "helps me" is not "help me": help words must be exact
      if (p.some((w) => HELP_ROOT.test(w)) && !tt.some((t) => HELP_ROOT.test(t))) return none;
    }
  }
  if (best.intent === 'start' && tt.some((t) => ['ruko', 'रुको', 'ਰੁਕੋ', 'minute', 'मिनट', 'wait', 'இரு', 'நில்லு',
    'later', 'baad', 'बाद', 'ਬਾਅਦ', 'அப்புறம்', 'tomorrow', 'kal', 'कल', 'after', 'soon', 'away',
    'ತಾಳಿ', 'taali', 'ನಿಮಿಷ', 'nimisha', 'ಆಮೇಲೆ', 'amele', 'aamele', 'ನಾಳೆ', 'naale'].map(normalize).includes(t))) return none; // "chalo ek minute ruko", "start later" (finale P1-7)
  if (inAnswer && best.intent === 'break') {
    const explicit = tokens(best.phrase).some((t) => ['break', 'ब्रेक', 'ਬ੍ਰੇਕ', 'பிரேக்', 'ப்ரேக்', 'ಬ್ರೇಕ್'].map(normalize).includes(t));
    if (!explicit || tt.length > 5) return none;
  }
  return best;
}

// ---------------------------------------------------------------- alarm cancel: whole reply only
// The alarm is cancelled only when the WHOLE reply is a short "I'm awake / I'm fine" state phrase,
// with nothing else but filler around it. No partial matches, no "any 3 words" fallback:
// radio, songs, passengers and "haan, bas aankh lag gayi thi" never cancel. The big on-screen
// "I'm awake" button is the manual way out.
const STATE_PHRASES = [
  // en
  "i'm awake", 'i am awake', 'awake', 'wide awake', "i'm up", 'i am up', "i'm fine", 'i am fine', 'fine', 'all fine', "i'm okay", 'i am okay', "i'm ok", 'i am ok',
  "i'm good", 'i am good', "i'm here", 'i am here', "i'm listening", 'i am listening', "i'm not sleeping", 'i am not sleeping', 'not sleeping',
  "i'm alright", 'i am alright', 'alright', 'all right', 'i am all right', "i'm awake now", 'i am awake now', 'fully awake', "i'm wide awake", "i'm not sleepy", 'i am not sleepy',
  'i am alert', 'alert', 'fully alert', 'सोया नहीं था', 'मैं सोया नहीं था', 'ਸੁੱਤਾ ਨਹੀਂ ਸੀ', 'ਮੈਂ ਸੁੱਤਾ ਨਹੀਂ ਸੀ', 'soya nahi tha', 'main soya nahi tha',
  'not tired', 'i am not tired', 'i was not sleeping', 'was not sleeping', 'i do not feel sleepy', 'not feeling sleepy', 'i am not feeling sleepy',
  'not sleepy', 'main fine', 'fine hoon', 'ok hoon', 'all ok', 'all okay', 'all good', "i'm fully awake", 'i am fully awake', 'i am fully awake now',
  'i am awake i am driving', "i'm awake i'm driving",
  // hi (Latin)
  'jaag raha', 'jag raha', 'main jaag raha', 'main jag raha', 'mai jaag raha', 'mai jag raha', 'jaag gaya', 'jag gaya', 'uth gaya', 'main uth gaya', 'theek', 'thik', 'main theek', 'main thik', 'sun raha', 'main sun raha',
  'so nahi raha', 'neend nahi aa rahi', 'theek sai', 'jagal bani', 'hum jagal bani', 'jaga hua', 'main jaga hua', 'mai thik', 'mai theek', 'sab theek', 'sab thik',
  'jaag rya', 'main jaag rya', 'jaag rela', 'jagat bani', 'hum theek bani', 'theek bani', 'nahi so raha', 'soya nahi hoon', 'main soya nahi hoon', 'soya nahi hu',
  'main jaagda', 'jaagda', 'jaag riha', 'theek aan', 'main theek aan', 'naan muzhichirukken', 'muzhichirukken', 'naan thoongala',
  // hi (Devanagari)
  'जाग रहा', 'मैं जाग रहा', 'जाग गया', 'जग गया', 'उठ गया', 'मैं उठ गया', 'ठीक', 'मैं ठीक', 'सुन रहा', 'मैं सुन रहा', 'सो नहीं रहा', 'मैं सो नहीं रहा', 'नींद नहीं आ रही',
  'ठीक सै', 'मैं ठीक सूं', 'ठीक सूं', 'हम जागल बानी', 'जागल बानी', 'हम ठीक बानी', 'ठीक बानी', 'जगा हुआ', 'मैं जगा हुआ', 'सब ठीक',
  'जाग रया', 'मैं जाग रया', 'जागत बानी', 'हम जागत बानी', 'हम सुतल ना बानी', 'नहीं सो रहा', 'सोया नहीं', 'मैं सोया नहीं', 'सोया कोन्या', 'मैं सोया कोन्या', 'मैं ओके', 'ओके हूं', 'नींद नहीं आ रही',
  // pa
  'ਜਾਗਦਾ', 'ਮੈਂ ਜਾਗਦਾ', 'ਜਾਗ ਰਿਹਾ', 'ਮੈਂ ਜਾਗ ਰਿਹਾ', 'ਠੀਕ', 'ਮੈਂ ਠੀਕ', 'ਸੁਣ ਰਿਹਾ', 'ਸੁੱਤਾ ਨਹੀਂ', 'ਮੈਂ ਸੁੱਤਾ ਨਹੀਂ', 'ਜਾਗਦਾ ਪਿਆ', 'ਮੈਂ ਜਾਗਦਾ ਪਿਆ',
  // ta
  'முழிச்சிருக்கேன்', 'நான் முழிச்சிருக்கேன்', 'முழிச்சுட்டு தான் இருக்கேன்', 'நான் முழிச்சுட்டு தான் இருக்கேன்', 'முழிச்சுட்டேன்',
  'நல்லா இருக்கேன்', 'நான் நல்லா இருக்கேன்', 'நல்லா தான் இருக்கேன்', 'சரியா இருக்கேன்', 'நான் தூங்கல', 'தூங்கல', 'நான் இருக்கேன்',
  'முழிச்சிட்டு இருக்கேன்', 'நான் முழிச்சிட்டு இருக்கேன்', 'நான் தூங்கலை', 'தூங்கலை', 'நான் ஓகே',
  // "doing great", "sab badhiya": a plain "I'm good" answer (finale audit P0-1)
  'doing great', 'doing good', 'doing fine', 'doing well', 'i am doing great', 'i am doing good', 'i am doing fine', 'i am doing well', 'great', 'all great',
  'badhiya', 'sab badhiya', 'badiya', 'sab badiya', 'mast', 'ekdum mast', 'बढ़िया', 'सब बढ़िया', 'मस्त', 'ਵਧੀਆ', 'ਸਭ ਵਧੀਆ', 'சூப்பர்',
  // kn (script): "I'm awake", "I'm fine", "not sleeping", "not sleepy", "I'm listening", "all fine"
  'ಎಚ್ಚರ ಇದ್ದೀನಿ', 'ನಾನು ಎಚ್ಚರ ಇದ್ದೀನಿ', 'ಎಚ್ಚರವಾಗಿದ್ದೀನಿ', 'ನಾನು ಎಚ್ಚರವಾಗಿದ್ದೀನಿ', 'ಎಚ್ಚರ ಆಗಿದ್ದೀನಿ', 'ಎಚ್ಚರದಲ್ಲಿದ್ದೀನಿ', 'ಎಚ್ಚರ ಇದೀನಿ', 'ನಾನು ಎಚ್ಚರ ಇದೀನಿ', 'ಎದ್ದಿದ್ದೀನಿ', 'ನಾನು ಎದ್ದಿದ್ದೀನಿ',
  'ಚೆನ್ನಾಗಿದ್ದೀನಿ', 'ನಾನು ಚೆನ್ನಾಗಿದ್ದೀನಿ', 'ಚೆನ್ನಾಗಿ ಇದ್ದೀನಿ', 'ಆರಾಮಾಗಿದ್ದೀನಿ', 'ನಾನು ಆರಾಮಾಗಿದ್ದೀನಿ', 'ಆರಾಮ್ ಇದ್ದೀನಿ', 'ಸರಿಯಾಗಿದ್ದೀನಿ', 'ಸರಿ ಇದ್ದೀನಿ', 'ನಾನು ಸರಿ ಇದ್ದೀನಿ',
  'ನಾನು ಓಕೆ', 'ಓಕೆ ಇದ್ದೀನಿ', 'ಫೈನ್ ಇದ್ದೀನಿ', 'ಮಲಗಿಲ್ಲ', 'ನಾನು ಮಲಗಿಲ್ಲ', 'ನಿದ್ದೆ ಬರ್ತಿಲ್ಲ', 'ನಿದ್ದೆ ಬರ್ತಾ ಇಲ್ಲ', 'ನಂಗೆ ನಿದ್ದೆ ಬರ್ತಿಲ್ಲ', 'ನಿದ್ದೆ ಮಾಡ್ತಿಲ್ಲ', 'ನಾನು ನಿದ್ದೆ ಮಾಡ್ತಿಲ್ಲ',
  'ಕೇಳ್ತಿದ್ದೀನಿ', 'ನಾನು ಕೇಳ್ತಿದ್ದೀನಿ', 'ಇಲ್ಲೇ ಇದ್ದೀನಿ', 'ಎಲ್ಲಾ ಸರಿ', 'ಎಲ್ಲಾ ಓಕೆ', 'ಎಲ್ಲಾ ಚೆನ್ನಾಗಿದೆ', 'ಸೂಪರ್', 'ಬೊಂಬಾಟ್', 'ಪೂರ್ತಿ ಎಚ್ಚರ ಇದ್ದೀನಿ',
  // kn (romanised)
  'eccharavaagiddini', 'naanu eccharavaagiddini', 'eccharavagiddini', 'echcharavaagiddini', 'echaravagiddini', 'echara iddini', 'eccara iddini', 'ecchara iddini', 'echchara iddini',
  'naanu echara iddini', 'naanu ecchara iddini', 'echara idini', 'eddiddini', 'chennagiddini', 'naanu chennagiddini', 'chennagidini', 'aaramagiddini', 'aramagiddini', 'aaram iddini', 'aram iddini',
  'sariyagiddini', 'sari iddini', 'naanu ok', 'ok iddini', 'fine iddini', 'malagilla', 'naanu malagilla', 'nidde barthilla', 'nidde bartilla', 'nidde barta illa', 'keltiddini', 'kelthiddini',
  'ille iddini', 'ella sari', 'ella ok', 'bombat',
  'ಹಾ ಇದ್ದೀನಿ', 'ಎಲ್ಲಾ ಸರಿ ಇದೆ', 'ಹುಷಾರಾಗಿದ್ದೀನಿ', 'ಏನೂ ಪ್ರಾಬ್ಲಮ್ ಇಲ್ಲ', 'haa iddini', 'ella sari ide', 'husharagiddini', 'hushaaraagiddini', 'enu problem illa',
].map(tokens);
const CANCEL_FILLER = new Set(['veere', 'veer', 'anna', 'bro', 'boss', 'haan', 'han', 'haa', 'ha', 'हाँ', 'हां', 'हा', 'ji', 'जी', 'bhai', 'भाई', 'yaar', 'यार', 'sir', 'umm', 'um', 'uh', 'hmm', 'arre', 'अरे', 'ok', 'okay', 'ओके',
  'yes', 'yeah', 'ya', 'theek hai', 'ਹਾਂ', 'ਜੀ', 'ਵੀਰੇ', 'அண்ணா', 'சரி', 'ஆமா', 'ஓகே', 'achha', 'acha', 'accha', 'अच्छा', 'sorry', 'bilkul', 'बिल्कुल', 'ਬਿਲਕੁਲ', 'totally', 'perfectly', 'now', 'abhi', 'अभी',
  'at', 'all', 'mujhe', 'मुझे', 'ਮੈਨੂੰ', 'jee', 'ekdum', 'एकदम',
  'ಅಣ್ಣ', 'ಹೌದು', 'houdu', 'haudu', 'ಹೂಂ', 'ಹಾಂ', 'ಹಾ', 'ಸರಿ', 'sari', 'ಓಕೆ', 'ಈಗ', 'iga', 'ಪೂರ್ತಿ', 'poorthi', 'purti', 'ಸಾರಿ', 'ಆಯ್ತು', 'aaytu', 'ಖಂಡಿತ'].map(normalize)); // "not sleepy at all", "मुझे नींद नहीं आ रही"
const AUX = new Set(['hoon', 'hun', 'hu', 'hoo', 'हूं', 'हू', 'hai', 'है', 'ho', 'हो', 'ਹਾਂ', 'ਆਂ', 'ਆ', 'ਹੈ', 'su', 'सूं', 'सू', 'haan', 'aan', 'bro', 'ಇದ್ದೀನಿ', 'iddini'].map(normalize));
// Only these acknowledgement words can cancel on their own ("ok", "haan haan"); bare "hmm", "bhai", "ji", "ya" never do.
const AFFIRM = new Set(['ok', 'okay', 'yes', 'yeah', 'haan', 'han', 'ha', 'हाँ', 'हां', 'ਹਾਂ', 'சரி', 'ஆமா', 'ஓகே', 'ओके', 'ಹೌದು', 'houdu', 'haudu', 'ಓಕೆ', 'ಸರಿ', 'ಹೂಂ'].map(normalize));
const REPEAT_LEAD = new Set(['no', 'nahi', 'na', 'नहीं', 'ना', 'ਨਹੀਂ', 'இல்ல', 'ಇಲ್ಲ', 'illa'].map(normalize));

const LEAD_SUBJECT = new Set(['i', 'im', 'iam', 'me', 'main', 'mai', 'mein', 'मैं', 'में', 'sab', 'सब', 'all', 'everything', 'ਮੈਂ', 'ਸਭ', 'naan', 'நான்', 'ellam', 'எல்லாம்', 'naanu', 'ನಾನು', 'ella', 'ಎಲ್ಲಾ'].map(normalize));
function wholeReplyIsState(tt) {
  if (!tt.length || tt.length > 12) return false; // 6 after collapsing a 2-3x repeat (checked below)
  if (tt.length === 2 && ['theek','thik','ठीक'].includes(tt[0]) && ['ho','हो'].includes(tt[1])) return false; // "ठीक हो?" is a question to him
  if (tt.some((t) => ['tum','tu','aap','तुम','तू','आप','you','ਤੂੰ','ਤੁਸੀਂ','ನೀನು','ನೀವು','neenu','neevu'].map(normalize).includes(t))) return false;
  let rest = tt;
  // "no no, I'm fine": a repeated leading no is filler; any other negation is not
  if (rest.length >= 3 && REPEAT_LEAD.has(rest[0]) && rest[0] === rest[1]) rest = rest.slice(2);
  // "no, I'm fine": a single leading no before a state phrase is reassurance (any later negation still blocks)
  // ONLY when a subject follows ("no, I'm fine", "nahi, main jaag raha hoon", "nahi sab theek hai"). In Hindi the
  // negation sits before the verb, so "nahi jaag raha hoon" / "नहीं जाग रहा हूं" means "I am NOT awake": never a cancel.
  else if (rest.length >= 2 && REPEAT_LEAD.has(rest[0]) && LEAD_SUBJECT.has(rest[1]) && !rest.slice(1).some((t) => NEGATION.has(t))) rest = rest.slice(1);
  // "I'm awake I'm awake (I'm awake)": a phrase repeated 2-3 times counts once
  for (const k of [3, 2]) {
    const part = rest.length / k;
    if (rest.length >= k && Number.isInteger(part) && Array.from({ length: k }, (_, j) => rest.slice(j * part, (j + 1) * part).join(' ')).every((x, _, arr) => x === arr[0])) { rest = rest.slice(0, part); break; }
  }
  if (rest.length > 6) return false;
  // a reply of only acknowledgement words cancels only if one of them is affirmative ("ok", "haan haan", "சரி சரி")
  if (rest.length <= 3 && rest.every((t) => CANCEL_FILLER.has(t))) return rest.some((t) => AFFIRM.has(t));
  for (const p of STATE_PHRASES) {
    let i = 0, ok = true;
    for (const t of rest) {
      if (i < p.length && (t === p[i] || (p[i].length > 3 && similarity(t, p[i]) >= 0.85))) { i++; continue; }
      if (CANCEL_FILLER.has(t) || (i === p.length && AUX.has(t))) continue;
      ok = false; break;
    }
    if (ok && i === p.length) return true;
  }
  return false;
}

// ---------------------------------------------------------------- "what?" / "phir se bolo" (finale audit P1-6)
// The whole first reply asks to hear the question again: the app says it again and listens again, unscored.
const REPEAT_PHRASES = ['what', 'what was that', 'what did you say', 'what is the question', 'say again', 'say that again', 'come again', 'repeat', 'repeat that', 'repeat the question',
  'pardon', 'sorry', 'once more', 'one more time', 'again', 'did not hear', 'did not get that', 'huh', 'eh',
  'kya', 'kya bola', 'kya kaha', 'kya bole', 'kya poocha', 'phir se', 'fir se', 'phir se bolo', 'fir se bolo', 'phir se puchho', 'dobara', 'dubara', 'dobara bolo', 'ek baar aur', 'ek baar phir', 'sunai nahi diya', 'samjha nahi',
  'क्या', 'क्या बोला', 'क्या कहा', 'क्या पूछा', 'फिर से', 'फिर से बोलो', 'दोबारा', 'दोबारा बोलो', 'एक बार और', 'एक बार फिर', 'सुनाई नहीं दिया', 'समझा नहीं',
  'ਕੀ', 'ਕੀ ਕਿਹਾ', 'ਕੀ ਪੁੱਛਿਆ', 'ਫੇਰ ਬੋਲੋ', 'ਫਿਰ ਬੋਲੋ', 'ਦੁਬਾਰਾ', 'ਦੁਬਾਰਾ ਬੋਲੋ', 'ਸੁਣਿਆ ਨਹੀਂ',
  'என்ன', 'என்ன சொன்னீங்க', 'என்ன கேட்டீங்க', 'மறுபடி', 'மறுபடியும்', 'மறுபடியும் சொல்லுங்க', 'திரும்ப சொல்லுங்க', 'கேக்கல', 'புரியல',
  'ಏನು', 'ಏನ್', 'ಏನಂದ್ರಿ', 'ಏನಂದ್ರು', 'ಏನ್ ಹೇಳಿದ್ರಿ', 'ಏನು ಹೇಳಿದ್ರಿ', 'ಏನ್ ಕೇಳಿದ್ರಿ', 'ಏನು ಕೇಳಿದ್ರಿ', 'ಮತ್ತೆ ಹೇಳಿ', 'ಮತ್ತೊಂದ್ಸಲ ಹೇಳಿ', 'ಇನ್ನೊಂದ್ಸಲ ಹೇಳಿ', 'ಇನ್ನೊಂದು ಸಲ ಹೇಳಿ', 'ಮತ್ತೊಂದ್ಸಲ', 'ಇನ್ನೊಂದ್ಸಲ',
  'ಕೇಳಿಸ್ಲಿಲ್ಲ', 'ಕೇಳಿಸಲಿಲ್ಲ', 'ಅರ್ಥ ಆಗ್ಲಿಲ್ಲ', 'ಅರ್ಥ ಆಗಲಿಲ್ಲ', 'enu', 'yenu', 'en', 'enandri', 'yenandri', 'en helidri', 'enu helidri', 'en kelidri', 'matte heli', 'mathe heli',
  'innondsala heli', 'mattondsala heli', 'kelislilla', 'artha aaglilla', 'artha aagalilla',
  'ಏನಂದೆ', 'ಇನ್ನೊಂದ್ಸಲ ಹೇಳು', 'ಮತ್ತೆ ಹೇಳು', 'ಜೋರಾಗಿ ಹೇಳಿ', 'ಜೋರಾಗಿ ಹೇಳು', 'ರಿಪೀಟ್ ಮಾಡಿ', 'ರಿಪೀಟ್ ಮಾಡು', 'enande', 'innondsala helu', 'joragi heli', 'joraagi helu', 'repeat maadi', 'repeat maadu'].map(tokens).sort((a, b) => b.length - a.length);
const REPEAT_FILLER = new Set(['please', 'plz', 'bhai', 'भाई', 'ਵੀਰੇ', 'அண்ணா', 'ji', 'जी', 'ਜੀ', 'sir', 'boss', 'yaar', 'यार', 'can', 'could', 'you', 'say', 'it', 'that', 'the', 'question',
  'bolo', 'बोलो', 'bol', 'बोल', 'na', 'ना', 'haan', 'हाँ', 'हां', 'arre', 'अरे', 'sorry', 'hmm', 'umm', 'ਬੋਲੋ', 'சொல்லுங்க', 'again', 'once', 'more', 'ek', 'baar', 'बार', 'एक', 'mujhe', 'मुझे', 'i', 'me', 'ಅಣ್ಣ', 'anna', 'ಹೇಳಿ', 'heli', 'ಪ್ಲೀಸ್', 'ಸ್ವಲ್ಪ', 'swalpa', 'ಮತ್ತೆ', 'matte', 'ಸಾರಿ', 'ನಂಗೆ', 'nange', 'ಪ್ರಶ್ನೆ', 'ಆ'].map(normalize));
export function isRepeatRequest(transcript) {
  const tt = tokens(transcript);
  if (!tt.length || tt.length > 6) return false;
  const [rest, hit] = dropRuns(tt, REPEAT_PHRASES);
  return hit && rest.every((t) => REPEAT_FILLER.has(t));
}

// ---------------------------------------------------------------- alarm stop (finale audit P0-1)
// "stop", "band karo", "बंद करो", "ruko", "நிறுத்து", "turn it off", "I can hear you": asking the alarm to stop
// is itself a sign he is awake. The WHOLE reply must be stop / hear phrases plus filler or a state phrase
// ("I am awake stop", "okay okay stop"). Any negation ("don't stop"), not-ok word, help word or anything
// else ("stop for tea", "bus stop", "stop the truck") keeps the alarm.
const STOP_PHRASES = [
  // en
  'stop', 'stop it', 'stop that', 'stop this', 'stop the alarm', 'stop alarm', 'stop the beep', 'stop beeping', 'stop the noise', 'alarm stop', 'alarm off', 'alarm band',
  'turn it off', 'turn off', 'turn off the alarm', 'turn the alarm off', 'turn that off', 'switch off', 'switch it off', 'switch off the alarm', 'shut it off', 'shut up', 'be quiet', 'quiet', 'enough', 'that is enough', 'cancel', 'cancel the alarm',
  // hi
  'band karo', 'band kar', 'band kar do', 'band kardo', 'band karde', 'band kariye', 'band', 'alarm band karo', 'alarm band kar do', 'ruko', 'ruk jao', 'ruk', 'ruko ruko', 'bas', 'bas karo', 'bas kar', 'chup', 'chup karo', 'chup ho jao',
  'बंद करो', 'बंद कर', 'बंद कर दो', 'बंद', 'अलार्म बंद करो', 'अलार्म बंद कर दो', 'अलार्म बंद', 'रुको', 'रुक जाओ', 'रुक', 'बस', 'बस करो', 'बस कर', 'चुप', 'चुप करो', 'चुप हो जाओ',
  // pa
  'ਬੰਦ ਕਰੋ', 'ਬੰਦ ਕਰ', 'ਬੰਦ ਕਰ ਦਿਓ', 'ਬੰਦ', 'ਅਲਾਰਮ ਬੰਦ ਕਰੋ', 'ਰੁਕੋ', 'ਰੁਕ ਜਾਓ', 'ਬੱਸ', 'ਬੱਸ ਕਰੋ', 'ਚੁੱਪ', 'ਚੁੱਪ ਕਰੋ', 'band karo ji',
  // ta
  'நிறுத்து', 'நிறுத்துங்க', 'நிறுத்துங்கள்', 'அலாரம் நிறுத்து', 'அலாரம் நிறுத்துங்க', 'போதும்', 'ஆஃப் பண்ணு', 'ஆஃப் பண்ணுங்க', 'off pannu', 'niruthu', 'nirutthu', 'niruthunga', 'podhum', 'pothum',
  // kn
  'ಸಾಕು', 'ಸಾಕು ಸಾಕು', 'ಸಾಕು ನಿಲ್ಲಿಸಿ', 'ನಿಲ್ಲಿಸಿ', 'ನಿಲ್ಸಿ', 'ನಿಲ್ಲಿಸು', 'ನಿಲ್ಸು', 'ಅಲಾರಾಂ ನಿಲ್ಲಿಸಿ', 'ಅಲಾರ್ಮ್ ನಿಲ್ಲಿಸಿ', 'ಆಫ್ ಮಾಡಿ', 'ಆಫ್ ಮಾಡು', 'ಬಂದ್ ಮಾಡಿ', 'ಬಂದ್ ಮಾಡು', 'ಸುಮ್ನಿರು', 'ಸುಮ್ನೆ ಇರು', 'ಸ್ಟಾಪ್', 'ಸ್ಟಾಪ್ ಮಾಡಿ', 'ಕ್ಯಾನ್ಸಲ್',
  'saaku', 'saku', 'saaku saaku', 'nillisi', 'nilsi', 'nillisu', 'alarm nillisi', 'off maadi', 'off madi', 'band maadi', 'band madi', 'summniru', 'sumne iru', 'stop maadi',
  'ಅಲಾರಾಂ ನಿಲ್ಸು', 'ನಿಲ್ಸಮ್ಮ', 'ಸ್ಟಾಪ್ ಮಾಡು', 'ಸೌಂಡ್ ಕಡಿಮೆ ಮಾಡು', 'alarm nilsu', 'nilsamma', 'stop maadu', 'off maadu', 'band maadu', 'sumniru',
].map(tokens).sort((a, b) => b.length - a.length);
const HEAR_PHRASES = ['i can hear you', 'i can hear', 'can hear you', 'i hear you', 'yes i hear you', 'loud and clear', 'i got you', 'i am listening to you',
  'sunai de raha', 'sunai de raha hai', 'awaaz aa rahi hai', 'सुनाई दे रहा', 'सुनाई दे रहा है', 'आवाज़ आ रही है', 'ਸੁਣਾਈ ਦੇ ਰਿਹਾ', 'ਸੁਣ ਰਿਹਾ ਹਾਂ', 'கேக்குது', 'கேட்குது', 'நல்லா கேக்குது',
  'ಕೇಳಿಸ್ತಿದೆ', 'ಕೇಳಿಸ್ತಾ ಇದೆ', 'ಕೇಳಿಸುತ್ತಿದೆ', 'ಚೆನ್ನಾಗಿ ಕೇಳಿಸ್ತಿದೆ', 'ಕೇಳಿಸ್ತು', 'kelistide', 'kelisthide', 'kelistaide', 'chennagi kelistide'].map(tokens).sort((a, b) => b.length - a.length);
const STOP_FILLER = new Set(['please', 'plz', 'pls', 'the', 'it', 'this', 'that', 'alarm', 'अलार्म', 'ਅਲਾਰਮ', 'அலாரம்', 'now', 'do', 'दो', 'yaar', 'यार', 'bhai', 'भाई', 'ji', 'जी', 'ਜੀ', 'ਵੀਰੇ', 'அண்ணா', 'sound', 'beep', 'beeping', 'noise', 'ಅಲಾರಾಂ', 'ಅಲಾರ್ಮ್', 'ಅಣ್ಣ', 'ಪ್ಲೀಸ್', 'ಈಗ', 'ಸೌಂಡ್', 'ಇದು', 'ಇದನ್ನ', 'ಆ'].map(normalize));
// drop every run of a phrase (longest first); returns [rest, removedAny]
function dropRuns(tt, phrases) {
  let out = [...tt], hit = false;
  for (const p of phrases) {
    for (let i = 0; i + p.length <= out.length; i++) {
      if (p.every((w, k) => out[i + k] === w || (w.length > 3 && similarity(out[i + k], w) >= 0.85))) { out.splice(i, p.length); i--; hit = true; }
    }
  }
  return [out, hit];
}
// rest of a reply after the stop/hear phrases: nothing but filler, or a state phrase ("I am awake")
const restIsAwake = (rest) => rest.every((t) => STOP_FILLER.has(t) || CANCEL_FILLER.has(t)) || wholeReplyIsState(rest.filter((t) => !STOP_FILLER.has(t)));
export function isAlarmStop(transcript) {
  const tt = Array.isArray(transcript) ? transcript : tokens(stripReassurance(transcript));
  if (!tt.length || tt.length > 10 || tt.some((t) => NEGATION.has(t)) || isThirdPerson(tt)) return false;
  const [a, stopHit] = dropRuns(tt, STOP_PHRASES);
  const [rest, hearHit] = dropRuns(a, HEAR_PHRASES);
  return (stopHit || hearHit) && restIsAwake(rest);
}
// "I am awake what happened", "I'm fine, why are you beeping": a state phrase first, then at most 4 words,
// all from a small "what is going on" set. Tags and questions to him ("theek hai na?", "sun raha hai na tu"),
// songs ("awake my soul") and plans ("main aata hoon") never pass.
const TAIL_OK = new Set(['what', 'happened', 'happen', 'why', 'are', 'you', 'is', 'it', 'this', 'beeping', 'ringing', 'shouting', 'going', 'on', 'the', 'alarm',
  'kya', 'hua', 'huaa', 'kyun', 'kyon', 'baj', 'bajj', 'raha', 'bajaa', 'chilla', 'क्या', 'हुआ', 'क्यों', 'बज', 'रहा', 'चिल्ला', 'अलार्म',
  'ਕੀ', 'ਹੋਇਆ', 'ਕਿਉਂ', 'என்ன', 'ஆச்சு', 'ஏன்', 'ಏನಾಯ್ತು', 'enaytu', 'enaaytu', 'ಯಾಕೆ', 'yaake', 'yake', 'ಏನು', 'ಹೊಡ್ಕೊಳ್ತಿದೆ', 'ಅಲಾರಾಂ'].map(normalize));
const ENDS_QUESTION = new Set(['kya', 'क्या', 'ਕੀ', 'என்ன', 'na', 'ना', 'ಅಲ್ವಾ', 'alva', 'ತಾನೇ', 'ಏನು'].map(normalize)); // "sun raha hai kya?" asks him
function stateThenTail(tt) {
  if (ENDS_QUESTION.has(tt[tt.length - 1])) return false;
  for (let k = 1; k <= 4 && k < tt.length; k++) {
    const head = tt.slice(0, tt.length - k), tail = tt.slice(tt.length - k);
    if (!tail.every((t) => TAIL_OK.has(t))) break; // the tail only grows: once a word is outside the set, stop
    if (head.every((t) => CANCEL_FILLER.has(t))) continue; // "ok" + other words never cancels
    if (wholeReplyIsState(head)) return true;
  }
  return false;
}

// Help during the alarm: only a short, explicit request, the whole reply ("help me", "madad karo",
// "मदद चाहिए", "உதவி வேணும்", "call ambulance", "nahi, madad karo"). A negation after the help words,
// third-person or news talk ("help is on the way", "sarkar ne madad ki") never counts. Doing nothing
// is the safe default: the 46 s ladder still sends the SMS.
const ALARM_HELP_EXTRA = ['ambulance', 'call ambulance', 'call an ambulance', 'ambulance bulao', 'एम्बुलेंस', 'एम्बुलेंस बुलाओ', 'ਐਂਬੂਲੈਂਸ', 'ஆம்புலன்ஸ்',
  'call police', 'police bulao', 'पुलिस बुलाओ', 'पुलिस को बुलाओ', 'ਪੁਲਿਸ ਬੁਲਾਓ', 'போலீஸ் கூப்பிடுங்க', 'ஆம்புலன்ஸ் கூப்பிடுங்க', 'ஆம்புலன்ஸ் கூப்பிடு', 'ambulance koopidunga',
  'accident ஆயிடுச்சு', 'accident aayiduchu', 'accident ayiduchu', 'accident ho gaya', 'accident ho gya', 'accident hogaya', 'accident ho gaya ji', 'accident ho gia',
  'heart attack', 'हार्ट अटैक', 'ਹਾਰਟ ਅਟੈਕ', 'ஹார்ட் அட்டாக்', 'gaadi palat gayi', 'गाड़ी पलट गई', 'गाडी पलट गई', 'truck palat gaya', 'ट्रक पलट गया', 'call my wife', 'call wife', 'call home', 'call my family', 'call my brother', 'call my son',
  'biwi ko phone karo', 'ghar phone karo', 'ghar pe phone karo', 'बीवी को फोन करो', 'घर फोन करो', 'ਘਰ ਫ਼ੋਨ ਕਰੋ', 'வீட்டுக்கு போன் பண்ணு',
  'ಆಂಬುಲೆನ್ಸ್', 'ಆಂಬುಲೆನ್ಸ್ ಕರೀರಿ', 'ಆಂಬುಲೆನ್ಸ್ ಕರೆಯಿರಿ', 'ambulance kareeri', 'ಪೊಲೀಸ್ ಕರೀರಿ', 'police kareeri', 'ಆಕ್ಸಿಡೆಂಟ್ ಆಯ್ತು', 'ಆಕ್ಸಿಡೆಂಟ್ ಆಗಿದೆ', 'accident aaytu', 'accident aaithu', 'accident aagide',
  'ಹಾರ್ಟ್ ಅಟ್ಯಾಕ್', 'ಗಾಡಿ ಪಲ್ಟಿ ಆಯ್ತು', 'ಲಾರಿ ಪಲ್ಟಿ ಆಯ್ತು', 'lorry palti aaytu', 'gaadi palti aaytu', 'ಮನೆಗೆ ಫೋನ್ ಮಾಡಿ', 'manege phone maadi', 'ಹೆಂಡ್ತಿಗೆ ಫೋನ್ ಮಾಡಿ', 'hendtige phone maadi',
  'ಅಂಬುಲೆನ್ಸ್ ಕರಿ', 'ಆಂಬುಲೆನ್ಸ್ ಕರಿ', 'ambulance kari', 'ಪೊಲೀಸ್ ಕರಿ', 'police kari', 'ಮನೆಗೆ ಫೋನ್ ಮಾಡು', 'manege phone maadu'];
// "call my wife": a request verb makes a family member the one to call, not the one talked about
const CALL_VERB = new Set(['call', 'phone', 'फोन', 'bulao', 'बुलाओ', 'ਫ਼ੋਨ', 'ਫੋਨ', 'போன்', 'ಫೋನ್', 'ಕರೀರಿ', 'kareeri'].map(normalize));
function explicitHelp(tt, commands, { tail = false } = {}) {
  if (helpWhole(tt, commands)) return true;
  // "गाड़ी पलट गई मदद करो", "I think it's a heart attack": an explicit help phrase that ENDS a longer reply
  // no negation anywhere ("I don't need help", "koi madad nahi karta"), no past/news marker, not about someone else
  if (!tail || tt.length > 12 || tt.some((t) => NOT_NOW.has(t) || NEGATION.has(t)) || isThirdPerson(tt)) return false;
  for (let i = 1; i < tt.length; i++) {
    const end = tt.slice(i);
    if (end.length <= 4 && !end.some((t) => NEGATION.has(t)) && helpWhole(end, commands, { strictStart: true })) return true;
  }
  return false;
}
function helpWhole(tt, commands, { strictStart = false } = {}) {
  let rest = tt;
  if (rest.length && NEGATION.has(rest[0])) {
    rest = rest.slice(1); // "nahi, madad karo"
    while (rest.length && NEGATION.has(rest[0])) rest = rest.slice(1);
    if (rest.length < 2) return false; // "no emergency", "no help": a negated noun, not a request
  }
  if (!rest.length || rest.length > 5 || rest.some((t) => NEGATION.has(t)) || (isThirdPerson(rest) && !rest.some((t) => CALL_VERB.has(t)))) return false;
  for (const ph of [...(commands.help || []), ...ALARM_HELP_EXTRA]) {
    const p = tokens(ph);
    if (strictStart && !(rest[0] === p[0] || (p[0].length > 3 && similarity(rest[0], p[0]) >= 0.85))) continue;
    let i = 0, ok = true;
    for (const t of rest) {
      if (i < p.length && (t === p[i] || (p[i].length > 3 && similarity(t, p[i]) >= 0.85))) { i++; continue; }
      if (HELP_FILLER.has(t) || CANCEL_FILLER.has(t)) continue;
      ok = false; break;
    }
    if (ok && i === p.length) return true;
  }
  return false;
}

/**
 * What a reply during the alarm means: 'cancel' | 'help' | 'not-ok' | null (keep the alarm).
 */
export function alarmDecision(transcript, commands) {
  const tt = stripLaughter(tokens(stripReassurance(transcript))); // "ha ha ha" alone keeps the alarm
  if (!tt.length) return null;
  if (wholeReplyIsState(tt)) return 'cancel';
  if (isMedical(tt) || saysSelfHarm(tt) || saysInjury(tt)) return 'help'; // chest pain, cannot breathe, "I want to die"
  if (isNotOk(tt)) return 'not-ok';           // sleepy, dozing, tired, unwell, other aches
  if (explicitHelp(tt, commands, { tail: true })) return 'help';
  if (isAlarmStop(tt) || stateThenTail(tt)) return 'cancel'; // "stop", "band karo", "I am awake stop"
  return null;
}

// Action confirms ("should I message your contact?", "take a 20-minute break?"):
// yes only for an explicit affirmative or "send"; any negation anywhere is a no ("nahi nahi theek hai",
// "koi baat nahi", "rehne do"); anything else is unsure (the app re-asks once, then treats it as no).
const CONFIRM_YES = ['haan', 'han', 'haa', 'haanji', 'hanji', 'हाँ', 'हां', 'हाँजी', 'yes', 'yeah', 'yep', 'ok', 'okay', 'ओके', 'sure', 'bhejo', 'bhej', 'भेजो', 'भेज',
  'send', 'ਹਾਂ', 'ਹਾਂਜੀ', 'ਭੇਜੋ', 'ਭੇਜ', 'சரி', 'ஆமா', 'ஆமாங்க', 'அனுப்பு', 'அனுப்புங்க', 'chalega', 'चलेगा', 'theek', 'ठीक', 'ਠੀਕ', 'correct', 'sahi', 'सही', 'aaho', 'ਆਹੋ', 'bilkul', 'बिल्कुल', 'zaroor', 'jaroor', 'ज़रूर', 'जरूर', 'ਜ਼ਰੂਰ', 'ਜਰੂਰ', 'course', 'ahead', 'ಹೌದು', 'houdu', 'haudu', 'ಓಕೆ', 'ಸರಿ', 'ಕಳಿಸಿ', 'kalisi', 'ಕಳ್ಸಿ', 'kalsi', 'ಹೂಂ', 'ಆಯ್ತು', 'aaytu', 'ಖಂಡಿತ', 'khanditha'].map(normalize);
const CONFIRM_NO = ['anuppaadha', 'anuppaadhe', 'anupaadha', 'anuppadha', 'அனுப்பாதே', 'அனுப்பாத', 'அனுப்பாதீங்க', 'ಕಳಿಸಬೇಡ', 'ಕಳಿಸಬೇಡಿ', 'ಕಳಸಬ್ಯಾಡ್ರಿ', 'kalsbeda', 'kalisabeda', 'rehne', 'रहने', 'chhodo', 'छोड़ो', 'छोडो', 'ਰਹਿਣ', 'ਛੱਡੋ', 'வேண்டாம்', 'வேணாம்', 'zaroorat', 'ज़रूरत', 'जरूरत', 'wait', 'ruko', 'रुको', 'galat', 'गलत', 'wrong', 'ना', 'na', 'ಬಿಡಿ', 'bidi', 'ಬಿಟ್ಟುಬಿಡಿ', 'ತಾಳಿ', 'taali', 'ತಪ್ಪು', 'ಬೇಡ', 'beda'].map(normalize);
// mode 'break': at the break confirm, "haan ruko" / "ruk jao" / "stop" mean yes (he wants to stop)
const BREAK_YES = ['ruko', 'ruk', 'रुको', 'रुक', 'ਰੁਕੋ', 'ਰੁਕ', 'நிறுத்து', 'நிறுத்துங்க', 'stop', 'ನಿಲ್ಲಿಸಿ', 'ನಿಲ್ಸಿ', 'nillisi', 'nilsi', 'ನಿಲ್ಲಿಸೋಣ', 'nillisona'].map(normalize);
const NEG_BUT_YES = ['der mat karo', 'der mat kar', 'der na karo', 'der na kar', 'der mat', 'देर मत करो', 'देर मत कर', 'देर ना करो', 'ਦੇਰ ਨਾ ਕਰੋ', 'ਦੇਰ ਨਾ ਕਰ',
  "don't wait", 'do not wait', 'dont wait', 'wait mat karo', 'late mat karo', "don't delay", 'do not delay',
  'no problem', 'koi baat nahi', 'कोई बात नहीं', 'ਕੋਈ ਗੱਲ ਨਹੀਂ', 'koi dikkat nahi', 'कोई दिक्कत नहीं',
  'i never said do not send', 'never said do not send', 'did not say do not send', 'cannot you see', 'venaam nu sollala', 'vendaam nu sollala', 'venam nu sollala', 'mana nahi kiya', 'मना नहीं किया',
  'ತಡ ಮಾಡಬೇಡಿ', 'ತಡ ಮಾಡ್ಬೇಡಿ', 'tada madbedi', 'tada maadbedi', 'ತೊಂದರೆ ಇಲ್ಲ', 'ಪ್ರಾಬ್ಲಮ್ ಇಲ್ಲ', 'problem illa', 'tondare illa'].map(tokens);
// only a send / yes word can carry it: "koi baat nahi" alone stays a no
const SEND_YES = ['haan', 'han', 'हाँ', 'हां', 'yes', 'yeah', 'ok', 'okay', 'bhejo', 'bhej', 'भेजो', 'भेज', 'send', 'ਭੇਜੋ', 'ਭੇਜ', 'ਹਾਂ', 'சரி', 'ஆமா', 'அனுப்பு', 'अनुप्प', 'ಹೌದು', 'houdu', 'ಕಳಿಸಿ', 'kalisi', 'ಕಳ್ಸಿ', 'kalsi', 'ಓಕೆ'].map(normalize);
function dropPhrases(tt, phrases) {
  let out = [...tt];
  for (const p of phrases) {
    for (let i = 0; i + p.length <= out.length; i++) {
      if (p.every((w, k) => out[i + k] === w)) { out.splice(i, p.length); i--; }
    }
  }
  return out;
}
// SMS confirm: YES needs an explicit affirmative / send word AND no "no need" or reassurance marker.
// "मैं ठीक हूँ", "सब ठीक है", "ok leave it", "ok cancel", "சரி பரவாயில்ல" are all NO. Anything else: unsure.
const SMS_YES = ['haan', 'han', 'haa', 'haanji', 'hanji', 'हाँ', 'हां', 'हाँजी', 'हांजी', 'yes', 'yeah', 'yep', 'ok', 'okay', 'ओके', 'sure', 'bhejo', 'bhej', 'भेजो', 'भेज',
  'send', 'ਹਾਂ', 'ਹਾਂਜੀ', 'ਭੇਜੋ', 'ਭੇਜ', 'சரி', 'ஆமா', 'ஆமாங்க', 'அனுப்பு', 'அனுப்புங்க', 'chalega', 'चलेगा', 'aaho', 'ਆਹੋ', 'bilkul', 'बिल्कुल',
  'zaroor', 'jaroor', 'ज़रूर', 'जरूर', 'ਜ਼ਰੂਰ', 'ਜਰੂਰ', 'ಹೌದು', 'houdu', 'haudu', 'ಓಕೆ', 'ಸರಿ', 'ಕಳಿಸಿ', 'kalisi', 'ಕಳ್ಸಿ', 'kalsi', 'ಹೂಂ', 'ಆಯ್ತು', 'aaytu', 'ಖಂಡಿತ', 'khanditha'].map(normalize);
const SMS_NO_NEED_WORDS = new Set(['fine', 'leave', 'chhod', 'chhodo', 'छोड़ो', 'छोड़', 'छोडो', 'छोड', 'ਛੱਡੋ', 'ਛੱਡ', 'rehne', 'रहने', 'ਰਹਿਣ', 'cancel', 'कैंसल', 'mat', 'मत',
  'பரவாயில்ல', 'பரவாயில்லை', 'வேண்டாம்', 'வேணாம்', 'nevermind', 'zaroorat', 'ज़रूरत', 'जरूरत', 'alright',
  'ಬಿಡಿ', 'bidi', 'ಬಿಟ್ಟುಬಿಡಿ', 'ಬೇಡ', 'beda', 'ಪರವಾಗಿಲ್ಲ', 'paravagilla', 'paravaagilla', 'ಕ್ಯಾನ್ಸಲ್', 'ಬೇಕಿಲ್ಲ', 'bekilla'].map(normalize));
const SMS_NO_NEED_PHRASES = ['no need', 'never mind', 'jaane do', 'जाने दो', 'theek hoon', 'thik hoon', 'theek hun', 'theek hu', 'thik hu', 'ठीक हूं', 'ठीक हू', 'ਠੀਕ ਹਾਂ',
  'main theek', 'main thik', 'मैं ठीक', 'ਮੈਂ ਠੀਕ', 'sab theek', 'sab thik', 'सब ठीक', 'ਸਭ ਠੀਕ', 'i am fine', 'i am okay', 'i am ok', 'i am good', 'i am alright',
  'சரியா இருக்கேன்', 'நல்லா இருக்கேன்', 'நான் நல்லா', 'theek ho gaya', 'ठीक हो गया',
  'ಚೆನ್ನಾಗಿದ್ದೀನಿ', 'ಆರಾಮಾಗಿದ್ದೀನಿ', 'ಆರಾಮ್ ಇದ್ದೀನಿ', 'ಸರಿ ಇದ್ದೀನಿ', 'ಎಲ್ಲಾ ಸರಿ', 'ಎಲ್ಲಾ ಸರಿ ಇದೆ', 'ಎಚ್ಚರ ಇದ್ದೀನಿ', 'chennagiddini', 'aramagiddini', 'aaram iddini', 'ella sari'].map(tokens);
const hasRun = (tt, p) => tt.some((_, i) => p.every((w, k) => tt[i + k] === w));
const BREAK_NO = ['later', 'baad', 'बाद', 'ਬਾਅਦ', 'chalte', 'चलते', 'ਚੱਲਦੇ', 'அப்புறம்', 'keep', 'ಆಮೇಲೆ', 'amele', 'aamele', 'ಹೋಗ್ತಾ', 'hogta'].map(normalize);
// Consent: "fine", "it's fine", "alright", "no problem", "koi baat nahi" are a yes; only an explicit refusal is a no.
// Unsure never ends setup (the app asks again).
const CONSENT_YES_PHRASES = ['no problem', 'no issue', 'koi baat nahi', 'कोई बात नहीं', 'koi dikkat nahi', 'कोई दिक्कत नहीं', 'ਕੋਈ ਗੱਲ ਨਹੀਂ', 'பரவாயில்ல', 'பரவாயில்லை',
  'ಪರವಾಗಿಲ್ಲ', 'paravagilla', 'paravaagilla', 'ತೊಂದರೆ ಇಲ್ಲ', 'tondare illa', 'ಪ್ರಾಬ್ಲಮ್ ಇಲ್ಲ', 'problem illa',
  'its fine', 'it is fine', 'that is fine', 'all right'].map(tokens);
let CONSENT_YES_SET = null;
const consentYes = () => (CONSENT_YES_SET ||= new Set([...SMS_YES, ...['fine', 'alright', 'theek', 'thik', 'ठीक', 'ਠੀਕ', 'chalega', 'चलेगा', 'agree', 'okay', 'sahi', 'सही', 'ಒಪ್ಪಿಗೆ', 'oppige'].map(normalize)]));
function parseConsent(tt) {
  if (UNSURE.some((p) => phraseScore(tt, p) >= 0.9)) return null;
  const kept = dropPhrases(tt, CONSENT_YES_PHRASES);
  const said = kept.length < tt.length;
  if (kept.some((t) => NEGATION.has(t) || CONFIRM_NO.includes(t) || ['वेण्डाम', 'வேண்டாம்', 'வேணாம்', 'mat', 'मत'].includes(t))) return 'no';
  if (said || kept.some((t) => consentYes().has(t) || t.startsWith(normalize('அனுப்ப')))) return 'yes';
  return null;
}
export const smsNoNeed = (tt) => tt.some((t) => SMS_NO_NEED_WORDS.has(t)) || SMS_NO_NEED_PHRASES.some((p) => hasRun(tt, p));
// "message your contact?" (finale red-team): yes only for
//  - an emergency said right here (injury, chest / breathing, self-harm, a help cry): that is the help path, never blocked;
//  - an explicit send phrase ("bhej do", "send it", "ಕಳಿಸು", "anuppu da") with at most 3 other words;
//  - a short affirmative: at most 4 words, all yes or filler ("haan bhai", "ಹೌದು ಹೌದು").
// A long line that merely contains "haan" / "ಹೌದು" (a phone call, a song, a bystander) is unclear: asked again, then no.
// A correction inside one reply counts from the last marker: "mat bhejo... matlab haan bhejo" is yes.
const SEND_WORDS = new Set(['bhejo', 'bhej', 'भेजो', 'भेज', 'send', 'ਭੇਜੋ', 'ਭੇਜ', 'அனுப்பு', 'அனுப்புங்க', 'anuppu', 'anuppunga', 'anupunga', 'anuppungo', 'anupu',
  'ಕಳಿಸಿ', 'ಕಳಿಸು', 'ಕಳ್ಸಿ', 'ಕಳ್ಸು', 'ಕಳಸು', 'ಕಳಸ್ರಿ', 'ಕಳಿಸ್ರಿ', 'ಕಳ್ಸ್ರಿ', 'kalisi', 'kalisu', 'kalsi', 'kalsu', 'kalsri', 'kalisri', 'bhejdo', 'ਭੇਜਦੋ'].map(normalize));
const FAMILY = new Set(['amma', 'ಅಮ್ಮ', 'ಅಮ್ಮಂಗೆ', 'appa', 'ಅಪ್ಪ', 'maa', 'mummy', 'papa', 'माँ', 'मां', 'पापा', 'அம்மா', 'அப்பா', 'ਮਾਂ', 'ਬੇਬੇ'].map(normalize)); // "kalsu, amma ge heart attack barli" is sarcasm about her
const SEND_PHRASES = ['bhej do', 'bhej de', 'send it', 'send the message', 'send message', 'please send', 'go ahead', 'do it', 'tell her', 'tell him', 'tell them', 'bata do', 'bol do', 'बता दो'].map(tokens);
const SHORT_FILLER = new Set(['bhai', 'भाई', 'ji', 'जी', 'jee', 'please', 'pls', 'plz', 'yaar', 'यार', 'da', 'ma', 'anna', 'ಅಣ್ಣ', 'அண்ணா', 'veere', 'ਵੀਰੇ', 'ਜੀ', 'sir', 'abhi', 'अभी', 'jaldi', 'जल्दी',
  'now', 'quick', 'quickly', 'karo', 'करो', 'kar', 'do', 'दो', 'de', 'it', 'the', 'message', 'sms', 'मैसेज', 'bega', 'ಬೇಗ', 'seekiram', 'சீக்கிரம்', 'ippave', 'ippo', 'hmm', 'arre', 'अरे', 'go', 'ahead', 'right', 'away'].map(normalize));
const CORRECTION = ['matlab', 'मतलब', 'ਮਤਲਬ', 'i mean', 'wait wait', 'no wait', 'actually', 'illa illa', 'இல்ல இல்ல', 'ಆದ್ರೆ', 'aadre', 'aadra', 'aana', 'ஆனா', 'lekin', 'लेकिन', 'but', 'par haan', 'nahi nahi bhejo'].map(tokens);
const sendWord = (t) => SEND_WORDS.has(t) || ['அனுப்புங்கள்', 'அனுப்புடா', 'anuppuda', 'anuppunga', 'anupungo'].map(normalize).includes(t); // imperatives only: "anuppaadha" (don't), "anuppanum?" (why send?) are not
const SMS_EMERGENCY_HELP = /^(help|madad|मदद|ਮਦਦ|உதவி|ஹெல்ப்|हेल्प|ਹੈਲਪ|bachao|बचाओ|ਬਚਾਓ|ಸಹಾಯ)$/;
// An explicit don't-send anywhere is a NO, unless a LATER correction asks to send ("mat bhejo... matlab haan bhejo").
// ("ಹೇಳು" is not a send word: it means "tell me / speak", as in a phone call.)
const DONT_SEND = ['mat bhejo', 'mat bhej', 'mat bhejna', 'bhejo mat', 'bhej mat', 'na bhejo', 'na bhej', 'bhejo na', 'mat karo message', 'message mat karo', 'sms mat karo', 'send mat karo',
  'मत भेजो', 'मत भेज', 'मत भेजना', 'भेजो मत', 'भेज मत', 'ना भेजो', 'न भेजो', 'मैसेज मत करो', 'do not send', 'dont send', 'no need to send', 'please do not send', 'never send',
  'ਨਾ ਭੇਜੋ', 'ਨਾ ਭੇਜ', 'ਭੇਜੋ ਨਾ', 'ਮਤ ਭੇਜੋ', 'anuppaadha', 'anuppaadhe', 'anupaadha', 'anuppadha', 'anuppaadheenga', 'அனுப்பாதே', 'அனுப்பாத', 'அனுப்பாதீங்க', 'venaam', 'vendaam', 'வேண்டாம்', 'வேணாம்',
  'ಕಳಿಸಬೇಡ', 'ಕಳಿಸಬೇಡಿ', 'ಕಳಸಬೇಡ', 'ಕಳಸಬ್ಯಾಡ್ರಿ', 'ಕಳ್ಸಬೇಡ', 'kalsbeda', 'kalisabeda', 'kalsabeda', 'beda', 'ಬೇಡ', 'ಬೇಡಿ', 'ಬ್ಯಾಡ'].map(tokens);
function dontSendGate(tt) {
  const kept = dropPhrases(tt, NEG_BUT_YES); // "I never said don't send" is not a don't-send
  let end = -1;
  for (const p of DONT_SEND) for (let i = 0; i + p.length <= kept.length; i++) if (p.every((w, k) => kept[i + k] === w)) end = Math.max(end, i + p.length);
  if (end < 0) return null; // no don't-send: the usual rules
  const rest = kept.slice(end);
  let cut = -1;
  for (const p of CORRECTION) for (let i = 0; i + p.length <= rest.length; i++) if (p.every((w, k) => rest[i + k] === w)) cut = Math.max(cut, i + p.length);
  if (cut > 0 && cut < rest.length) {
    const after = rest.slice(cut);
    if (after.some(sendWord) || SEND_PHRASES.some((p) => hasRun(after, p))) return parseSmsConfirm(after, true) || 'no'; // a later "matlab haan bhejo" (a send word, not just "okay")
  }
  return 'no';
}
function parseSmsConfirm(tt, nested = false) {
  if (!nested) { const g = dontSendGate(tt); if (g) return g; }
  if (!nested) { // the last correction marker wins ("mat bhejo... matlab haan bhejo", "anuppaadha... illa illa anuppu")
    let cut = -1;
    for (const p of CORRECTION) for (let i = 0; i + p.length <= tt.length; i++) if (p.every((w, k) => tt[i + k] === w)) cut = Math.max(cut, i + p.length);
    if (cut > 0 && cut < tt.length) { const r = parseSmsConfirm(tt.slice(cut), true); if (r) return r; }
  }
  if (UNSURE.some((p) => phraseScore(tt, p) >= 0.9)) return null;
  const kept = dropPhrases(tt, NEG_BUT_YES); // "der mat kar", "koi baat nahi, bhej do", "don't wait", "I never said don't send"
  if (!kept.length) return tt.some((t) => NEGATION.has(t)) ? 'no' : null;
  const neg = kept.some((t) => NEGATION.has(t));
  // an emergency said at the confirm is the help path: never blocked by the rules below
  if (saysInjury(kept) || isMedical(kept) || saysSelfHarm(kept) || (!neg && kept.some((t) => SMS_EMERGENCY_HELP.test(t)))) return 'yes';
  const sendSaid = kept.some(sendWord) || SEND_PHRASES.some((p) => hasRun(kept, p));
  if (sendSaid && !kept.some((t) => FAMILY.has(t)) && (plainNotOk(kept) || isNotOk(kept))) return 'yes'; // "bhej do, tabiyat kharab hai", "ಕಳಿಸು, ಹುಷಾರಿಲ್ಲ"
  if (smsNoNeed(kept)) return 'no';
  if (neg || kept.some((t) => CONFIRM_NO.includes(t))) return 'no';
  const other = kept.filter((t) => !SMS_YES.includes(t) && !sendWord(t) && !SHORT_FILLER.has(t));
  const send = kept.some(sendWord) || SEND_PHRASES.some((p) => hasRun(kept, p)) || ['of course', 'go ahead', 'please send', 'do it'].some((p) => hasRun(kept, tokens(p)));
  if (send && (other.length <= 3 || (other.length <= 8 && !other.some((t) => FAMILY.has(t))))) return 'yes'; // the send phrase is the instruction; long lines with no send word stay unclear
  if (kept.length <= 4 && !other.length && kept.some((t) => SMS_YES.includes(t))) return 'yes';
  // "theek hai" / "ਠੀਕ ਆ" on its own is "okay"
  if (kept.length <= 3 && ['theek hai', 'thik hai', 'ठीक है', 'ਠੀਕ ਆ', 'ਠੀਕ ਹੈ', 'theek', 'ठीक'].some((p) => hasRun(kept, tokens(p))) && kept.every((t) => ['theek', 'thik', 'ठीक', 'ਠੀਕ', 'hai', 'है', 'ਆ', 'ਹੈ', 'ji', 'जी', 'ਜੀ', 'bhai', 'भाई', 'ਵੀਰੇ'].includes(t))) return 'yes';
  if (kept.length <= 3 && !kept.some((t) => ['baad', 'बाद', 'kal', 'कल', 'der', 'देर', 'later'].includes(t)) && ['kar do', 'jaldi karo', 'कर दो', 'जल्दी करो', 'jaldi'].some((p) => phraseScore(kept, p) >= 0.9)) return 'yes';
  return null;
}
export function parseConfirm(transcript, { mode = 'sms' } = {}) {
  const tt = stripWake(stripLaughter(tokens(transcript))); // a laugh or "okay google" is never a yes
  if (!tt.length) return null;
  if (mode === 'sms') return parseSmsConfirm(tt);
  if (mode === 'consent') return parseConsent(tt);
  // break: "main theek hoon" / "I'm good" / "leave it" / "later" is a NO, checked before any yes word
  // (a yes here pauses check-ins for 20 minutes while he keeps driving)
  if (mode === 'break' && (smsNoNeed(tt) || tt.some((t) => BREAK_NO.includes(t)))) return 'no';
  if (mode === 'break' && tt.some((t) => BREAK_YES.includes(t)) && !tt.some((t) => NEGATION.has(t))) return 'yes';
  if (UNSURE.some((p) => phraseScore(tt, p) >= 0.9)) return null;
  if (['why not', 'of course', 'no doubt'].some((p) => phraseScore(tt, p) >= 0.9) && tt.length <= 3) return 'yes';
  // "no problem, bhej do", "haan bhej, der mat kar", "send it, don't wait": drop the negation that only
  // covers the delay or the "no problem"; what is left must be a plain yes with no negation at all
  const kept = mode === 'sms' ? dropPhrases(tt, NEG_BUT_YES) : tt; // at the break confirm "ruko mat" means don't stop
  if (kept.length < tt.length && kept.length && !kept.some((t) => NEGATION.has(t) || CONFIRM_NO.includes(t)) && kept.some((t) => SEND_YES.includes(t) || t.startsWith(normalize('அனுப்ப')))) return 'yes';
  if (tt.some((t) => NEGATION.has(t) || CONFIRM_NO.includes(t))) return 'no';
  if (tt.some((t) => CONFIRM_YES.includes(t) || t.startsWith(normalize('அனுப்ப')))) return 'yes';
  // short imperative yes: "kar do", "jaldi karo", "कर दो" (but not "baad mein karo" / "kal karo")
  if (tt.length <= 3 && !tt.some((t) => ['baad','बाद','kal','कल','der','देर','later'].includes(t)) && ['kar do','jaldi karo','कर दो','जल्दी करो','jaldi'].some((p) => phraseScore(tt, p) >= 0.9)) return 'yes';
  return null;
}

// Phrases that contain a "no" word but mean yes.
const YES_PHRASES = ['नहीं नहीं ठीक है', 'कोई बात नहीं', 'कोई दिक्कत नहीं', 'no problem', 'koi baat nahi', 'koi dikkat nahi', 'हाँ ना', 'ठीक है ना', 'haan na', 'ਕੋਈ ਗੱਲ ਨਹੀਂ', 'why not', 'no doubt', 'of course', 'definitely',
  'ತೊಂದರೆ ಇಲ್ಲ', 'ಪ್ರಾಬ್ಲಮ್ ಇಲ್ಲ', 'problem illa', 'tondare illa', 'ಇಲ್ಲ ಇಲ್ಲ ಸರಿ'];
const TAG_PARTICLES = new Set(['ना', 'na', 'न'].map(normalize));
const UNSURE = ['maybe', 'shayad', 'शायद', "i don't know", 'i dont know', 'pata nahi', 'पता नहीं', 'ਪਤਾ ਨਹੀਂ', 'தெரியல', 'not sure', 'one minute', 'ek minute', 'nahi pata', 'नहीं पता', 'maloom nahi', 'मालूम नहीं',
  'samajh nahi aaya', 'समझ नहीं आया', 'सुनाई नहीं दिया', 'sunai nahi diya', 'ਸਮਝ ਨਹੀਂ ਆਈ', 'ਸੁਣਿਆ ਨਹੀਂ', 'புரியல', 'கேக்கல', "didn't hear", 'didnt hear', "didn't understand", 'didnt understand', 'phir se bolo', 'kya matlab', 'shayad',
  'ಗೊತ್ತಿಲ್ಲ', 'gottilla', 'gotilla', 'ಕೇಳಿಸ್ಲಿಲ್ಲ', 'kelislilla', 'ಅರ್ಥ ಆಗ್ಲಿಲ್ಲ', 'artha aaglilla', 'ಇರಬಹುದು', 'irabahudu', 'ಒಂದ್ ನಿಮಿಷ', 'ond nimisha', 'ಮತ್ತೆ ಹೇಳಿ', 'matte heli'];
const REPEAT_NO = new Set(['no', 'nahi', 'nahin', 'na', 'ना', 'नहीं', 'नही', 'ਨਹੀਂ', 'ਨਾ', 'இல்ல', 'இல்லை', 'ಇಲ್ಲ', 'illa'].map(normalize));

// "haan sahi hai" -> yes, "nahi galat" / "sahi nahi hai" / "not correct" -> no.
// Order: unsure -> null; yes-phrases; "no no <yes-word>" -> yes; drop a tag "ना" after the
// first word and an Indian-English tag "no" at the end after a yes-word ("correct no?");
// then a "no" word (or "not") wins over a "yes" word.
export function parseYesNo(transcript, yesWords, noWords) {
  let tt = stripWake(stripLaughter(tokens(transcript))); // "ha ha ha" / "okay google" is not "haan" to "is your name X?"
  if (!tt.length) return null;
  if (UNSURE.some((p) => phraseScore(tt, p) >= 0.9)) return null;
  if (YES_PHRASES.some((p) => phraseScore(tt, p) >= 0.85)) return 'yes';
  const isWord = (list, t) => list.some((w) => { const wt = tokens(w); return wt.length === 1 && (t === wt[0] || (wt[0].length > 3 && similarity(t, wt[0]) >= 0.8)); });
  const hit = (list, toks) => list.some((w) => {
    const wt = tokens(w);
    if (wt.length > 1) return phraseScore(toks, w) >= 0.85;
    return toks.some((t) => t === wt[0] || (wt[0].length > 3 && similarity(t, wt[0]) >= 0.8));
  });
  // "na na theek hai", "no no it's fine", "இல்ல இல்ல சரி தான்"
  if (tt.length >= 3 && REPEAT_NO.has(tt[0]) && tt[0] === tt[1] && hit(yesWords, tt.slice(2)) && !tt.slice(2).some((t) => REPEAT_NO.has(t) || NEGATION.has(t))) return 'yes';
  tt = tt.filter((t, i) => !(i > 0 && TAG_PARTICLES.has(t)));
  if (tt.length >= 2 && tt[tt.length - 1] === 'no' && !['yes', 'yeah', 'yep', 'ya', 'haan', 'ha'].includes(tt[tt.length - 2]) && tt.slice(0, -1).some((t) => isWord(yesWords, t))) tt = tt.slice(0, -1); // "yes no" is not a yes
  if (hit(noWords, tt) || tt.some((t) => NEGATION.has(t))) return 'no';
  if (hit(yesWords, tt)) return 'yes';
  return null;
}

// Which language a transcript's script says: Kannada U+0C80–0CFF, Tamil, Gurmukhi, Devanagari; Latin or mixed gives null.
const SCRIPTS = [['kn', /[\u0C80-\u0CFF]/g], ['ta', /[\u0B80-\u0BFF]/g], ['pa', /[\u0A00-\u0A7F]/g], ['hi', /[\u0900-\u097F]/g]];
export function scriptLang(text) {
  const t = String(text || '');
  let best = null, most = 0;
  for (const [lang, re] of SCRIPTS) { const n = (t.match(re) || []).length; if (n > most) { most = n; best = lang; } }
  return best;
}

// byScript: when no language name is said, a reply written in Kannada script means Kannada
// (Chrome returns Kannada script when the recogniser runs in kn-IN).
export function parseLanguage(transcript, names, { byScript = false } = {}) {
  const tt = tokens(transcript);
  let best = null, bestScore = 0;
  for (const [lang, list] of Object.entries(names)) {
    for (const n of list) {
      const s = phraseScore(tt, n, { fuzzySingle: true });
      if (s > bestScore) { bestScore = s; best = lang; }
    }
  }
  if (bestScore >= 0.75) return best;
  return byScript && scriptLang(transcript) === 'kn' ? 'kn' : null;
}

const DIGIT_WORDS = {
  0: ['zero', 'oh', 'shunya', 'sunya', 'जीरो', 'ज़ीरो', 'ओ', 'ज़ीरो', 'शून्य', 'सुन्ना', 'ਜ਼ੀਰੋ', 'ਸਿਫ਼ਰ', 'ਸਿਫਰ', 'பூஜ்யம்', 'ஜீரோ', 'சைபர்', 'ಸೊನ್ನೆ', 'sonne', 'ಜೀರೋ'],
  1: ['one', 'ek', 'एक', 'वन', 'ਇੱਕ', 'ਇਕ', 'ஒன்று', 'ஒன்னு', 'ஒண்ணு', 'ಒಂದು', 'ondu', 'ಒನ್'],
  2: ['two', 'do', 'दो', 'टू', 'ਦੋ', 'இரண்டு', 'ரெண்டு', 'ಎರಡು', 'eradu', 'ಟೂ'],
  3: ['three', 'teen', 'तीन', 'थ्री', 'ਤਿੰਨ', 'மூன்று', 'மூணு', 'ಮೂರು', 'mooru', 'ಥ್ರೀ'],
  4: ['four', 'char', 'chaar', 'चार', 'फोर', 'फ़ोर', 'ਚਾਰ', 'நான்கு', 'நாலு', 'ನಾಲ್ಕು', 'naalku', 'nalku', 'ಫೋರ್'],
  5: ['five', 'panch', 'paanch', 'पांच', 'पाँच', 'फाइव', 'फ़ाइव', 'ਪੰਜ', 'ஐந்து', 'அஞ்சு', 'ಐದು', 'aidu', 'ಫೈವ್'],
  6: ['six', 'chhe', 'chhah', 'छह', 'छः', 'छे', 'सिक्स', 'ਛੇ', 'ஆறு', 'ಆರು', 'aaru', 'ಸಿಕ್ಸ್'],
  7: ['seven', 'saat', 'सात', 'सेवन', 'ਸੱਤ', 'ஏழு', 'ಏಳು', 'elu', 'yelu', 'ಸೆವೆನ್'],
  8: ['eight', 'aath', 'आठ', 'एट', 'एइट', 'ਅੱਠ', 'எட்டு', 'ಎಂಟು', 'entu', 'yentu', 'ಎಯ್ಟ್'],
  9: ['nine', 'nau', 'नौ', 'नाइन', 'ਨੌਂ', 'ਨੌ', 'ஒன்பது', 'ಒಂಬತ್ತು', 'ombattu', 'ombhattu', 'ನೈನ್'],
};
const WORD_TO_DIGIT = new Map();
for (const [d, ws] of Object.entries(DIGIT_WORDS)) for (const w of ws) WORD_TO_DIGIT.set(normalize(w), d);
const SCRIPT_DIGITS = { '०': 0, '१': 1, '२': 2, '३': 3, '४': 4, '५': 5, '६': 6, '७': 7, '८': 8, '९': 9,
  '੦': 0, '੧': 1, '੨': 2, '੩': 3, '੪': 4, '੫': 5, '੬': 6, '੭': 7, '੮': 8, '੯': 9,
  '௦': 0, '௧': 1, '௨': 2, '௩': 3, '௪': 4, '௫': 5, '௬': 6, '௭': 7, '௮': 8, '௯': 9,
  '೦': 0, '೧': 1, '೨': 2, '೩': 3, '೪': 4, '೫': 5, '೬': 6, '೭': 7, '೮': 8, '೯': 9 };
const REPEAT = { double: 2, डबल: 2, ਡਬਲ: 2, டபுள்: 2, ಡಬಲ್: 2, triple: 3, ट्रिपल: 3, ਟ੍ਰਿਪਲ: 3, ಟ್ರಿಪಲ್: 3 };

// "98765 43210", "नौ आठ सात…", "double five" -> { ok, digits }
export function parsePhone(transcript) {
  const raw = String(transcript || '').replace(/[०-९੦-੯௦-௯೦-೯]/g, (c) => SCRIPT_DIGITS[c]);
  let out = '';
  let repeat = 1;
  for (const t of raw.toLowerCase().split(/[\s,.-]+/).filter(Boolean)) {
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
const NAME_FILLER = new Set(['hi', 'hello', 'hey', 'namaste', 'नमस्ते', 'namaskar', 'नमस्कार', 'vanakkam', 'வணக்கம்', 'ਸਤ', 'ਸ੍ਰੀ', 'ਅਕਾਲ', 'sat', 'sri', 'akal', 'mera', 'naam', 'name', 'is', 'my', 'main', 'mai', 'hoon', 'hun', 'hu', 'hai', 'he', 'ji', 'jee', 'bhai',
  'i', 'am', "i'm", 'im', 'this', 'speaking', 'here', 'bol', 'raha', 'rha', 'bolta', 'call', 'me', 'it', "it's", 'its', 'myself',
  'मेरा', 'नाम', 'मैं', 'में', 'हूं', 'हूँ', 'हू', 'है', 'जी', 'भाई', 'बोल', 'रहा', 'रही', 'बोलता', 'मै',
  'ਮੇਰਾ', 'ਨਾਮ', 'ਨਾਂ', 'ਮੈਂ', 'ਹਾਂ', 'ਹੈ', 'ਜੀ', 'ਬੋਲ', 'ਰਿਹਾ',
  'என்', 'பேர்', 'பெயர்', 'நான்', 'என்னோட', 'அண்ணா', 'பேசறேன்',
  'ನನ್ನ', 'ನನ್', 'ಹೆಸರು', 'ಹೆಸ್ರು', 'ನಾನು', 'ಅಣ್ಣ', 'ನಮಸ್ಕಾರ', 'ಮಾತಾಡ್ತಿರೋದು', 'ಮಾತಾಡ್ತಿದ್ದೀನಿ', 'ಅಂತ', 'nanna', 'nan', 'hesaru', 'naanu', 'namaskara', 'antha', 'anta', 'ಹೌದು', 'ಸರಿ',
  'yes', 'no', 'ok', 'okay', 'haan', 'han', 'हाँ', 'हां', 'nahi', 'नहीं', 'sahi', 'सही', 'correct', 'ਹਾਂ', 'ஆமா'].map(normalize));

// "मेरा नाम रमेश है" / "I am Ramesh" / "रमेश बोल रहा हूँ" -> name. Up to 3 words; long names are
// cut to 30 characters instead of being refused.
export function parseName(transcript) {
  const original = String(transcript || '').replace(/[.,!?।]/g, ' ').split(/\s+/).filter(Boolean);
  if (original.some((w) => NEGATION.has(normalize(w)))) return { ok: false, name: '' }; // "naam nahi bataunga"
  const keep = original.filter((w) => !NAME_FILLER.has(normalize(w)) && !isLaughWord(normalize(w))); // "haha" is not a name
  const picked = keep.slice(0, 3).map((w) => (/^[a-z]/i.test(w) ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w));
  const name = picked.join(' ').slice(0, 30).trim();
  return { ok: name.length >= 2, name };
}

const ROUTE_SPLIT = /\s+(?:se|sey|से|ਤੋਂ|ton|to|from|inda|ninda|yinda|ಇಂದ|ನಿಂದ)\s+|(?:இலிருந்து|லிருந்து|ல\s*இருந்து|இருந்து)\s*/i;
// Kannada fuses "from" into the place name: "ಬೆಂಗಳೂರಿಂದ", "ಹುಬ್ಬಳ್ಳಿಯಿಂದ", "ಚೆನ್ನೈನಿಂದ"; "to" is "-ಗೆ" / "-ಕ್ಕೆ" ("ಮೈಸೂರಿಗೆ")
const knFrom = (w) => w.replace(/(?:ಯಿಂದ|ನಿಂದ)$/, '').replace(/ಿಂದ$/, 'ು');
const knTo = (w) => w.replace(/ರಿಗೆ$/, 'ರು').replace(/(?:ಯಿಗೆ|ಕ್ಕೆ|ಗೆ)$/, '');
const ROUTE_TAIL = new Set(['tak', 'तक', 'ਤੱਕ', 'jana', 'जाना', 'ja', 'जा', 'rahe', 'रहे', 'raha', 'रहा', 'rha', 'hoon', 'हूं', 'हूँ', 'हू', 'hu', 'hai', 'है', 'hain', 'हैं',
  'ਜਾਣਾ', 'ਜਾ', 'ਰਹੇ', 'ਰਿਹਾ', 'ਹਾਂ', 'ਹੈ', 'போறேன்', 'போகணும்', 'வரை', 'जाऊंगा', 'जाना है', 'jaunga',
  'ಗೆ', 'ge', 'ಹೋಗ್ತಿದ್ದೀನಿ', 'ಹೋಗ್ತೀನಿ', 'ಹೋಗ್ಬೇಕು', 'ವರೆಗೂ', 'ವರೆಗೆ', 'hogtiddini', 'hogthiddini', 'hogtini', 'varegu', 'ಲೋಡ್'].map(normalize));
const stripTail = (text) => {
  const w = text.split(/\s+/).filter(Boolean);
  while (w.length > 1 && ROUTE_TAIL.has(normalize(w[w.length - 1]))) w.pop();
  return w.join(' ');
};

export function parseRoute(transcript) {
  let text = String(transcript || '').replace(/[.,!?।]/g, ' ').replace(/\s+/g, ' ').trim();
  // reversed order: "to Hyderabad from Nagpur" / "हैदराबाद तक, नागपुर से"
  const rev = /^(?:.*?\bto\s+)?(.+?)\s+(?:tak|तक|ਤੱਕ)\s+(.+?)\s+(?:se|से|ਤੋਂ)$/i.exec(text) || /^(?:.*?\s)?to\s+(.+?)\s+from\s+(.+)$/i.exec(text);
  if (rev) text = `${rev[2]} se ${rev[1]}`;
  text = text.replace(/^(?:(?:i am|i'm|im|we are)\s+)?(?:(?:going|driving)\s+)?from\s+/i, '');
  // "ಬೆಂಗಳೂರಿಂದ ಹುಬ್ಬಳ್ಳಿಗೆ": the first word that ends in -ಇಂದ is where he starts
  const kw = text.split(' ');
  const ki = kw.findIndex((w) => /[\u0C80-\u0CFF]ಿಂದ$|[\u0C80-\u0CFF](?:ಯಿಂದ|ನಿಂದ)$/.test(w));
  if (ki >= 0 && ki < kw.length - 1) {
    const from = [...kw.slice(0, ki), knFrom(kw[ki])].join(' ');
    const rest = kw.slice(ki + 1);
    const to = stripTail(rest.join(' ')).split(' ').map((w, i, a) => (i === a.length - 1 ? knTo(w) : w)).join(' ').trim();
    if (from && to) return { ok: true, from, to, text: `${from} → ${to}` };
  }
  const parts = text.split(ROUTE_SPLIT);
  if (parts.length >= 2) {
    const from = parts[0].trim();
    const to = stripTail(parts.slice(1).join(' ')).replace(/(?:க்கு|ku)$/i, '').trim();
    if (from && to) return { ok: true, from, to, text: `${from} → ${to}` };
  }
  // emoji or symbols only is not a route
  return { ok: text.length >= 3 && /[\p{L}\p{N}]/u.test(text), from: null, to: null, text: stripTail(text) };
}

// Find a bundled route preset whose cities both appear in what he said.
// The preset in the direction he said it: "Hyderabad to Nagpur" matches NH44 reversed, with the stops
// re-ordered and their km measured from Hyderabad (total - km), and the label read in that order.
export function matchRoute(parsed, presets) {
  const hit = (names, text) => names.some((n) => phraseScore(tokens(text || ''), n, { fuzzySingle: true }) >= 0.75);
  const said = `${parsed.from || ''} ${parsed.to || ''} ${parsed.text || ''}`;
  for (const r of presets) {
    if (!(hit(r.fromNames, said) && hit(r.toNames, said))) continue;
    const reversed = parsed.from ? hit(r.toNames, parsed.from) && !hit(r.fromNames, parsed.from) : false;
    return reversed ? orientRoute(r, true) : r;
  }
  return null;
}

export function orientRoute(r, reversed) {
  if (!r || !reversed) return r;
  const flip = (label) => { const m = /^(.*?)\s*→\s*(.*?)(\s*\(.*\))?$/.exec(label); return m ? `${m[2]} → ${m[1]}${m[3] || ''}` : label; };
  return {
    ...r, reversed: true,
    label: Object.fromEntries(Object.entries(r.label).map(([k, v]) => [k, flip(v)])),
    fromNames: r.toNames, toNames: r.fromNames,
    stops: [...r.stops].reverse().map((s) => ({ ...s, km: r.km - s.km })),
  };
}

export function nextStop(route, km) {
  if (!route) return null;
  const s = route.stops.find((x) => x.km > km + 0.5);
  return s ? { ...s, distanceKm: Math.max(1, Math.round(s.km - km)) } : null;
}

export function fill(template, vars) {
  return String(template).replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''))
    .replace(/(^|[^\d.])1 kilometres\b/g, '$11 kilometre'); // "1 kilometre" (hi/pa/ta use the same word for 1)
}

// He says he is sleepy / tired / unwell about himself, now (not negated in that clause, not someone else,
// not habit / future / keeping sleep away): used on a check-in answer.
export const saysNotOk = (transcript) => sleepyNow(transcript);
