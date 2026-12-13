# Jaagte Raho: mentor playbook

Printable copy of the mentor card (live at `/mentor.html`, linked from the Check-ins / Details panel as "Mentor card: what to try").
Mentors get about 3 minutes, off script. Scoring: 20% live reliability, 50% build depth.

**Live:** https://jaagte-raho-mu.vercel.app (use Chrome). It opens in Hindi; the **EN** menu in the top bar switches to English.

> Prototype; not yet tested with drivers; SMS is off on this public link.

## The 60-second path

1. **Open the demo** and allow the microphone.
2. Tap **डेमो खाते से लॉगिन करो** (*demo khaate se login karo*, "Log in with demo account"; **Log in with demo account** in English). The demo number fills in and it signs in as Ramesh.
3. Tap **2 मिनट में देखो कैसे चलता है** ("Watch the 2-minute demo"). Demo timers turn on and the **DEMO** badge shows.
4. **Answer 2 questions** out loud, in 1–3 words. They set the mentor's own baseline.
5. **Watch the dial.** Every later answer is scored against that baseline, with the reason shown under it.

## Things to try, and what you'll see

| Try | What you'll see |
|---|---|
| Stay silent after a question (or tap **Silence** / **चुप्पी** in the demo panel) | **8 s:** she asks again, louder and simpler. **16 s:** rising alarm and "Stop at the next dhaba or petrol pump and sleep for twenty minutes." **30 s:** an SMS preview card ("Demo: on a real trip, this SMS would go to Ramesh's contact"). Times count from the end of her question; on a real trip the SMS step is at 46 s. |
| During the alarm, say **बंद करो** (*band karo*) | The alarm stops: "Okay. Still, stop at the next dhaba. Tell me one thing." (Hindi: ठीक है, पर अगले ढाबे पे रुक जाना।) |
| Laugh during the alarm: **हा हा हा** (*ha ha ha*) | The alarm **keeps going**. A laugh is never read as "yes" or "I'm awake". |
| Open **Tara's ears** (`/?demo=1&ears=1`), tap **Try it: add truck noise** | The dashed cab-noise floor line jumps (−75 to −30 dBFS in our headless run). Speak up and the voice still shows above it ("Voice +N dB above noise"). On a phone the panel is in the **Check-ins** sheet. |
| As an answer, say **चोट लगी है** (*chot lagi hai*, "I'm hurt") | Help path: **Call 112** and **Call Sunita** appear; she asks "should I message your contact now? Yes or no." No SMS without a yes (during the alarm, a help request sends at once). In the demo, 112 is never dialled. |
| Tap **मदद** (*madad*; **Help** in English) | The 112 and contact buttons appear at once. Mid-question, the message question comes right after it ("मदद: इस सवाल के ठीक बाद"). Hidden during the alarm; say मदद there. |
| Say **तारा आवाज़ बदलो** (*Tara awaaz badlo*) or **भाषा बदलो** (*bhasha badlo*) | "ठीक है, ये मेरी दूसरी आवाज़ है।" ("Okay, this is my other voice.") For the language she asks which one; answer "English". Commands are ignored during an alarm. |
| Lock the screen vs take a phone call | **Lock:** check-ins are not paused (an auto-lock must not buy silence); on return, a "Tab was hidden" banner and a check-in straight away. **Call** (the phone takes the mic while the app is on screen): "Call in progress · paused"; new check-ins wait, the mic is re-checked every 3 s, and she asks as soon as it is back. At most 15 minutes; never stops an alarm. |

## Links

- Open the demo: `/?demo=1`
- Open Tara's ears: `/?demo=1&ears=1`
- See the eval: `/eval.html` (how the voice logic was tested; numbers come from `public/tested.json`)

## How each claim was checked (11:37 IST, 13 Dec 2026, master ab471ff + this branch)

Headless Chrome against a local `node server.js` on a random high port, driven over DevTools (typed answers go through the same intent and alarm code as speech; a fake mic for the truck-noise run):

- First visit lands on the Hindi sign-in sheet; demo button text "डेमो खाते से लॉगिन करो"; then "2 मिनट में देखो कैसे चलता है"; DEMO badge on.
- Silence: re-ask at 8.0 s, alarm at 16.0 s, SMS event `demo-off` at 30.3 s after the question ended; preview card text "Demo: on a real trip, this SMS would go to Ramesh's contact: …".
- "ha ha ha" during the alarm: alarm still up. "band karo": alarm cancelled, event heard "band karo", line "Okay. Still, stop at the next dhaba. Tell me one thing."
- "chot lagi hai": `command:help`, confirm "Ramesh ji, should I message your contact now? Yes or no.", panel "Call 112 Call Sunita", 112 has no href in the demo. Help button: same panel.
- "Tara awaaz badlo": voice command, "ठीक है, ये मेरी दूसरी आवाज़ है।". "bhasha badlo": the language question.
- `?ears=1`: "तारा के कान" panel mounted, sheet opened; truck noise: floor −75 → −30 dBFS, "Voice +13 dB above noise" (fake-mic tone).
- Lock / call: from code (`public/lib/callpause.js`, `visibilitychange` in `public/app.js`) and `tests/callpause.test.js`; not run on a phone.

`tests/mentor.test.js` keeps the card honest: each phrase is run through `alarmDecision` / `saysInjury` / `parseVoiceCommand`, each timing against `lib/schedule.js` and `lib/callpause.js`, each quoted label against `lines.json`, every link against `public/`, and no banned words.
