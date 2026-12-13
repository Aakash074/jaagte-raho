// Conversation flow (finale): short, rotating micro-chats instead of a quiz about sleep.
// Spec: docs/finale-flow-spec.md. Pure functions only; app.js owns speaking and listening.
// Scoring never reads anything here: latency / pace / loudness vs his baseline stay the signal.

export const TOPICS = ['route', 'chai', 'home', 'cargo', 'music', 'road', 'attention', 'memory'];
// the baseline comes only from 1-2 word, easy-to-know answers, so later replies compare like with like
export const CALIB_TOPICS = ['route', 'chai', 'home', 'cargo'];
// ?demo=1: three visibly different topics before the viewer taps "Slow reply"
export const DEMO_ORDER = ['route', 'chai', 'attention'];
// Tara remembers a few things, each from one exact question (topic:index in its bank). name comes from setup.
export const CAPTURE = { 'home:4': 'hometown', 'chai:2': 'chai', 'chai:3': 'dhaba', 'home:1': 'family', 'music:1': 'music' };
// slots with callback lines in questions[lang].memory
export const SLOTS = ['hometown', 'chai', 'dhaba', 'family', 'music'];
// facts that never change: once known, the question is not asked again
const ONCE = { 'home:4': 'hometown' };

// Sleep / alertness words: only amber and red lines may use them (tests scan every other question).
export const SLEEP_LEX = /\bsleep|\bsleepy|\btired|\byawn|\bdoze|eyes? (getting )?heavy|neend|nind|नींद|नीन्द|ऊँघ|झपकी|उबासी|थक|आँखें भारी|ਨੀਂਦ|ਉਬਾਸੀ|ਥੱਕ|ਅੱਖਾਂ ਭਾਰੀ|தூக்க|தூங்க|கொட்டாவி|களைப்பு|கண்ணு கனம|ನಿದ್ದೆ|ನಿದ್ರೆ|ತೂಕಡಿ|ಆಕಳಿಕೆ|ಸುಸ್ತ|ಕಣ್ಣು ಭಾರ|\bnidde|\bsustu/i;

/** Topics he can be asked now. */
export function availableTopics({ calibrating = false, level = 'steady', hasNext = false, hasPrev = false, memory = {} } = {}) {
  if (calibrating) return [...CALIB_TOPICS];
  return TOPICS.filter((t) => {
    if (t === 'attention') return hasNext || hasPrev; // (recall is offered at most once a trip: see chooseQuestion)
    if (t === 'memory') return level === 'steady' && SLOTS.some((s) => memory[s]);
    return true;
  });
}

/**
 * Next topic: never the same as the last one; avoids the one before too when it can.
 * history: topics asked so far this trip (oldest first). demoStep: index into DEMO_ORDER (demo only).
 */
export function pickTopic(available, history = [], { demoStep = null, rand = Math.random } = {}) {
  if (demoStep != null && demoStep < DEMO_ORDER.length && available.includes(DEMO_ORDER[demoStep])) return DEMO_ORDER[demoStep];
  const last = history[history.length - 1];
  const prev = history[history.length - 2];
  let pool = available.filter((t) => t !== last && t !== prev);
  if (!pool.length) pool = available.filter((t) => t !== last);
  if (!pool.length) pool = available;
  return pool[Math.floor(rand() * pool.length)];
}

/** Index in a bank of n not used yet (resets when all are used). Mutates used[key]. */
export function pickIndex(n, used, key, rand = Math.random, skip = []) {
  let u = used[key] || [];
  if ([...Array(n).keys()].every((i) => u.includes(i) || skip.includes(i))) u = [];
  let free = [...Array(n).keys()].filter((i) => !u.includes(i) && !skip.includes(i));
  if (!free.length) free = [...Array(n).keys()];
  const i = free[Math.floor(rand() * free.length)];
  used[key] = [...u, i];
  return i;
}

/**
 * One check-in question for a steady (or calibrating) check-in.
 * bank: questions[lang]; state: { history, used } (mutated); ctx: { calibrating, next, prev, memory, name, stopName(stop) }
 * Returns { text, topic, sub, index, expect } — expect is the stop he should name (attention only).
 */
export function chooseQuestion(bank, state, ctx, { demoStep = null, rand = Math.random } = {}) {
  const memory = ctx.memory || {};
  const prev = state.recallDone ? null : ctx.prev; // recall: at most once a trip (failing it should never feel like a test)
  const avail = availableTopics({ calibrating: ctx.calibrating, level: ctx.level || 'steady', hasNext: Boolean(ctx.next), hasPrev: Boolean(prev), memory });
  const topic = pickTopic(avail, state.history, { demoStep, rand });
  state.history = [...(state.history || []), topic].slice(-6);
  state.used = state.used || {};
  const nm = (s) => (s ? ctx.stopName(s) : '');
  if (topic === 'attention') {
    const sub = ctx.next && (!prev || demoStep != null || rand() < 0.5) ? 'echo' : 'recall';
    if (sub === 'recall') state.recallDone = true;
    const list = bank.attention[sub];
    const index = pickIndex(list.length, state.used, `attention.${sub}`, rand);
    const stop = sub === 'echo' ? ctx.next : prev;
    return { text: fillVars(list[index], { stop: nm(stop), km: stop.distanceKm ?? '' }), topic, sub, index, expect: stop };
  }
  if (topic === 'memory') {
    const subs = SLOTS.filter((s) => memory[s]);
    const sub = subs[Math.floor(rand() * subs.length)];
    const list = bank.memory[sub];
    const index = pickIndex(list.length, state.used, `memory.${sub}`, rand);
    return { text: fillVars(list[index], { name: ctx.name || '', [sub]: memory[sub] }), topic, sub, index, expect: null };
  }
  const list = bank[topic];
  const skip = Object.entries(ONCE).filter(([k, slot]) => k.startsWith(`${topic}:`) && memory[slot]).map(([k]) => Number(k.split(':')[1]));
  const index = pickIndex(list.length, state.used, topic, rand, skip);
  return { text: list[index], topic, sub: null, index, expect: null };
}

/** Amber question: the dhaba nudge and the amber bank take turns (never the same kind twice). */
export function chooseAmber(bank, state, { dhabaLine = null, rand = Math.random } = {}) {
  state.used = state.used || {};
  const last = (state.history || [])[state.history?.length - 1];
  const useDhaba = dhabaLine && last !== 'amber-dhaba';
  const topic = useDhaba ? 'amber-dhaba' : 'amber';
  state.history = [...(state.history || []), topic].slice(-6);
  if (useDhaba) return { text: dhabaLine, topic, sub: null, index: null, expect: null };
  const index = pickIndex(bank.amber.length, state.used, 'amber', rand);
  return { text: bank.amber[index], topic, sub: null, index, expect: null };
}

const fillVars = (t, v) => String(t).replace(/\{(\w+)\}/g, (_, k) => (v[k] ?? ''));

/** The stop he passed last, if it is at most maxBack km behind. */
export function prevStop(route, km, maxBack = 40) {
  if (!route) return null;
  const behind = route.stops.filter((s) => s.km <= km - 0.5 && km - s.km <= maxBack);
  return behind.length ? behind[behind.length - 1] : null;
}

const GENERIC = /^(dhaba|ढाबा|ਢਾਬਾ|தாபா|ಡಾಬಾ|hotel|होटल|ਹੋਟਲ|ஹோட்டல்|ಹೋಟೆಲ್|the|da|di|ka|ki|ke)$/i;
const norm = (s) => String(s || '').toLowerCase().normalize('NFC').replace(/[.,!?।'"“”‘’-]/g, ' ');

/** Did his reply name this stop (any script)? Logged only, never scored: STT on proper nouns is noisy. */
export function namedStop(transcript, stop) {
  if (!stop || !transcript) return false;
  const said = norm(transcript);
  const words = Object.values(stop.name || {}).flatMap((n) => norm(n).split(/\s+/)).filter((w) => w.length >= 3 && !GENERIC.test(w));
  return words.some((w) => said.includes(w));
}

/**
 * A memory slot from his exact reply, or null. Only 1-3 words, ≤ 24 characters, letters only,
 * nothing that is a command or a sleep word: anything unclear is never echoed back.
 */
const STRIP = new Set(['my', 'mine', 'is', 'in', 'from', 'the', 'mera', 'meri', 'mere', 'मेरा', 'मेरी', 'मेरे', 'ਮੇਰਾ', 'ਮੇਰੀ', 'ਮੇਰੇ', 'என்', 'என்னோட',
  'mein', 'me', 'se', 'hai', 'में', 'से', 'है', 'ਵਿੱਚ', 'ਤੋਂ', 'ਆ', 'ਹੈ', 'bhai', 'भाई', 'ji', 'जी', 'ਜੀ', 'veere', 'ਵੀਰੇ', 'அண்ணா', 'ok', 'okay', 'achha', 'अच्छा', 'हाँ', 'haan', 'ਹਾਂ',
  'ನನ್ನ', 'ನನ್', 'ನಂದು', 'ನಮ್ಮ', 'ನಮ್', 'ಊರು', 'ಅಣ್ಣ', 'ಹೌದು', 'ಸರಿ', 'nanna', 'nan', 'namma', 'ooru', 'anna', 'houdu']);
const STOPWORDS = /^(radio|रेडियो|ਰੇਡੀਓ|ரேடியோ|kuch nahi|कुछ नहीं|ਕੁਝ ਨਹੀਂ|pata nahi|पता नहीं|ਪਤਾ ਨਹੀਂ|தெரியாது|ஒன்னும் இல்ல|nahi|नहीं|ਨਹੀਂ|இல்ல|no|yes|nothing|nobody|none|koi nahi|कोई नहीं|ਕੋਈ ਨਹੀਂ|don'?t know|i don'?t know|akela|अकेला|ਇਕੱਲਾ|யாரும் இல்ல|தனியா|alone|sab|सब|all|everyone|both|dono|दोनों|ಗೊತ್ತಿಲ್ಲ|ಏನೂ ಇಲ್ಲ|ಇಲ್ಲ|ಯಾರೂ ಇಲ್ಲ|ರೇಡಿಯೋ|ಎಲ್ಲಾ|ಎಲ್ಲರೂ|ಒಬ್ನೇ|ಒಬ್ಬನೇ|gottilla|illa|yaaru illa|ella)$/iu;
const TA_SUFFIX = /(ல|லே|ல்ல|இல்|லிருந்து)$/u;
// kn: "ಮಂಡ್ಯದಿಂದ" / "ಹುಬ್ಬಳ್ಳಿಯಿಂದ" -> the town; "ಮೈಸೂರಿಂದ" -> "ಮೈಸೂರು"
const knTown = (w) => (/(?:ದಿಂದ|ನಿಂದ|ಯಿಂದ)$/u.test(w) ? w.replace(/(?:ದಿಂದ|ನಿಂದ|ಯಿಂದ)$/u, '') : w.replace(/ಿಂದ$/u, 'ು'));

export function captureSlot(topic, index, transcript, { isCommand = () => false } = {}) {
  const slot = CAPTURE[`${topic}:${index}`];
  if (!slot) return null;
  const raw = String(transcript || '').trim().replace(/[.,!?।]+$/u, '');
  if (!raw || SLEEP_LEX.test(raw) || isCommand(raw)) return null;
  let words = raw.split(/\s+/).filter((w) => !STRIP.has(w.toLowerCase()));
  if (slot === 'hometown' && words.length === 1) words = [knTown(words[0]).replace(TA_SUFFIX, '') || words[0]];
  const t = words.join(' ');
  if (STOPWORDS.test(t)) return null;
  if (!words.length || words.length > 3 || t.length > 24) return null;
  if (!/^[\p{L}\p{M}\s]+$/u.test(t)) return null;
  return { slot, value: t };
}

