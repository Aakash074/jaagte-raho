# Finale flow spec: "a chat on the road, not a quiz about sleep" (2026-12-13)

*UX judge (independent, 2 rounds): round 1 scored 6/10 (would want it on) and 6/10 (low-tech, no help). Round 2 scored 8/10 and 7/10. The round-2 line fixes have been applied since.*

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
4. **Tara says what he can say.** Her one-time intro ends with the 3 commands and the charger hint: "...Rukna ho to 'chai break' bolna, madad chahiye to 'madad'. Phone charger pe laga rehne do." (The screen wake lock is already on.)
5. **Nothing makes him look at the phone.** No "time on your phone" or "volume" questions.
6. **Every action works by voice:**

| Action | What he says |
|---|---|
| Stop the alarm | "band karo", "theek hoon" or "ruko" (unchanged) |
| Take a break | "chai break" or "rukna hai", then a spoken yes (unchanged) |
| Repeat | "kya?" or "phir se bolo" (unchanged) |
| Help / SMS | "madad" or "help", then a spoken yes (unchanged) |
| On a phone call | **Not built: the decision is with the user.** "phone pe hoon" is not a command, and a test asserts it never pauses, cancels or relaxes amber/red. |
| **End the trip (new)** | "trip khatam", "safar khatam", "ਸਫ਼ਰ ਖ਼ਤਮ", "பயணம் முடிஞ்சது" or "end trip", then a spoken yes. Never available during the alarm. |

## 2. Question types (bank in lines.json → `questions[lang][type]`, full text in the appendix)
| Type | Example (en / hi) | Answer shape | Calibration-eligible |
|---|---|---|---|
| route | "Which town comes up next, bhai?" / "अगला शहर कौन सा आएगा, भाई?" | 1–2 words | yes |
| chai | "Chai or coffee tonight?" / "आज चाय या कॉफ़ी?" | 1–2 words | yes |
| home | "Who picks up first when you call home?" / "घर फ़ोन करो तो पहले कौन उठाता है?" | 1–2 words | yes |
| cargo (trip and truck, never naka-style: no owner, tonnage, company or police) | "Straight home after this drop, or another load?" / "माल पहुँचाके सीधा घर, या अगला लोड?" | 1–2 words | yes |
| music | "Radio or your own songs?" / "रेडियो या अपने गाने?" | 1–3 words | no |
| road | "Any fog tonight?" / "आज धुंध है कहीं?" | 1–3 words | no |
| attention.echo | "Next dhaba is {stop}, {km} kilometres. Stopping there? Say the name to confirm." (a plan, not a quiz) | the name | no |
| attention.recall | "Which stop did we just pass?" (at most once per trip, only after a stop on stops.json has been passed) | the name | no |
| memory | "{name} bhai, how are things back in {hometown}?" (only when the slot is filled) | 1–3 words | no |
| amber | "Feeling sleepy? Just say it." / "नींद आ रही है? बस बोल दो।" | 1 word | n/a (amber/red only) |

Most questions are either-or questions, so he never needs to know facts he can't know (toll distance, lane). Fixed facts are asked once ever: "Which town is home?" is skipped once `hometown` is known. Used questions are remembered across trips on the phone, so night 2 does not start over. Hindi uses *tum + bhai* throughout. Tamil uses kadai/hotel, parotta/saapadu and "rest", not North-Indian food or formal words. There are 10 per type and 5+5 for attention, in hi/en/pa/ta. Every language has the same keys and counts, and lines are plain text with `{stop}` and `{km}`.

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
- **She introduces herself once per trip.** `taraIntro` ("Main Tara hoon, aaj raat poore safar saath hoon." plus the command hint) is said at trip start and never again on resume.
- **She remembers 6 slots** behind one interface, `memory.get(slot)` / `memory.set(slot, value)`. It is backed by `public/memory-client.js`: localStorage first and synchronous, with Mem0 syncing in the background after sign-in. Old `jr.tara` values are migrated once, and `refresh()` runs at app start without being awaited.
  - `name` comes from setup.
  - The other 5 come from exact questions: `hometown` ← "Which town is home?", `chai` ← "Chai or coffee tonight?", `dhaba` ← "Which dhaba here makes the best parathas?", `family` ← "Who picks up first when you call home?", `music` ← "Whose songs are on tonight?"
- **Capture rules.** The reply is stripped of postpositions and possessives (mein/में/se/से/ਵਿੱਚ/ਤੋਂ/ல/la, my/mera/meri/ਮੇਰੀ/என்). Then it must be 1–3 words, ≤ 24 characters and letters only. It must not be a stopword (radio, kuch nahi, pata nahi, haan, nahi, yes, no, don't know…), a command or a sleep word. Anything unclear is never echoed.
- **Consent** says it in one short spoken line (`memoryConsent`): "Tara remembers your name, home town and a few likes on this phone, and in your account if you sign in."
- **How she uses it.** A `memory` type joins the rotation only when its slot is filled, e.g. "{name} bhai, how are things back in {hometown}?" or "{chai} at the next stop too?". When a slot is empty, she uses the generic types.
- **At amber and red** she is firmer: amber lines name the feeling directly, and red is unchanged. There are no memory callbacks at amber or red.
- **The persona never delays escalation.** Persona text is only ever said before the question or as the ack. The 8 s, 16 s and 46 s ladder counts from the end of the question, as today.

## 8. Not changing
The schedule timings, the ladder, alarm and SMS, intent guardrails (band karo, help/heart attack, laughter, noise, dead zone) and scoring weights stay as they are.


**Considered and not done:** a male voice option. The persona is fixed by the product owner. The intro is worded as a road companion ("poore safar saath"), not "aapke saath" alone, so it doesn't read as flirtatious.

## Appendix: question bank (source of truth: public/lines.json `questions`)

### hi
- **route:** अगला शहर कौन सा आएगा, भाई? / इस बार माल कहाँ उतारना है? / सुबह तक पहुँच जाओगे? / माल कहाँ से भरा? / अगला टोल आया या अभी दूर है? / हाईवे खाली है या भरा? / आज रात कहाँ रुकोगे? / आज रास्ता जल्दी कट रहा है? / और कितने घंटे का रास्ता है? / अगला बड़ा शहर, नाम क्या है?
- **chai:** अगली चाय कहाँ पियोगे, भाई? / आखिरी बार क्या खाया? / आज चाय या कॉफ़ी? / इधर पराठे किस ढाबे के बढ़िया हैं? / अगले ढाबे पे दाल या पनीर? / आज रात कितनी चाय हो गई? / कड़क चाय या हल्की? / इधर रोटी किस ढाबे की बढ़िया है? / अगले ढाबे पे क्या मँगाओगे? / आखिरी बार खाना कहाँ खाया?
- **home:** घर पे आखिरी बार फ़ोन कब किया? / घर फ़ोन करो तो पहले कौन उठाता है? / घर पे कौन राह देख रहा है? / घर पे सब ठीक-ठाक? / घर किस शहर में है, भाई? / अगली बार घर कब जाओगे? / इस बार घर क्या लेके जाओगे? / आज घर पे खाने में क्या बना था? / अगली चाय पे किसको फ़ोन करोगे? / घर पहुँचके पहले क्या खाओगे?
- **cargo:** माल पहुँचाके सीधा घर, या अगला लोड? / आज गाड़ी ठीक खिंच रही है? / इस बार लंबा ट्रिप है या छोटा? / वापसी में क्या भरोगे? / ये ट्रिप कितने दिन का है? / आज इंजन की आवाज़ बढ़िया है? / हाईवे पसंद या पहाड़ी रास्ता? / माल सुबह उतरेगा या रात को? / शहर में चलाना पसंद या हाईवे पे? / इस बार माल आसान है या झंझट वाला?
- **music:** केबिन में अभी क्या बज रहा है? / आज किसके गाने चल रहे हैं? / रेडियो या अपने गाने? / अगला गाना कौन सा लगाओगे? / आज पुराने गाने या नए? / किस सिंगर का गाना कभी नहीं बदलते? / आखिरी गाना कौन सा लगाया? / पंजाबी, भोजपुरी या हिंदी, क्या चल रहा है? / आज दर्द भरे गाने या मस्ती वाले? / रात के सफ़र में किसकी आवाज़ सबसे बढ़िया?
- **road:** आगे रोड कैसा है, भाई? / अभी ट्रैफ़िक कितना है? / आज धुंध है कहीं? / बाहर मौसम कैसा है? / आज रोड पे ट्रक बहुत हैं? / अभी तक कोई डायवर्ज़न मिला? / इधर रोड चिकना है या गड्ढे? / बाहर ठंड है या गरमी? / इधर हाईवे पे लाइट है या अँधेरा? / इस टाइम ढाबे खुले मिल रहे हैं?
- **attention.echo:** अगला ढाबा {stop} है, {km} किलोमीटर। वहीं रुकोगे? नाम बोलके पक्का करो। / {km} किलोमीटर में {stop} आएगा। नाम एक बार बोल दो, ताकि पता चले सुन लिया। / आगे {stop} आ रहा है। चाय वहीं? बस नाम बोल दो। / {stop} तक {km} किलोमीटर। नाम बोलो, याद रखूँगी। / अगला अड्डा {stop}। एक बार बोल दो, भाई।
- **attention.recall:** अभी एक अड्डा निकला। नाम देखा? / जो अड्डा अभी पीछे छूटा, उसका नाम याद है? / अभी जो जगह पार की, नाम याद है? / रोड पे पिछला अड्डा कौन सा था? / अभी एक अड्डा निकला। नाम दिखा हो तो बताओ।
- **amber:** आँखें भारी हो रही हैं, भाई? सीधा बताओ। / नींद आ रही है? बस बोल दो। / आखिरी चाय कब पी थी? / शीशा नीचे करके थोड़ी ठंडी हवा लोगे? / आज उबासी बहुत आ रही है? / कितने घंटे से स्टेयरिंग पे हो? / अगले अड्डे पे मुँह पे पानी मारोगे? / अगले ढाबे पे थोड़ी देर गाड़ी लगाओगे? / नींद आ रही है या ठीक हो? एक शब्द में। / अगले ढाबे पे बीस मिनट आराम करोगे?
- **memory.hometown:** {name} भाई, {hometown} में सब कैसा है? / इस मौसम में {hometown} में क्या खास बनता है? / {hometown} में पहले किसको फ़ोन करोगे?
- **memory.chai:** तुमने {chai} बोला था। एक और हो जाए? / अगले अड्डे पे भी {chai}? / आज रात {chai} कितनी बार हो गई?
- **memory.dhaba:** अगला खाना {dhaba} पे, या कहीं नया? / {dhaba} पे क्या मँगाते हो, भाई? / इस बार भी {dhaba} पे रुकोगे?
- **memory.family:** {family} फ़ोन का इंतज़ार कर रहे होंगे? / {family} से आखिरी बार बात कब हुई? / इस बार {family} के लिए कुछ ले जा रहे हो?
- **memory.music:** अभी भी {music} चल रहा है? / {music} का अगला गाना कौन सा? / आज {music} ही, या अब कुछ और?

### en
- **route:** Which town comes up next, bhai? / Where are you unloading this time? / Reaching by morning? / Which city did you load from? / Toll coming up, or still far? / Highway empty or busy? / Where will you halt tonight? / Road going by quickly tonight? / How many hours more to go? / Next big town, what's it called?
- **chai:** Where's the next chai, bhai? / What did you eat last? / Chai or coffee tonight? / Which dhaba here makes the best parathas? / Dal or paneer at the next stop? / How many chais so far tonight? / Strong chai or light? / Which dhaba here has the best roti? / What will you order at the next dhaba? / Where did you eat last?
- **home:** When did you last call home? / Who picks up first when you call home? / Who's waiting for you at home? / Everyone at home doing well? / Which town is home, bhai? / When are you home next? / What are you taking home this trip? / What was cooked at home today? / Who will you call at the next chai? / What will you eat first at home?
- **cargo:** Straight home after this drop, or another load? / Truck pulling well tonight? / Long trip this time or short? / What will you load on the way back? / How many days is this trip? / Engine sounding happy tonight? / Highway or ghat roads, which do you like? / Unloading in the morning or at night? / City driving or highway, which do you like? / Easy load this time, or a tricky one?
- **music:** What's playing in the cabin now? / Whose songs are on tonight? / Radio or your own songs? / Which song should come on next? / Old songs or new tonight? / Which singer do you never skip? / What song did you play last? / Punjabi, Bhojpuri or Hindi, what's on? / Sad songs or happy ones tonight? / Whose voice is best on a night drive?
- **road:** How's the road ahead, bhai? / How much traffic right now? / Any fog tonight? / How's the weather out there? / Lots of trucks out tonight? / Any diversions so far? / Smooth road here or bumpy? / Cold outside or warm? / Lights on the highway here, or a dark stretch? / Dhabas open at this hour?
- **attention.echo:** Next dhaba is {stop}, {km} kilometres. Stopping there? Say the name to confirm. / {stop} comes in {km} kilometres. Say the name once so I know you heard. / Coming up, {stop}. Chai there? Just say the name. / {km} kilometres to {stop}. Say the name, I'll remember it. / Next stop {stop}. Say it once, bhai.
- **attention.recall:** We just passed a stop. Caught the name? / That stop we just passed, what was it called? / The place we just crossed, remember the name? / Last stop on the road, which one was it? / A stop just went by. Its name, if you saw?
- **amber:** Eyes getting heavy, bhai? Tell me straight. / Feeling sleepy? Just say it. / How long since your last chai? / Window down for some cold air? / Yawning a lot tonight? / How many hours at the wheel now? / Splash of water at the next stop? / Pull in at the next dhaba for a bit? / Sleepy, or fine? One word. / Twenty minutes' rest at the next dhaba?
- **memory.hometown:** {name} bhai, how are things back in {hometown}? / Anything special to eat in {hometown} this season? / Who will you call first in {hometown}?
- **memory.chai:** You said {chai} earlier. Time for one more? / {chai} at the next stop too, bhai? / How many cups of {chai} tonight, bhai?
- **memory.dhaba:** {dhaba} for the next meal, or somewhere new? / What do you order at {dhaba}, bhai? / {dhaba} on this run too?
- **memory.family:** {family} will be waiting for your call? / When did you last talk to {family}? / Bringing something for {family} this time?
- **memory.music:** Still on {music}, bhai? / Which {music} song is next? / {music} tonight, or something else now?

### pa
- **route:** ਅਗਲਾ ਸ਼ਹਿਰ ਕਿਹੜਾ ਆਊ, ਵੀਰੇ? / ਐਤਕੀਂ ਮਾਲ ਕਿੱਥੇ ਲਾਹੁਣਾ? / ਸਵੇਰ ਤੱਕ ਪਹੁੰਚ ਜਾਓਗੇ? / ਮਾਲ ਕਿੱਥੋਂ ਭਰਿਆ? / ਅਗਲਾ ਟੋਲ ਆ ਗਿਆ ਕਿ ਹਾਲੇ ਦੂਰ ਆ? / ਹਾਈਵੇ ਖ਼ਾਲੀ ਆ ਕਿ ਭਰਿਆ? / ਅੱਜ ਰਾਤ ਕਿੱਥੇ ਰੁਕੋਗੇ? / ਅੱਜ ਰਾਹ ਛੇਤੀ ਮੁੱਕ ਰਿਹਾ? / ਹੋਰ ਕਿੰਨੇ ਘੰਟੇ ਦਾ ਰਾਹ ਆ? / ਅਗਲਾ ਵੱਡਾ ਸ਼ਹਿਰ, ਨਾਂ ਕੀ ਆ?
- **chai:** ਅਗਲੀ ਚਾਹ ਕਿੱਥੇ ਪੀਓਗੇ, ਵੀਰੇ? / ਆਖ਼ਰੀ ਵਾਰ ਕੀ ਖਾਧਾ? / ਅੱਜ ਚਾਹ ਕਿ ਕੌਫ਼ੀ? / ਏਥੇ ਪਰੌਂਠੇ ਕਿਹੜੇ ਢਾਬੇ ਦੇ ਵਧੀਆ ਨੇ? / ਅਗਲੇ ਢਾਬੇ ਤੇ ਦਾਲ ਕਿ ਪਨੀਰ? / ਅੱਜ ਰਾਤ ਕਿੰਨੀਆਂ ਚਾਹਾਂ ਹੋ ਗਈਆਂ? / ਕੜਕ ਚਾਹ ਕਿ ਹਲਕੀ? / ਏਥੇ ਰੋਟੀ ਕਿਹੜੇ ਢਾਬੇ ਦੀ ਵਧੀਆ ਆ? / ਅਗਲੇ ਢਾਬੇ ਤੇ ਕੀ ਮੰਗਾਓਗੇ? / ਆਖ਼ਰੀ ਵਾਰ ਰੋਟੀ ਕਿੱਥੇ ਖਾਧੀ?
- **home:** ਘਰ ਆਖ਼ਰੀ ਵਾਰ ਫ਼ੋਨ ਕਦੋਂ ਕੀਤਾ? / ਘਰ ਫ਼ੋਨ ਕਰੋ ਤਾਂ ਪਹਿਲਾਂ ਕੌਣ ਚੁੱਕਦਾ? / ਘਰ ਕੌਣ ਉਡੀਕ ਰਿਹਾ? / ਘਰ ਸਭ ਠੀਕ-ਠਾਕ? / ਘਰ ਕਿਹੜੇ ਸ਼ਹਿਰ ਆ, ਵੀਰੇ? / ਅਗਲੀ ਵਾਰ ਘਰ ਕਦੋਂ ਜਾਓਗੇ? / ਐਤਕੀਂ ਘਰ ਕੀ ਲੈ ਕੇ ਜਾਓਗੇ? / ਅੱਜ ਘਰ ਰੋਟੀ ਨਾਲ ਕੀ ਬਣਿਆ ਸੀ? / ਅਗਲੀ ਚਾਹ ਤੇ ਕਿਹਨੂੰ ਫ਼ੋਨ ਕਰੋਗੇ? / ਘਰ ਜਾ ਕੇ ਪਹਿਲਾਂ ਕੀ ਖਾਓਗੇ?
- **cargo:** ਮਾਲ ਲਾਹ ਕੇ ਸਿੱਧਾ ਘਰ, ਕਿ ਅਗਲਾ ਲੋਡ? / ਅੱਜ ਗੱਡੀ ਵਧੀਆ ਖਿੱਚ ਰਹੀ ਆ? / ਐਤਕੀਂ ਗੇੜਾ ਲੰਮਾ ਕਿ ਛੋਟਾ? / ਵਾਪਸੀ ਤੇ ਕੀ ਭਰੋਗੇ? / ਇਹ ਗੇੜਾ ਕਿੰਨੇ ਦਿਨਾਂ ਦਾ ਆ? / ਅੱਜ ਇੰਜਣ ਦੀ ਆਵਾਜ਼ ਵਧੀਆ ਆ? / ਹਾਈਵੇ ਪਸੰਦ ਕਿ ਪਹਾੜੀ ਰਾਹ? / ਮਾਲ ਸਵੇਰੇ ਲੱਥੂ ਕਿ ਰਾਤ ਨੂੰ? / ਸ਼ਹਿਰ ਵਿੱਚ ਚਲਾਉਣਾ ਪਸੰਦ ਕਿ ਹਾਈਵੇ ਤੇ? / ਐਤਕੀਂ ਮਾਲ ਸੌਖਾ ਕਿ ਝੰਜਟ ਵਾਲਾ?
- **music:** ਕੈਬਿਨ ਵਿੱਚ ਹੁਣ ਕੀ ਵੱਜ ਰਿਹਾ? / ਅੱਜ ਕਿਹਦੇ ਗੀਤ ਚੱਲ ਰਹੇ ਨੇ? / ਰੇਡੀਓ ਕਿ ਆਪਣੇ ਗੀਤ? / ਅਗਲਾ ਗੀਤ ਕਿਹੜਾ ਲਾਓਗੇ? / ਅੱਜ ਪੁਰਾਣੇ ਗੀਤ ਕਿ ਨਵੇਂ? / ਕਿਹੜੇ ਗਾਇਕ ਦਾ ਗੀਤ ਕਦੇ ਨਹੀਂ ਬਦਲਦੇ? / ਆਖ਼ਰੀ ਗੀਤ ਕਿਹੜਾ ਲਾਇਆ? / ਪੰਜਾਬੀ, ਹਿੰਦੀ ਕਿ ਹੋਰ, ਕੀ ਚੱਲ ਰਿਹਾ? / ਅੱਜ ਉਦਾਸ ਗੀਤ ਕਿ ਮਸਤੀ ਵਾਲੇ? / ਰਾਤ ਦੇ ਸਫ਼ਰ ਵਿੱਚ ਕਿਹਦੀ ਆਵਾਜ਼ ਸਭ ਤੋਂ ਵਧੀਆ?
- **road:** ਅੱਗੇ ਸੜਕ ਕਿਵੇਂ ਦੀ ਆ, ਵੀਰੇ? / ਹੁਣ ਟ੍ਰੈਫ਼ਿਕ ਕਿੰਨਾ ਕੁ ਆ? / ਅੱਜ ਕਿਤੇ ਧੁੰਦ ਆ? / ਬਾਹਰ ਮੌਸਮ ਕਿਵੇਂ ਦਾ ਆ? / ਅੱਜ ਸੜਕ ਤੇ ਟਰੱਕ ਬਹੁਤੇ ਨੇ? / ਹੁਣ ਤੱਕ ਕੋਈ ਡਾਇਵਰਜ਼ਨ ਮਿਲਿਆ? / ਏਥੇ ਸੜਕ ਪੱਧਰੀ ਆ ਕਿ ਟੋਏ? / ਬਾਹਰ ਠੰਢ ਆ ਕਿ ਗਰਮੀ? / ਏਥੇ ਹਾਈਵੇ ਤੇ ਲਾਈਟਾਂ ਨੇ ਕਿ ਹਨੇਰਾ? / ਇਸ ਵੇਲੇ ਢਾਬੇ ਖੁੱਲ੍ਹੇ ਮਿਲ ਰਹੇ ਨੇ?
- **attention.echo:** ਅਗਲਾ ਢਾਬਾ {stop} ਆ, {km} ਕਿਲੋਮੀਟਰ। ਉੱਥੇ ਰੁਕੋਗੇ? ਨਾਂ ਬੋਲ ਕੇ ਪੱਕਾ ਕਰੋ। / {km} ਕਿਲੋਮੀਟਰ ਵਿੱਚ {stop} ਆਊ। ਨਾਂ ਇੱਕ ਵਾਰ ਬੋਲ ਦਿਓ, ਪਤਾ ਲੱਗੇ ਸੁਣ ਲਿਆ। / ਅੱਗੇ {stop} ਆ ਰਿਹਾ। ਚਾਹ ਉੱਥੇ? ਬੱਸ ਨਾਂ ਬੋਲ ਦਿਓ। / {stop} ਤੱਕ {km} ਕਿਲੋਮੀਟਰ। ਨਾਂ ਬੋਲੋ, ਯਾਦ ਰੱਖਾਂਗੀ। / ਅਗਲਾ ਅੱਡਾ {stop}। ਇੱਕ ਵਾਰ ਬੋਲ ਦਿਓ, ਵੀਰੇ।
- **attention.recall:** ਹੁਣੇ ਇੱਕ ਅੱਡਾ ਲੰਘਿਆ। ਨਾਂ ਵੇਖਿਆ? / ਜਿਹੜਾ ਅੱਡਾ ਹੁਣੇ ਪਿੱਛੇ ਰਹਿ ਗਿਆ, ਉਹਦਾ ਨਾਂ ਯਾਦ ਆ? / ਹੁਣੇ ਜਿਹੜੀ ਥਾਂ ਲੰਘੀ, ਨਾਂ ਯਾਦ ਆ? / ਸੜਕ ਤੇ ਪਿਛਲਾ ਅੱਡਾ ਕਿਹੜਾ ਸੀ? / ਹੁਣੇ ਇੱਕ ਅੱਡਾ ਲੰਘਿਆ। ਨਾਂ ਦਿਸਿਆ ਹੋਵੇ ਤਾਂ ਦੱਸੋ।
- **amber:** ਅੱਖਾਂ ਭਾਰੀ ਹੋ ਰਹੀਆਂ, ਵੀਰੇ? ਸਿੱਧਾ ਦੱਸੋ। / ਨੀਂਦ ਆ ਰਹੀ ਆ? ਬੱਸ ਬੋਲ ਦਿਓ। / ਆਖ਼ਰੀ ਚਾਹ ਕਦੋਂ ਪੀਤੀ ਸੀ? / ਸ਼ੀਸ਼ਾ ਥੱਲੇ ਕਰ ਕੇ ਠੰਢੀ ਹਵਾ ਲਓਗੇ? / ਅੱਜ ਉਬਾਸੀਆਂ ਬਹੁਤ ਆ ਰਹੀਆਂ? / ਕਿੰਨੇ ਘੰਟਿਆਂ ਤੋਂ ਸਟੇਰਿੰਗ ਤੇ ਹੋ? / ਅਗਲੇ ਅੱਡੇ ਤੇ ਮੂੰਹ ਤੇ ਪਾਣੀ ਮਾਰੋਗੇ? / ਅਗਲੇ ਢਾਬੇ ਤੇ ਥੋੜ੍ਹੀ ਦੇਰ ਗੱਡੀ ਲਾਓਗੇ? / ਨੀਂਦ ਆ ਰਹੀ ਆ ਕਿ ਠੀਕ ਹੋ? ਇੱਕ ਸ਼ਬਦ ਵਿੱਚ। / ਅਗਲੇ ਢਾਬੇ ਤੇ ਵੀਹ ਮਿੰਟ ਆਰਾਮ ਕਰੋਗੇ?
- **memory.hometown:** {name} ਵੀਰੇ, {hometown} ਵਿੱਚ ਸਭ ਕਿਵੇਂ ਆ? / ਇਸ ਮੌਸਮ {hometown} ਵਿੱਚ ਕੀ ਖ਼ਾਸ ਬਣਦਾ? / {hometown} ਵਿੱਚ ਪਹਿਲਾਂ ਕਿਹਨੂੰ ਫ਼ੋਨ ਕਰੋਗੇ?
- **memory.chai:** ਤੁਸੀਂ {chai} ਕਿਹਾ ਸੀ। ਇੱਕ ਹੋਰ ਹੋ ਜਾਏ? / ਅਗਲੇ ਅੱਡੇ ਤੇ ਵੀ {chai}? / ਅੱਜ ਰਾਤ {chai} ਕਿੰਨੀ ਵਾਰ ਹੋ ਗਈ?
- **memory.dhaba:** ਅਗਲੀ ਰੋਟੀ {dhaba} ਤੇ, ਕਿ ਕਿਤੇ ਨਵੀਂ ਥਾਂ? / {dhaba} ਤੇ ਕੀ ਮੰਗਾਉਂਦੇ ਹੋ, ਵੀਰੇ? / ਐਤਕੀਂ ਵੀ {dhaba} ਤੇ ਰੁਕੋਗੇ?
- **memory.family:** {family} ਫ਼ੋਨ ਦੀ ਉਡੀਕ ਕਰਦੇ ਹੋਣਗੇ? / {family} ਨਾਲ ਆਖ਼ਰੀ ਵਾਰ ਗੱਲ ਕਦੋਂ ਹੋਈ? / ਐਤਕੀਂ {family} ਲਈ ਕੁਝ ਲੈ ਕੇ ਜਾ ਰਹੇ ਹੋ?
- **memory.music:** ਹਾਲੇ ਵੀ {music} ਚੱਲ ਰਿਹਾ? / {music} ਦਾ ਅਗਲਾ ਗੀਤ ਕਿਹੜਾ? / ਅੱਜ {music} ਹੀ, ਕਿ ਹੁਣ ਕੁਝ ਹੋਰ?

### ta
- **route:** அடுத்து எந்த ஊரு வரும், அண்ணா? / இந்த தடவை லோடு எங்க இறக்கணும்? / காலைக்குள்ள போய் சேந்துருவீங்களா? / லோடு எங்க ஏத்துனீங்க? / அடுத்த டோல் வந்துச்சா, இன்னும் தூரமா? / ஹைவே காலியா இருக்கா கூட்டமா? / இன்னைக்கு ராத்திரி எங்க நிறுத்துவீங்க? / இன்னைக்கு ரோடு சீக்கிரம் போகுதா? / இன்னும் எத்தனை மணி நேரம் போகணும்? / அடுத்த பெரிய ஊரு, பேரு என்ன?
- **chai:** அடுத்த டீ எங்க, அண்ணா? / கடைசியா என்ன சாப்பிட்டீங்க? / இன்னைக்கு டீயா காபியா? / இங்க எந்த கடைல பரோட்டா நல்லா இருக்கும்? / அடுத்த கடைல பரோட்டாவா சாப்பாடா? / இன்னைக்கு ராத்திரி எத்தனை டீ ஆச்சு? / ஸ்ட்ராங் டீயா லைட்டா? / இங்க சப்பாத்தி எந்த கடைல நல்லா இருக்கும்? / அடுத்த கடைல என்ன ஆர்டர் பண்ணுவீங்க? / கடைசியா எங்க சாப்பிட்டீங்க?
- **home:** வீட்டுக்கு கடைசியா எப்போ போன் பண்ணீங்க? / வீட்டுக்கு போன் பண்ணா முதல்ல யாரு எடுப்பாங்க? / வீட்டுல யாரு காத்திருக்காங்க? / வீட்டுல எல்லாரும் நல்லா இருக்காங்களா? / சொந்த ஊரு எது, அண்ணா? / அடுத்து வீட்டுக்கு எப்போ போவீங்க? / இந்த தடவை வீட்டுக்கு என்ன வாங்கிட்டு போவீங்க? / இன்னைக்கு வீட்டுல என்ன சமைச்சாங்க? / அடுத்த டீக்கு யாருக்கு போன் பண்ணுவீங்க? / வீட்டுக்கு போனதும் முதல்ல என்ன சாப்பிடுவீங்க?
- **cargo:** லோடு இறக்கிட்டு நேரா வீட்டுக்கா, இல்ல அடுத்த லோடா? / இன்னைக்கு வண்டி நல்லா இழுக்குதா? / இந்த தடவை ட்ரிப் நீளமா சின்னதா? / திரும்பி வரும்போது என்ன ஏத்துவீங்க? / இந்த ட்ரிப் எத்தனை நாள்? / இன்னைக்கு இன்ஜின் சத்தம் நல்லா இருக்கா? / ஹைவே பிடிக்குமா மலை ரோடா? / லோடு காலைல இறங்குமா ராத்திரியா? / சிட்டில ஓட்டுறது பிடிக்குமா ஹைவேலயா? / இந்த தடவை லோடு ஈஸியா தொல்லையா?
- **music:** கேபின்ல இப்போ என்ன பாட்டு ஓடுது? / இன்னைக்கு யாரோட பாட்டு கேக்குறீங்க? / ரேடியோவா உங்க பாட்டா? / அடுத்து எந்த பாட்டு போடுவீங்க? / இன்னைக்கு பழைய பாட்டா புது பாட்டா? / எந்த பாடகர் பாட்ட மட்டும் ஸ்கிப் பண்ணவே மாட்டீங்க? / கடைசியா எந்த பாட்டு போட்டீங்க? / இளையராஜாவா ரஹ்மானா, இப்போ என்ன ஓடுது? / இன்னைக்கு சோக பாட்டா குத்து பாட்டா? / ராத்திரி டிரைவ்க்கு யாரோட குரல் பெஸ்ட்?
- **road:** முன்னாடி ரோடு எப்படி இருக்கு, அண்ணா? / இப்போ டிராபிக் எவ்வளவு? / இன்னைக்கு எங்கயாவது பனி மூட்டம் இருக்கா? / மழை கிழை ஏதாவது இருக்கா? / இன்னைக்கு ரோட்டுல லாரி நிறையா? / இதுவரைக்கும் ஏதாவது டைவர்ஷன் வந்துச்சா? / இங்க ரோடு சீரா இல்ல குண்டும் குழியுமா? / வெளிய குளிரா சூடா? / இங்க ஹைவேல லைட் இருக்கா இருட்டா? / இந்த நேரத்துல கடைங்க திறந்திருக்கா?
- **attention.echo:** அடுத்த கடை {stop}, {km} கிலோமீட்டர். அங்க நிறுத்துவீங்களா? பேர சொல்லுங்க. / இன்னும் {km} கிலோமீட்டர்ல {stop} வரும். கேட்டீங்கன்னு தெரிய பேர ஒரு தடவை சொல்லுங்க. / முன்னாடி {stop} வருது. டீ அங்கயா? பேர மட்டும் சொல்லுங்க. / {stop} வரைக்கும் {km} கிலோமீட்டர். பேர சொல்லுங்க, ஞாபகம் வச்சுக்கறேன். / அடுத்த கடை {stop}. ஒரு தடவை சொல்லுங்க, அண்ணா.
- **attention.recall:** இப்போ ஒரு கடைய தாண்டினோம். பேரு பாத்தீங்களா? / இப்போ பின்னாடி போன கடை பேரு ஞாபகம் இருக்கா? / இப்போ தாண்டின இடத்தோட பேரு ஞாபகம் இருக்கா? / ரோட்டுல கடைசியா வந்த கடை எது? / இப்போ ஒரு கடை போச்சு. பேரு பாத்திருந்தா சொல்லுங்க.
- **amber:** கண்ணு கனமா இருக்கா, அண்ணா? நேரா சொல்லுங்க. / தூக்கம் வருதா? சொல்லிடுங்க. / கடைசியா எப்போ டீ குடிச்சீங்க? / ஜன்னல இறக்கி கொஞ்சம் குளிர் காத்து வாங்குறீங்களா? / இன்னைக்கு கொட்டாவி நிறைய வருதா? / எத்தனை மணி நேரமா ஸ்டீயரிங்ல இருக்கீங்க? / அடுத்த கடைல முகத்துல தண்ணி அடிச்சுக்குவீங்களா? / அடுத்த கடைல கொஞ்ச நேரம் நிறுத்துவோமா? / தூக்கமா நல்லாவா? ஒரே வார்த்தைல. / அடுத்த கடைல இருபது நிமிஷம் ரெஸ்ட் எடுப்பீங்களா?
- **memory.hometown:** {name} அண்ணா, {hometown}ல எல்லாம் எப்படி இருக்கு? / இந்த சீசன்ல {hometown}ல என்ன ஸ்பெஷல்? / {hometown}ல முதல்ல யாருக்கு போன் பண்ணுவீங்க?
- **memory.chai:** முன்னாடி {chai}ன்னு சொன்னீங்க. இன்னொன்னு போடலாமா? / அடுத்த கடைலயும் {chai}தானா? / இன்னைக்கு ராத்திரி எத்தனை கப் {chai} ஆச்சு?
- **memory.dhaba:** அடுத்த சாப்பாடு {dhaba}லயா, இல்ல புது இடமா? / {dhaba}ல என்ன ஆர்டர் பண்ணுவீங்க, அண்ணா? / இந்த தடவையும் {dhaba}ல நிறுத்துவீங்களா?
- **memory.family:** {family} உங்க போனுக்கு காத்திருப்பாங்களா? / {family} கூட கடைசியா எப்போ பேசினீங்க? / இந்த தடவை {family}க்கு ஏதாவது வாங்கிட்டு போறீங்களா?
- **memory.music:** இன்னும் {music}தான் ஓடுதா? / {music}ல அடுத்த பாட்டு எது? / இன்னைக்கு {music}தானா, இல்ல வேற ஏதாவது?
