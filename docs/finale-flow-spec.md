# Finale flow spec: "a chat on the road, not a quiz about sleep" (2026-12-13)

**The problem.** The driver hears the app as asking about sleep, and that is wrong. Self-report is a weak signal: drivers deny it, and they misjudge their own impairment (Flinders simulator study; observer-rating literature). It also nags. We never needed the *content* of his answer anyway. We need its **timing, pace and loudness against his own baseline**. Any short reply gives us that.

**The evidence for talking.**
- A well-timed verbal task improved lane-keeping and EEG alertness late in a monotonous drive (Atchley et al., *Human Factors* 2014).
- Digital-assistant conversation raised self-rated arousal versus no assistant (Large et al., Nottingham).
- 49% of Indian truckers cope with long hours through music (Castrol survey, 2018). They call home, and they live by dhabas.
- Co-pilot UX in Waze, Google Assistant driving mode and CarPlay converges on the same rules: one short spoken turn, glance-free, proactive, no menus, a yes/no or 1–3 word reply, and the system speaks first.
- Rival scan (competitors-2026-12-13-finale.md): no finalist does a proactive spoken check-in. Shesh and Bol Order do one-shot turn-taking. Our edge is that the app speaks first, continuously.

**Principle.** He feels accompanied, not interrogated. Every check-in is a 1-line micro-chat about *his* night: the road, the next dhaba, home, the load, the music. He answers in 1–3 words in his own language.

## 1. Voice-first rules (for a first-time, low-tech driver)
1. **The driver never needs to read the screen.** Every prompt is spoken. Every choice is a spoken yes/no or a 1–3 word answer. The screen is for the person beside him and for the judges.
2. **One tap in the whole app:** the big Start button (browsers need a tap before they play sound). After that, everything is by voice. Typing stays optional (tap/type mode).
3. **Setup is 4 spoken steps** and each one is read back. The app asks for his language aloud ("Hindi, Punjabi, Tamil ya English?") if no language was picked. Then: a spoken yes to consent → his name → the family number, read back digit by digit → yes → his route. No forms.
4. **Every action works by voice:**

| Action | What he says |
|---|---|
| Stop the alarm | "band karo", "theek hoon" or "ruko" (unchanged) |
| Take a break | "chai break" or "rukna hai", then a spoken yes (unchanged) |
| Repeat | "kya?" or "phir se bolo" (unchanged) |
| Help / SMS | "madad" or "help", then a spoken yes (unchanged) |
| **End the trip (new)** | "trip khatam", "safar khatam", "ਸਫ਼ਰ ਖ਼ਤਮ", "பயணம் முடிஞ்சது" or "end trip", then a spoken yes. Never available during the alarm. |

## 2. Question types (bank in lines.json → `questions[lang][type]`, full text in the appendix)
| Type | Example (en / hi) | Answer shape | Calibration-eligible |
|---|---|---|---|
| route | "Which town comes up next, bhai?" / "अगला शहर कौन सा आएगा, भाई?" | 1–2 words | yes |
| chai | "Chai or coffee tonight?" / "आज चाय या कॉफ़ी?" | 1–2 words | yes |
| home | "Who picks up first when you call home?" / "घर फ़ोन करो तो पहले कौन उठाता है?" | 1–2 words | yes |
| cargo | "What's loaded in the back today?" / "आज पीछे क्या माल भरा है?" | 1–2 words | yes |
| music | "Radio or your own songs?" / "रेडियो या अपने गाने?" | 1–3 words | no |
| road | "Any fog tonight?" / "आज धुंध है कहीं?" | 1–3 words | no |
| attention.echo | "Next dhaba is {stop}. Say the name back to me." | the name | no |
| attention.recall | "Which stop did we just pass?" (only once a stop on stops.json has been passed) | the name | no |
| memory | "{name} bhai, how are things back in {home}?" (only when the slot is filled) | 1–3 words | no |
| amber | "Feeling sleepy? Just say it." / "नींद आ रही है? बस बोल दो।" | 1 word | n/a (amber/red only) |

There are 10 per type and 5+5 for attention, in hi/en/pa/ta. Every language has the same keys and counts, and lines are plain text with `{stop}` and `{km}`.

**The sleep lexicon is gated.** Sleep and alertness words (neend, sleepy, ūngh, uabasi/yawn, aankh bhaari, thak, ਨੀਂਦ, தூக்கம், கொட்டாவி…) appear only in `amber`, `redWarning` and `restOffer`. A test scans every non-amber question in all 4 languages against that lexicon. The old "which song chases your sleep away?" question is gone.

## 3. State machine (per check-in)
```
due ─► level?
  steady ─► pickTopic(≠ last topic, ≠ the one before if possible)
            calibrating? only route/chai/home/cargo (comparable 1–2 word baselines)
            attention: echo needs a next stop; recall needs a passed stop ≤ 40 km back; otherwise skip
         ─► ask ─► [unchanged ladder: 8 s louder re-ask → 16 s alarm → 46 s SMS]
         ─► reply ─► score latency/pace/loudness vs baseline (unchanged) ─► ack
  amber  ─► 1st amber check-in: amberIntro + amberDhaba (unchanged); later: amber bank, alternating with amberDhaba
  red    ─► unchanged (redWarning + redDhaba, loud, alarm if not steady)
```
Within a type, the questions are used without repeats until the type is exhausted.

## 4. Signals per type
- **Every type gives the same three signals:** latency to the first word, pace (words/s and syllable peaks), and loudness vs the cab floor, all compared with his own baseline. The scoring code does not change.
- **The baseline comes only from the 1–2 word types** (route, chai, home, cargo), so later short replies compare like with like.
- **attention:** we also check whether the reply contains the stop's name (fuzzy, any script). The result goes into the log and the check row ("named the stop ✓/✗"). It is **logged only and never scored**. A wrong name is a weak cue, and STT on proper nouns is noisy.
- **amber:** a "haan/yes" to the amber question goes through the existing `saysNotOk` path, which offers a confirmed break.

## 5. Risk-adaptive pacing (no timing changes in lib/schedule.js)
| Level | Interval | Question |
|---|---|---|
| steady | 15 min (10 min from 1–5 am) | a light topic |
| amber | 5 min (already) | shorter: a 1-word amber question or the dhaba nudge, and alertness words allowed |
| red | unchanged | loud red line plus the next dhaba, then the alarm |

## 6. Demo (2 minutes, `?demo=1`)
The demo forces this topic order: calibration 1 = **route** ("Which town comes up next?"), calibration 2 = **chai**, first scored check-in = **attention.echo** (says the next dhaba from stops.json, and the driver says the name back). That makes 3 visibly different topics before amber. Then **Try it → Slow reply** gives amber (amberIntro + the dhaba nudge, the first sleep word of the demo), then **Silence** runs the re-ask → alarm → SMS preview, and "band karo" ends the alarm by voice. Finally "trip khatam" + "haan" ends the trip by voice. The Try-it tip says: "Answer in 1–3 words. Watch the topic change each time."

## 7. Tara, the companion (persona)
- **Who she is.** Tara (तारा / ਤਾਰਾ / தாரா) is a warm, respectful road companion, calm and a little playful, never flirtatious or preachy. All the lines above are written in her voice.
- **She introduces herself once per trip.** `taraIntro` ("Main Tara, aaj raat aapke saath hoon.") is said at trip start and never again on resume.
- **She remembers 3 slots, and only these 3.** His name comes from setup. The other 3 are captured from exact answers:
  - `home`: the reply to "Which town is home?"
  - `chai`: the reply to "Chai or coffee tonight?"
  - `music`: the reply to "Whose songs are on tonight?"
- **Capture rules.** A slot is captured only if the reply is 1–3 words, ≤ 24 characters, letters only, and no command or sleep words. Anything unclear is never echoed.
- **Where the memory lives.** It is stored in localStorage `jr.tara`, with every read and write wrapped in try/catch, on this phone only. The consent says so in one short spoken line (`memoryConsent`).
- **How she uses it.** A `memory` type joins the rotation only when its slot is filled, e.g. "{name} bhai, how are things back in {home}?" or "{chai} at the next stop too?". When a slot is empty, she uses the generic types.
- **At amber and red** she is firmer: amber lines name the feeling directly, and red is unchanged. There are no memory callbacks at amber or red.
- **The persona never delays escalation.** Persona text is only ever said before the question or as the ack. The 8 s, 16 s and 46 s ladder counts from the end of the question, as today.

## 8. Not changing
The schedule timings, the ladder, alarm and SMS, intent guardrails (band karo, help/heart attack, laughter, noise, dead zone) and scoring weights stay as they are.

## Appendix: question bank (source of truth: public/lines.json `questions`)

### hi
- **route:** अगला शहर कौन सा आएगा, भाई? / इस बार माल कहाँ उतारना है? / कितने बजे तक पहुँचोगे, अंदाज़ा? / माल कहाँ से भरा? / अगला टोल कितना दूर है? / अभी कौन सा हाईवे चल रहा है? / आज रात कहाँ रुकोगे? / अभी कौन से राज्य में हैं? / और कितने घंटे का रास्ता है? / अगला बड़ा शहर, नाम क्या है?
- **chai:** अगली चाय कहाँ पियोगे, भाई? / आखिरी बार क्या खाया? / आज चाय या कॉफ़ी? / इधर पराठे किस ढाबे के बढ़िया हैं? / अगले ढाबे पे दाल या पनीर? / आज रात कितनी चाय हो गई? / कड़क चाय या हल्की? / इधर रोटी किस ढाबे की बढ़िया है? / अगले ढाबे पे क्या मँगाओगे? / आखिरी बार खाना कहाँ खाया?
- **home:** घर पे आखिरी बार फ़ोन कब किया? / घर फ़ोन करो तो पहले कौन उठाता है? / घर पे कौन राह देख रहा है? / बच्चे आजकल क्या कर रहे हैं? / घर किस शहर में है, भाई? / अगली बार घर कब जाओगे? / इस बार घर क्या लेके जाओगे? / आज घर पे क्या बना होगा? / अगली चाय पे किसको फ़ोन करोगे? / घर पहुँचके पहले क्या खाओगे?
- **cargo:** आज पीछे क्या माल भरा है? / कितने टन लदा है? / इस बार किसका माल है? / वापसी में क्या भरोगे? / पेटी में है या खुला माल? / गाड़ी कितने चक्के की है? / ये गाड़ी किस कंपनी की है? / पिछले ट्रिप में क्या माल था? / आज माल भारी है या हल्का? / ये ट्रिप कितने दिन का है?
- **music:** केबिन में अभी क्या बज रहा है? / आज किसके गाने चल रहे हैं? / रेडियो या अपने गाने? / अगला गाना कौन सा लगाओगे? / आज पुराने गाने या नए? / किस सिंगर का गाना कभी नहीं बदलते? / आखिरी गाना कौन सा लगाया? / पंजाबी, भोजपुरी या हिंदी, क्या चल रहा है? / आज कौन सा फ़िल्मी गाना दिमाग में घूम रहा है? / आवाज़ बढ़ाओगे या कम?
- **road:** आगे रोड कैसा है, भाई? / अभी ट्रैफ़िक कितना है? / आज धुंध है कहीं? / बाहर मौसम कैसा है? / आज रोड पे ट्रक बहुत हैं? / अभी तक कोई डायवर्ज़न मिला? / इधर रोड चिकना है या गड्ढे? / बाहर ठंड है या गरमी? / आज कहीं पुलिस चेकिंग मिली? / अभी कौन सी लेन में हो?
- **attention.echo:** अगला ढाबा {stop} है। नाम एक बार बोलके सुनाओ। / {km} किलोमीटर आगे {stop} है। नाम एक बार बोलो। / आगे आ रहा है {stop}। नाम दोहराओ, भाई। / अगला चाय का अड्डा {stop} है। बोलके सुनाओ। / {stop} तक {km} किलोमीटर। नाम क्या बताया?
- **attention.recall:** अभी कौन सा अड्डा निकला? / जो अड्डा अभी पीछे छूटा, उसका नाम? / अभी जो जगह पार की, नाम बताओ। / रोड पे पिछला अड्डा कौन सा था? / अभी एक अड्डा निकला। उसका नाम?
- **amber:** आँखें भारी हो रही हैं, भाई? सीधा बताओ। / नींद आ रही है? बस बोल दो। / आखिरी चाय कब पी थी? / शीशा नीचे करके थोड़ी ठंडी हवा लोगे? / आज उबासी बहुत आ रही है? / कितने घंटे से स्टेयरिंग पे हो? / अगले अड्डे पे मुँह पे पानी मारोगे? / फ़ोन पे अभी टाइम क्या हुआ? / नींद है या ठीक? एक शब्द में। / अगले ढाबे पे बीस मिनट आराम करोगे?

### en
- **route:** Which town comes up next, bhai? / Where are you unloading this time? / What time will you reach, roughly? / Which city did you load from? / How far is the next toll? / Which highway are we on now? / Where will you halt tonight? / Which state are we in now? / How many hours more to go? / Next big town, what's it called?
- **chai:** Where's the next chai, bhai? / What did you eat last? / Chai or coffee tonight? / Which dhaba here makes the best parathas? / Dal or paneer at the next stop? / How many chais so far tonight? / Strong chai or light? / Which dhaba here has the best roti? / What will you order at the next dhaba? / Where did you eat last?
- **home:** When did you last call home? / Who picks up first when you call home? / Who's waiting for you at home? / What are the kids up to these days? / Which town is home, bhai? / When are you home next? / What are you taking home this trip? / What's cooking at home tonight? / Who will you call at the next chai? / What will you eat first at home?
- **cargo:** What's loaded in the back today? / How many tonnes on board? / Whose load is it this time? / What will you load on the way back? / Boxes or loose, how's the load packed? / How many wheels on your truck? / Which company's truck is this? / What did you carry last trip? / Heavy load tonight or light? / How many days is this trip?
- **music:** What's playing in the cabin now? / Whose songs are on tonight? / Radio or your own songs? / Which song should come on next? / Old songs or new tonight? / Which singer do you never skip? / What song did you play last? / Punjabi, Bhojpuri or Hindi, what's on? / Which film song is stuck in your head? / Volume up or down right now?
- **road:** How's the road ahead, bhai? / How much traffic right now? / Any fog tonight? / How's the weather out there? / Lots of trucks out tonight? / Any diversions so far? / Smooth road here or bumpy? / Cold outside or warm? / Any police checks tonight? / Which lane are you in now?
- **attention.echo:** Next dhaba is {stop}. Say the name back to me. / {stop} is {km} kilometres ahead. Say the name once. / Coming up: {stop}. Repeat the name, bhai. / Next chai stop is {stop}. Say it back. / {km} kilometres to {stop}. What's the name again?
- **attention.recall:** Which stop did we just pass? / The last stop we passed, what was it called? / Name the place we just crossed. / What was the last stop on the road called? / We just went past a stop. Its name?
- **amber:** Eyes getting heavy, bhai? Tell me straight. / Feeling sleepy? Just say it. / How long since your last chai? / Window down for some cold air? / Yawning a lot tonight? / How many hours at the wheel now? / Splash of water at the next stop? / What's the time on your phone? / Sleepy or fine? One word. / Twenty minutes' rest at the next dhaba?

### pa
- **route:** ਅਗਲਾ ਸ਼ਹਿਰ ਕਿਹੜਾ ਆਊ, ਵੀਰੇ? / ਐਤਕੀਂ ਮਾਲ ਕਿੱਥੇ ਲਾਹੁਣਾ? / ਕਿੰਨੇ ਵਜੇ ਤੱਕ ਪਹੁੰਚੋਗੇ, ਅੰਦਾਜ਼ਾ? / ਮਾਲ ਕਿੱਥੋਂ ਭਰਿਆ? / ਅਗਲਾ ਟੋਲ ਕਿੰਨੀ ਦੂਰ ਆ? / ਹੁਣ ਕਿਹੜਾ ਹਾਈਵੇ ਚੱਲ ਰਿਹਾ? / ਅੱਜ ਰਾਤ ਕਿੱਥੇ ਰੁਕੋਗੇ? / ਹੁਣ ਕਿਹੜੇ ਸੂਬੇ ਵਿੱਚ ਆਂ? / ਹੋਰ ਕਿੰਨੇ ਘੰਟੇ ਦਾ ਰਾਹ ਆ? / ਅਗਲਾ ਵੱਡਾ ਸ਼ਹਿਰ, ਨਾਂ ਕੀ ਆ?
- **chai:** ਅਗਲੀ ਚਾਹ ਕਿੱਥੇ ਪੀਓਗੇ, ਵੀਰੇ? / ਆਖ਼ਰੀ ਵਾਰ ਕੀ ਖਾਧਾ? / ਅੱਜ ਚਾਹ ਕਿ ਕੌਫ਼ੀ? / ਏਥੇ ਪਰੌਂਠੇ ਕਿਹੜੇ ਢਾਬੇ ਦੇ ਵਧੀਆ ਨੇ? / ਅਗਲੇ ਢਾਬੇ ਤੇ ਦਾਲ ਕਿ ਪਨੀਰ? / ਅੱਜ ਰਾਤ ਕਿੰਨੀਆਂ ਚਾਹਾਂ ਹੋ ਗਈਆਂ? / ਕੜਕ ਚਾਹ ਕਿ ਹਲਕੀ? / ਏਥੇ ਰੋਟੀ ਕਿਹੜੇ ਢਾਬੇ ਦੀ ਵਧੀਆ ਆ? / ਅਗਲੇ ਢਾਬੇ ਤੇ ਕੀ ਮੰਗਾਓਗੇ? / ਆਖ਼ਰੀ ਵਾਰ ਰੋਟੀ ਕਿੱਥੇ ਖਾਧੀ?
- **home:** ਘਰ ਆਖ਼ਰੀ ਵਾਰ ਫ਼ੋਨ ਕਦੋਂ ਕੀਤਾ? / ਘਰ ਫ਼ੋਨ ਕਰੋ ਤਾਂ ਪਹਿਲਾਂ ਕੌਣ ਚੁੱਕਦਾ? / ਘਰ ਕੌਣ ਉਡੀਕ ਰਿਹਾ? / ਨਿਆਣੇ ਅੱਜਕੱਲ੍ਹ ਕੀ ਕਰਦੇ ਨੇ? / ਘਰ ਕਿਹੜੇ ਸ਼ਹਿਰ ਆ, ਵੀਰੇ? / ਅਗਲੀ ਵਾਰ ਘਰ ਕਦੋਂ ਜਾਓਗੇ? / ਐਤਕੀਂ ਘਰ ਕੀ ਲੈ ਕੇ ਜਾਓਗੇ? / ਅੱਜ ਘਰ ਕੀ ਬਣਿਆ ਹੋਊ? / ਅਗਲੀ ਚਾਹ ਤੇ ਕਿਹਨੂੰ ਫ਼ੋਨ ਕਰੋਗੇ? / ਘਰ ਜਾ ਕੇ ਪਹਿਲਾਂ ਕੀ ਖਾਓਗੇ?
- **cargo:** ਅੱਜ ਪਿੱਛੇ ਕੀ ਮਾਲ ਭਰਿਆ? / ਕਿੰਨੇ ਟਨ ਲੱਦਿਆ ਹੋਇਆ? / ਐਤਕੀਂ ਕਿਹਦਾ ਮਾਲ ਆ? / ਵਾਪਸੀ ਤੇ ਕੀ ਭਰੋਗੇ? / ਪੇਟੀਆਂ ਵਿੱਚ ਆ ਕਿ ਖੁੱਲ੍ਹਾ ਮਾਲ? / ਗੱਡੀ ਕਿੰਨੇ ਟਾਇਰਾਂ ਦੀ ਆ? / ਇਹ ਗੱਡੀ ਕਿਹੜੀ ਕੰਪਨੀ ਦੀ ਆ? / ਪਿਛਲੇ ਗੇੜੇ ਕੀ ਮਾਲ ਸੀ? / ਅੱਜ ਮਾਲ ਭਾਰਾ ਕਿ ਹਲਕਾ? / ਇਹ ਗੇੜਾ ਕਿੰਨੇ ਦਿਨਾਂ ਦਾ ਆ?
- **music:** ਕੈਬਿਨ ਵਿੱਚ ਹੁਣ ਕੀ ਵੱਜ ਰਿਹਾ? / ਅੱਜ ਕਿਹਦੇ ਗੀਤ ਚੱਲ ਰਹੇ ਨੇ? / ਰੇਡੀਓ ਕਿ ਆਪਣੇ ਗੀਤ? / ਅਗਲਾ ਗੀਤ ਕਿਹੜਾ ਲਾਓਗੇ? / ਅੱਜ ਪੁਰਾਣੇ ਗੀਤ ਕਿ ਨਵੇਂ? / ਕਿਹੜੇ ਗਾਇਕ ਦਾ ਗੀਤ ਕਦੇ ਨਹੀਂ ਬਦਲਦੇ? / ਆਖ਼ਰੀ ਗੀਤ ਕਿਹੜਾ ਲਾਇਆ? / ਪੰਜਾਬੀ, ਹਿੰਦੀ ਕਿ ਹੋਰ, ਕੀ ਚੱਲ ਰਿਹਾ? / ਅੱਜ ਕਿਹੜਾ ਗੀਤ ਦਿਮਾਗ਼ ਵਿੱਚ ਘੁੰਮ ਰਿਹਾ? / ਆਵਾਜ਼ ਵਧਾਓਗੇ ਕਿ ਘਟਾਓਗੇ?
- **road:** ਅੱਗੇ ਸੜਕ ਕਿਵੇਂ ਦੀ ਆ, ਵੀਰੇ? / ਹੁਣ ਟ੍ਰੈਫ਼ਿਕ ਕਿੰਨਾ ਕੁ ਆ? / ਅੱਜ ਕਿਤੇ ਧੁੰਦ ਆ? / ਬਾਹਰ ਮੌਸਮ ਕਿਵੇਂ ਦਾ ਆ? / ਅੱਜ ਸੜਕ ਤੇ ਟਰੱਕ ਬਹੁਤੇ ਨੇ? / ਹੁਣ ਤੱਕ ਕੋਈ ਡਾਇਵਰਜ਼ਨ ਮਿਲਿਆ? / ਏਥੇ ਸੜਕ ਪੱਧਰੀ ਆ ਕਿ ਟੋਏ? / ਬਾਹਰ ਠੰਢ ਆ ਕਿ ਗਰਮੀ? / ਅੱਜ ਕਿਤੇ ਪੁਲਿਸ ਨਾਕਾ ਮਿਲਿਆ? / ਹੁਣ ਕਿਹੜੀ ਲੇਨ ਵਿੱਚ ਹੋ?
- **attention.echo:** ਅਗਲਾ ਢਾਬਾ {stop} ਆ। ਨਾਂ ਇੱਕ ਵਾਰ ਬੋਲ ਕੇ ਸੁਣਾਓ। / {km} ਕਿਲੋਮੀਟਰ ਅੱਗੇ {stop} ਆ। ਨਾਂ ਇੱਕ ਵਾਰ ਬੋਲੋ। / ਅੱਗੇ ਆ ਰਿਹਾ {stop}। ਨਾਂ ਦੁਹਰਾਓ, ਵੀਰੇ। / ਅਗਲਾ ਚਾਹ ਦਾ ਅੱਡਾ {stop} ਆ। ਬੋਲ ਕੇ ਸੁਣਾਓ। / {stop} ਤੱਕ {km} ਕਿਲੋਮੀਟਰ। ਨਾਂ ਕੀ ਦੱਸਿਆ?
- **attention.recall:** ਹੁਣੇ ਕਿਹੜਾ ਅੱਡਾ ਲੰਘਿਆ? / ਜਿਹੜਾ ਅੱਡਾ ਹੁਣੇ ਪਿੱਛੇ ਰਹਿ ਗਿਆ, ਉਹਦਾ ਨਾਂ? / ਹੁਣੇ ਜਿਹੜੀ ਥਾਂ ਲੰਘੀ, ਨਾਂ ਦੱਸੋ। / ਸੜਕ ਤੇ ਪਿਛਲਾ ਅੱਡਾ ਕਿਹੜਾ ਸੀ? / ਹੁਣੇ ਇੱਕ ਅੱਡਾ ਲੰਘਿਆ। ਉਹਦਾ ਨਾਂ?
- **amber:** ਅੱਖਾਂ ਭਾਰੀ ਹੋ ਰਹੀਆਂ, ਵੀਰੇ? ਸਿੱਧਾ ਦੱਸੋ। / ਨੀਂਦ ਆ ਰਹੀ ਆ? ਬੱਸ ਬੋਲ ਦਿਓ। / ਆਖ਼ਰੀ ਚਾਹ ਕਦੋਂ ਪੀਤੀ ਸੀ? / ਸ਼ੀਸ਼ਾ ਥੱਲੇ ਕਰ ਕੇ ਠੰਢੀ ਹਵਾ ਲਓਗੇ? / ਅੱਜ ਉਬਾਸੀਆਂ ਬਹੁਤ ਆ ਰਹੀਆਂ? / ਕਿੰਨੇ ਘੰਟਿਆਂ ਤੋਂ ਸਟੇਰਿੰਗ ਤੇ ਹੋ? / ਅਗਲੇ ਅੱਡੇ ਤੇ ਮੂੰਹ ਤੇ ਪਾਣੀ ਮਾਰੋਗੇ? / ਫ਼ੋਨ ਤੇ ਹੁਣ ਟਾਈਮ ਕੀ ਹੋਇਆ? / ਨੀਂਦ ਆ ਕਿ ਠੀਕ? ਇੱਕ ਸ਼ਬਦ ਵਿੱਚ। / ਅਗਲੇ ਢਾਬੇ ਤੇ ਵੀਹ ਮਿੰਟ ਆਰਾਮ ਕਰੋਗੇ?

### ta
- **route:** அடுத்து எந்த ஊரு வரும், அண்ணா? / இந்த தடவை லோடு எங்க இறக்கணும்? / எத்தனை மணிக்கு போய் சேருவீங்க? / லோடு எங்க ஏத்துனீங்க? / அடுத்த டோல் எவ்வளவு தூரம்? / இப்போ எந்த ஹைவேல போறோம்? / இன்னைக்கு ராத்திரி எங்க நிறுத்துவீங்க? / இப்போ எந்த ஸ்டேட்ல இருக்கோம்? / இன்னும் எத்தனை மணி நேரம் போகணும்? / அடுத்த பெரிய ஊரு, பேரு என்ன?
- **chai:** அடுத்த டீ எங்க, அண்ணா? / கடைசியா என்ன சாப்பிட்டீங்க? / இன்னைக்கு டீயா காபியா? / இங்க எந்த தாபால பரோட்டா நல்லா இருக்கும்? / அடுத்த கடைல பருப்பா பனீரா? / இன்னைக்கு ராத்திரி எத்தனை டீ ஆச்சு? / ஸ்ட்ராங் டீயா லைட்டா? / இங்க சப்பாத்தி எந்த கடைல நல்லா இருக்கும்? / அடுத்த தாபால என்ன ஆர்டர் பண்ணுவீங்க? / கடைசியா எங்க சாப்பிட்டீங்க?
- **home:** வீட்டுக்கு கடைசியா எப்போ போன் பண்ணீங்க? / வீட்டுக்கு போன் பண்ணா முதல்ல யாரு எடுப்பாங்க? / வீட்டுல யாரு காத்திருக்காங்க? / பசங்க இப்போ என்ன பண்றாங்க? / சொந்த ஊரு எது, அண்ணா? / அடுத்து வீட்டுக்கு எப்போ போவீங்க? / இந்த தடவை வீட்டுக்கு என்ன வாங்கிட்டு போவீங்க? / இன்னைக்கு வீட்டுல என்ன சமையல் இருக்கும்? / அடுத்த டீக்கு யாருக்கு போன் பண்ணுவீங்க? / வீட்டுக்கு போனதும் முதல்ல என்ன சாப்பிடுவீங்க?
- **cargo:** இன்னைக்கு பின்னாடி என்ன லோடு? / எத்தனை டன் ஏத்திருக்கீங்க? / இந்த தடவை யாரோட லோடு? / திரும்பி வரும்போது என்ன ஏத்துவீங்க? / பெட்டியா இல்ல லூஸ் லோடா? / வண்டி எத்தனை சக்கரம்? / இந்த வண்டி எந்த கம்பெனியோடது? / போன ட்ரிப்ல என்ன லோடு? / இன்னைக்கு லோடு கனமா லேசா? / இந்த ட்ரிப் எத்தனை நாள்?
- **music:** கேபின்ல இப்போ என்ன பாட்டு ஓடுது? / இன்னைக்கு யாரோட பாட்டு கேக்குறீங்க? / ரேடியோவா உங்க பாட்டா? / அடுத்து எந்த பாட்டு போடுவீங்க? / இன்னைக்கு பழைய பாட்டா புது பாட்டா? / எந்த பாடகர் பாட்ட மட்டும் ஸ்கிப் பண்ணவே மாட்டீங்க? / கடைசியா எந்த பாட்டு போட்டீங்க? / இளையராஜாவா ரஹ்மானா, இப்போ என்ன ஓடுது? / இன்னைக்கு எந்த சினிமா பாட்டு மனசுல ஓடுது? / சவுண்ட் ஏத்துவீங்களா குறைப்பீங்களா?
- **road:** முன்னாடி ரோடு எப்படி இருக்கு, அண்ணா? / இப்போ டிராபிக் எவ்வளவு? / இன்னைக்கு எங்கயாவது பனி மூட்டம் இருக்கா? / வெளிய வானிலை எப்படி? / இன்னைக்கு ரோட்டுல லாரி நிறையா? / இதுவரைக்கும் ஏதாவது டைவர்ஷன் வந்துச்சா? / இங்க ரோடு சீரா இல்ல குண்டும் குழியுமா? / வெளிய குளிரா சூடா? / இன்னைக்கு எங்கயாவது போலீஸ் செக்கிங் இருந்துச்சா? / இப்போ எந்த லேன்ல போறீங்க?
- **attention.echo:** அடுத்த தாபா {stop}. பேர ஒரு தடவை சொல்லுங்க. / இன்னும் {km} கிலோமீட்டர்ல {stop}. பேர ஒரு தடவை சொல்லுங்க. / முன்னாடி வருது {stop}. பேர திருப்பி சொல்லுங்க, அண்ணா. / அடுத்த டீ கடை {stop}. திருப்பி சொல்லுங்க. / {stop} வரைக்கும் {km} கிலோமீட்டர். பேரு என்ன சொன்னேன்?
- **attention.recall:** இப்போ எந்த நிறுத்தத்த தாண்டினோம்? / இப்போ பின்னாடி போன கடை பேரு என்ன? / இப்போ தாண்டின இடத்தோட பேரு சொல்லுங்க. / ரோட்டுல கடைசியா வந்த கடை எது? / இப்போ ஒரு கடைய தாண்டினோம். அதோட பேரு?
- **amber:** கண்ணு கனமா இருக்கா, அண்ணா? நேரா சொல்லுங்க. / தூக்கம் வருதா? சொல்லிடுங்க. / கடைசியா எப்போ டீ குடிச்சீங்க? / ஜன்னல இறக்கி கொஞ்சம் குளிர் காத்து வாங்குறீங்களா? / இன்னைக்கு கொட்டாவி நிறைய வருதா? / எத்தனை மணி நேரமா ஸ்டீயரிங்ல இருக்கீங்க? / அடுத்த கடைல முகத்துல தண்ணி அடிச்சுக்குவீங்களா? / போன்ல இப்போ டைம் என்ன? / தூக்கமா நல்லாவா? ஒரே வார்த்தைல. / அடுத்த தாபால இருபது நிமிஷம் ஓய்வு எடுப்பீங்களா?

### memory callbacks
- **hi memory.home:** {name} भाई, {home} में सब कैसा है? / इस मौसम में {home} में क्या खास बनता है? / {home} में पहले किसको फ़ोन करोगे?
- **hi memory.chai:** आपने {chai} बोला था। एक और हो जाए? / अगले अड्डे पे भी {chai}? / आज रात कितनी बार {chai} हो गई?
- **hi memory.music:** अभी भी {music} चल रहा है? / {music} का अगला गाना कौन सा? / आज {music} ही, या अब कुछ और?
- **en memory.home:** {name} bhai, how are things back in {home}? / Anything special to eat in {home} this season? / Who will you call first in {home}?
- **en memory.chai:** You said {chai} earlier. Time for one more? / {chai} at the next stop too, bhai? / How many {chai} is that tonight, bhai?
- **en memory.music:** Still on {music}, bhai? / Which {music} song is next? / {music} tonight, or something else now?
- **pa memory.home:** {name} ਵੀਰੇ, {home} ਵਿੱਚ ਸਭ ਕਿਵੇਂ ਆ? / ਇਸ ਮੌਸਮ {home} ਵਿੱਚ ਕੀ ਖ਼ਾਸ ਬਣਦਾ? / {home} ਵਿੱਚ ਪਹਿਲਾਂ ਕਿਹਨੂੰ ਫ਼ੋਨ ਕਰੋਗੇ?
- **pa memory.chai:** ਤੁਸੀਂ {chai} ਕਿਹਾ ਸੀ। ਇੱਕ ਹੋਰ ਹੋ ਜਾਏ? / ਅਗਲੇ ਅੱਡੇ ਤੇ ਵੀ {chai}? / ਅੱਜ ਰਾਤ ਕਿੰਨੀ ਵਾਰ {chai} ਹੋ ਗਈ?
- **pa memory.music:** ਹਾਲੇ ਵੀ {music} ਚੱਲ ਰਿਹਾ? / {music} ਦਾ ਅਗਲਾ ਗੀਤ ਕਿਹੜਾ? / ਅੱਜ {music} ਹੀ, ਕਿ ਹੁਣ ਕੁਝ ਹੋਰ?
- **ta memory.home:** {name} அண்ணா, {home}ல எல்லாம் எப்படி இருக்கு? / இந்த சீசன்ல {home}ல என்ன ஸ்பெஷல்? / {home}ல முதல்ல யாருக்கு போன் பண்ணுவீங்க?
- **ta memory.chai:** முன்னாடி {chai}ன்னு சொன்னீங்க. இன்னொன்னு போடலாமா? / அடுத்த கடைலயும் {chai}தானா? / இன்னைக்கு ராத்திரி எத்தனை {chai} ஆச்சு?
- **ta memory.music:** இன்னும் {music}தான் ஓடுதா? / {music}ல அடுத்த பாட்டு எது? / இன்னைக்கு {music}தானா, இல்ல வேற ஏதாவது?
