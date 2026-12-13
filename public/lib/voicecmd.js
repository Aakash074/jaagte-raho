// Voice commands for settings and actions (voice first, taps are the fallback), in hi / en / pa / ta / kn.
// A command is the WHOLE reply: the command phrase plus filler words only, with no negation. So
// "mujhe light chahiye", "the trip was long", "I like your voice" are never commands.
// Guardrails: no command cancels an alarm or sends an SMS; during an alarm every command is ignored,
// except "end trip", which needs a spoken yes first (commandGate).
import { tokens, normalize, hasNegation } from './intent.js';

const P = (list) => list.map(tokens).sort((a, b) => b.length - a.length);

const LANG_NAMES = {
  hi: ['hindi', 'हिंदी', 'हिन्दी', 'ਹਿੰਦੀ', 'இந்தி', 'ஹிந்தி'],
  en: ['english', 'angrezi', 'angreji', 'inglish', 'अंग्रेज़ी', 'अंग्रेजी', 'इंग्लिश', 'ਅੰਗਰੇਜ਼ੀ', 'ਅੰਗਰੇਜੀ', 'ਇੰਗਲਿਸ਼', 'ஆங்கிலம்', 'இங்கிலீஷ்'],
  pa: ['punjabi', 'panjabi', 'पंजाबी', 'ਪੰਜਾਬੀ', 'பஞ்சாபி'],
  ta: ['tamil', 'तमिल', 'ਤਮਿਲ', 'தமிழ்', 'டமில்', 'தமிழ்ல'],
  kn: ['kannada', 'ಕನ್ನಡ', 'ಕನ್ನಡದಲ್ಲಿ', 'कन्नड़', 'கன்னடம்'],
};
const NAME_TO_LANG = new Map();
for (const [l, ns] of Object.entries(LANG_NAMES)) for (const n of ns) NAME_TO_LANG.set(normalize(n), l);

// Words that may sit around a command without changing it.
const FILLER = new Set(['please', 'plz', 'pls', 'tara', 'तारा', 'ਤਾਰਾ', 'தாரா', 'bhai', 'भाई', 'ji', 'जी', 'ਜੀ', 'ਵੀਰੇ', 'அண்ணா', 'yaar', 'यार', 'ok', 'okay', 'ओके', 'arre', 'अरे', 'hey',
  'can', 'you', 'could', 'the', 'my', 'your', 'to', 'a', 'now', 'abhi', 'अभी', 'jaldi', 'जल्दी', 'karo', 'करो', 'kar', 'कर', 'do', 'दो', 'de', 'दे', 'dijiye', 'कीजिए', 'ਕਰੋ', 'ਕਰ', 'ਦਿਓ',
  'please', 'switch', 'turn', 'on', 'set', 'it', 'mode', 'मोड', 'ਮੋਡ', 'மோட்', 'screen', 'स्क्रीन', 'ਸਕ੍ਰੀਨ', 'ஸ்கிரீன்', 'mein', 'में', 'ਵਿੱਚ', 'ਚ', 'me', 'pannu', 'பண்ணு', 'பண்ணுங்க',
  'i', 'want', 'let', 'us', 'lets', 'let\'s', 'hai', 'है', 'ho', 'chaliye',
  'ತಾರಾ', 'ಅಣ್ಣ', 'anna', 'ಪ್ಲೀಸ್', 'ಈಗ', 'iga', 'ಮಾಡಿ', 'ಮಾಡು', 'maadi', 'madi', 'ಸ್ಕ್ರೀನ್', 'ಮೋಡ್'].map(normalize));

const CMDS = [
  ['lang', P(['change language', 'language change', 'change the language', 'switch language', 'other language', 'bhasha badlo', 'bhasha badal', 'bhasha badliye', 'language badlo', 'zubaan badlo',
    'भाषा बदलो', 'भाषा बदल', 'भाषा बदलिए', 'लैंग्वेज बदलो', 'ਭਾਸ਼ਾ ਬਦਲੋ', 'ਬੋਲੀ ਬਦਲੋ', 'மொழி மாத்து', 'மொழி மாத்துங்க', 'மொழியை மாத்து', 'language maathu', 'ಭಾಷೆ ಬದಲಾಯಿಸಿ', 'ಭಾಷೆ ಬದಲಿಸಿ', 'ಲ್ಯಾಂಗ್ವೇಜ್ ಬದಲಾಯಿಸಿ', 'bhaashe badalaayisi', 'bhashe badalisi', 'language badlaisi'])],
  ['voice', P(['change voice', 'change your voice', 'change the voice', 'voice change', 'other voice', 'another voice', 'different voice', 'next voice', 'awaaz badlo', 'awaz badlo', 'aawaz badlo', 'awaaz badal',
    'dusri awaaz', 'doosri awaaz', 'आवाज़ बदलो', 'आवाज बदलो', 'आवाज़ बदल', 'दूसरी आवाज़', 'दूसरी आवाज', 'ਆਵਾਜ਼ ਬਦਲੋ', 'ਆਵਾਜ ਬਦਲੋ', 'ਹੋਰ ਆਵਾਜ਼', 'குரல் மாத்து', 'குரலை மாத்து', 'வேற குரல்', 'voice maathu', 'ವಾಯ್ಸ್ ಬದಲಾಯಿಸಿ', 'ಬೇರೆ ವಾಯ್ಸ್', 'voice badlaisi', 'bere voice'])],
  ['dark', P(['dark mode', 'night mode', 'dark karo', 'andhera karo', 'andhera mode', 'andhere wala', 'raat mode', 'raat wala mode', 'make it dark', 'screen dark',
    'डार्क मोड', 'नाइट मोड', 'अंधेरा करो', 'अँधेरा करो', 'रात मोड', 'ਡਾਰਕ ਮੋਡ', 'ਨਾਈਟ ਮੋਡ', 'ਹਨੇਰਾ ਕਰੋ', 'டார்க் மோட்', 'நைட் மோட்', 'இருட்டா வை', 'இருட்டு மோட்', 'ಡಾರ್ಕ್ ಮೋಡ್', 'ನೈಟ್ ಮೋಡ್', 'ಕತ್ತಲೆ ಮಾಡಿ'])],
  ['light', P(['light mode', 'day mode', 'light theme', 'make it light', 'make it bright', 'screen light', 'roshni karo', 'ujala karo', 'ujaala karo', 'din mode', 'din wala mode',
    'लाइट मोड', 'डे मोड', 'उजाला करो', 'रोशनी करो', 'दिन मोड', 'ਲਾਈਟ ਮੋਡ', 'ਡੇ ਮੋਡ', 'ਚਾਨਣ ਕਰੋ', 'லைட் மோட்', 'டே மோட்', 'வெளிச்சமா வை', 'ಲೈಟ್ ಮೋಡ್', 'ಡೇ ಮೋಡ್', 'ಬೆಳಕು ಮಾಡಿ'])],
  ['end', P(['end trip', 'end the trip', 'stop the trip', 'stop trip', 'finish trip', 'finish the trip', 'trip over', 'trip khatam', 'trip khatam karo', 'trip khatm', 'trip band karo', 'trip end karo', 'trip end',
    'safar khatam', 'yatra khatam', 'ट्रिप खत्म', 'ट्रिप खतम', 'ट्रिप खत्म करो', 'ट्रिप बंद करो', 'सफ़र खत्म', 'सफर खत्म', 'यात्रा खत्म', 'ਟ੍ਰਿਪ ਖ਼ਤਮ', 'ਟ੍ਰਿਪ ਖਤਮ', 'ਸਫ਼ਰ ਖ਼ਤਮ', 'ਸਫਰ ਖਤਮ',
    'ட்ரிப் முடி', 'ட்ரிப் முடிச்சுடு', 'பயணம் முடிஞ்சது', 'பயணத்தை முடி', 'trip mudi',
    'safar khatam karo', 'ट्रिप ख़त्म', 'सफ़र ख़त्म', 'सफ़र खत्म करो', 'ட்ரிப் முடிஞ்சது', 'பயணத்த முடி', 'ಟ್ರಿಪ್ ಮುಗಿಸಿ', 'ಟ್ರಿಪ್ ಮುಗಿಸೋಣ', 'ಟ್ರಿಪ್ ಮುಗೀತು', 'trip mugisi', 'trip mugisona'])], // incl. the old flow list (one end-trip handler)
  ['start', P(['start trip', 'start the trip', 'begin trip', 'trip start', 'trip start karo', 'trip shuru karo', 'trip shuru', 'safar shuru', 'ट्रिप शुरू करो', 'ट्रिप शुरू', 'ट्रिप स्टार्ट', 'सफ़र शुरू',
    'ਟ੍ਰਿਪ ਸ਼ੁਰੂ ਕਰੋ', 'ਟ੍ਰਿਪ ਸ਼ੁਰੂ', 'ட்ரிப் ஸ்டார்ட்', 'பயணம் ஆரம்பி', 'ಟ್ರಿಪ್ ಶುರು ಮಾಡಿ', 'ಟ್ರಿಪ್ ಸ್ಟಾರ್ಟ್', 'trip shuru maadi'])],
  ['demoLogin', P(['demo login', 'demo log in', 'login demo', 'log in as demo', 'login as demo', 'demo driver', 'demo driver login', 'demo account', 'demo se login', 'डेमो लॉगिन', 'डेमो लॉग इन', 'डेमो ड्राइवर',
    'ਡੈਮੋ ਲੌਗਇਨ', 'ਡੈਮੋ ਲਾਗਇਨ', 'டெமோ லாகின்', 'டெமோ லாக் இன்'])],
  ['contact', P(['change contact', 'change the contact', 'change emergency contact', 'emergency contact', 'set contact', 'set emergency contact', 'new contact', 'change number', 'change the number', 'new number',
    'contact badlo', 'emergency contact badlo', 'emergency number badlo', 'number badlo', 'naya number', 'contact number badlo', 'कॉन्टैक्ट बदलो', 'नंबर बदलो', 'नया नंबर', 'नंबर बदलना है', 'ਨੰਬਰ ਬਦਲੋ', 'ਨਵਾਂ ਨੰਬਰ', 'ਕਾਂਟੈਕਟ ਬਦਲੋ',
    'நம்பர் மாத்து', 'நம்பரை மாத்து', 'புது நம்பர்', 'காண்டாக்ட் மாத்து', 'ನಂಬರ್ ಬದಲಾಯಿಸಿ', 'ಹೊಸ ನಂಬರ್', 'ಕಾಂಟ್ಯಾಕ್ಟ್ ಬದಲಾಯಿಸಿ', 'number badlaisi'])],
];
// "Punjabi mein bolo", "speak in Tamil", "हिंदी में बोलो", "தமிழ்ல பேசு", "English please"
const SPEAK = new Set(['ಮಾತಾಡಿ', 'ಮಾತಾಡು', 'ಮಾತಾಡೋಣ', 'maatadi', 'matadi', 'maatadu', 'alli', 'ಅಲ್ಲಿ', 'ಭಾಷೆ', 'bolo', 'boliye', 'baat', 'karo', 'बोलो', 'बोलिए', 'बात', 'ਬੋਲੋ', 'ਗੱਲ', 'பேசு', 'பேசுங்க', 'speak', 'talk', 'in', 'switch', 'change', 'language', 'bhasha', 'भाषा', 'ਭਾਸ਼ਾ', 'மொழி',
  'to', 'mein', 'में', 'ਵਿੱਚ', 'ਚ', 'please', 'tara', 'bhai', 'ji', 'जी', 'ਜੀ', 'chalo', 'चलो', 'mode'].map(normalize));
const SPEAK_VERB = new Set(['ಮಾತಾಡಿ', 'ಮಾತಾಡು', 'ಮಾತಾಡೋಣ', 'maatadi', 'matadi', 'maatadu', 'ಭಾಷೆ', 'bolo', 'boliye', 'baat', 'बोलो', 'बोलिए', 'बात', 'ਬੋਲੋ', 'ਗੱਲ', 'பேசு', 'பேசுங்க', 'speak', 'talk', 'switch', 'change', 'language', 'bhasha', 'भाषा', 'ਭਾਸ਼ਾ', 'மொழி'].map(normalize));

// Data-driven: lines.json languageNames (a new language such as Kannada adds its names there) extend the built-ins,
// and langs (Object.keys(lines.json langs)) limits the answer to languages this build speaks.
function nameMap(names) {
  if (!names) return NAME_TO_LANG;
  const m = new Map(NAME_TO_LANG);
  for (const [l, ns] of Object.entries(names)) for (const n of ns) m.set(normalize(n), l);
  return m;
}
/** A language named in a reply ("Hindi", "ਪੰਜਾਬੀ", "தமிழ்", "angrezi"), or null. */
export function langFromName(transcript, { names = null, langs = null } = {}) {
  const map = nameMap(names);
  const found = new Set(tokens(transcript).map((t) => map.get(t)).filter((l) => l && (!langs || langs.includes(l))));
  return found.size === 1 ? [...found][0] : null;
}
/** The script of a reply: Devanagari -> hi, Gurmukhi -> pa, Tamil -> ta, Kannada -> kn; Latin or mixed -> null. */
const SCRIPTS = { hi: /[ऀ-ॿ]/g, pa: /[਀-੿]/g, ta: /[஀-௿]/g, kn: /[ಀ-೿]/g };
export function langFromScript(transcript, { langs = null } = {}) {
  const s = String(transcript || '');
  const n = Object.entries(SCRIPTS).filter(([l]) => !langs || langs.includes(l)).map(([l, re]) => [l, (s.match(re) || []).length]);
  const best = n.sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 2 ? best[0] : null;
}
/** Answer to "which language?": a named language wins, else the script he answered in. */
export const parseLanguageReply = (transcript, opts = {}) => langFromName(transcript, opts) || langFromScript(transcript, opts);

/**
 * The answer to the spoken language question, from one listen result, or null (keep the language: Hindi by default).
 * - A tapped language chip sends "lang:<code>"; only codes this build offers (langs) count.
 * - Typed or tapped text (source 'typed') counts only when it names a language ("Hindi", "ਪੰਜਾਬੀ"): an answer
 *   chip such as "Road is clear" or "रास्ता खाली है" never switches the language (no script guess from taps).
 * - A spoken reply: a named language, else a clear script signal (Devanagari, Gurmukhi, Tamil, Kannada).
 */
export function languageAnswer(r, { names = null, langs = null } = {}) {
  if (!r || r.status !== 'speech' || !r.transcript) return null;
  const chip = /^lang:([a-z]{2,3})$/.exec(String(r.transcript).trim());
  if (chip) return !langs || langs.includes(chip[1]) ? chip[1] : null;
  if (r.source && r.source !== 'voice') return tokens(r.transcript).length <= 4 ? langFromName(r.transcript, { names, langs }) : null;
  return parseLanguageReply(r.transcript, { names, langs });
}
/** Tap chips for the language question: one per language in lines.json langs, labelled in its own script. */
export const languageChips = (langsData) => Object.entries(langsData || {}).map(([l, d]) => ({ label: d.name || l, text: `lang:${l}`, kind: 'lang', lang: l }));

function matchWhole(tt, phrases) {
  for (const p of phrases) {
    for (let i = 0; i + p.length <= tt.length; i++) {
      if (!p.every((w, k) => tt[i + k] === w)) continue;
      const rest = [...tt.slice(0, i), ...tt.slice(i + p.length)];
      if (rest.length <= 3 && rest.every((t) => FILLER.has(t))) return true;
    }
  }
  return false;
}

/**
 * A voice command in the whole reply, or null.
 * -> { cmd: 'lang', lang } | { cmd: 'voice' } | { cmd: 'theme', theme: 'night' | 'day' } | { cmd: 'end' } | { cmd: 'start' }
 *    | { cmd: 'demoLogin' } | { cmd: 'contact' }
 */
export function parseVoiceCommand(transcript, opts = {}) {
  const tt = tokens(transcript);
  if (!tt.length || tt.length > 8 || hasNegation(transcript)) return null;
  // "Punjabi mein bolo", "speak in Tamil", "தமிழ்ல பேசு": a language name plus speak / change words only
  const named = langFromName(transcript, opts);
  const map = nameMap(opts.names);
  if (named && tt.length >= 2 && tt.some((t) => SPEAK_VERB.has(t) || t === normalize('தமிழ்ல')) && tt.every((t) => map.has(t) || SPEAK.has(t))) return { cmd: 'lang', lang: named };
  for (const [cmd, phrases] of CMDS) {
    if (!matchWhole(tt, phrases)) continue;
    if (cmd === 'lang') return { cmd, lang: named };
    if (cmd === 'dark') return { cmd: 'theme', theme: 'night' };
    if (cmd === 'light') return { cmd: 'theme', theme: 'day' };
    return { cmd };
  }
  return null;
}

/**
 * Where a command may run. 'run' | 'confirm' (a spoken yes first) | 'block'.
 * During an alarm nothing runs: only "end trip" is allowed, after a confirm. "start" only before a trip,
 * "end" only during one; "demo login" only before a trip.
 */
export function commandGate(c, { alarm = false, inTrip = false } = {}) {
  if (!c) return 'block';
  if (alarm) return c.cmd === 'end' ? 'confirm' : 'block';
  if (c.cmd === 'end') return inTrip ? 'confirm' : 'block';
  if (c.cmd === 'start' || c.cmd === 'demoLogin') return inTrip ? 'block' : 'run';
  return 'run';
}

/** Next speaker id in a short list (Tara's voices), wrapping round. */
export function nextVoice(ids, current) {
  if (!ids?.length) return null;
  const i = ids.indexOf(current);
  return ids[(i + 1) % ids.length];
}
