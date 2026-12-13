# Jaagte Raho — With you to every stop.

A voice check-in app for solo night truck drivers, in English, Hindi, Punjabi or Tamil. It asks a short question every few minutes. If answers get slower than at the start of the trip, it tells the driver to stop at the next dhaba. If he misses the alarm, it texts his contact. Voice only, no camera.

![Jaagte Raho demo](docs/demo.gif)

**Video:** [youtu.be/FJQoub2fSII](https://youtu.be/FJQoub2fSII) · **Live (Chrome, SMS off):** [jaagte-raho-mu.vercel.app](https://jaagte-raho-mu.vercel.app) · **Theme:** Livelihoods & small business

**Quickstart (one command):** `docker compose up --build`, then open **http://localhost:3000** in **Google Chrome** and tap **2-minute demo**.
No keys or `.env` needed. **Status:** prototype; not yet tested with drivers.

---

**Theme: Livelihoods & small business** · Wispr Voice Bharat, Round 2

Jaagte Raho is **a voice check-in app for solo night drivers**. It talks with a truck driver through the night in English, Hindi, Punjabi or Tamil. When his answers get slower than at the start of the trip, it tells him to stop at the next dhaba. After one tap, everything is by voice.

| Language | Tagline |
|---|---|
| English | With you to every stop. |
| हिन्दी | हर पड़ाव तक, आपके साथ |
| ਪੰਜਾਬੀ | ਹਰ ਪੜਾਅ ਤੱਕ, ਤੁਹਾਡੇ ਨਾਲ |
| தமிழ் | ஒவ்வொரு நிறுத்தத்துக்கும் உங்க கூடவே |

**Who it's for:** long-haul truck drivers who drive alone overnight, for example Nagpur → Hyderabad on NH44. They are 25–55, often more at home in Hindi, Punjabi or Tamil than in English, and drive in a loud cabin. Buses carry two drivers who take turns. Trucks usually carry one, with nobody to talk to or to call for help.

## Run it (3 steps)

1. `docker compose up --build`
2. Open **http://localhost:3000/?demo=1** in **Google Chrome**. Demo timers turn minutes into seconds, and the **2-minute demo** link on the start screen skips setup (Ramesh, Nagpur → Hyderabad). Every reply is processed live by the speech recogniser; nothing is scripted. Plain http://localhost:3000 uses real timers (the 2-minute demo button switches to demo timers for that visit).
3. Pick a language (**English** is preselected; हिन्दी / ਪੰਜਾਬੀ / தமிழ்), tap **Start** and allow the microphone. From then on, just talk.

The language is one setting for the screen, the speech recogniser (en-IN / hi-IN / pa-IN / ta-IN) and the spoken voice. It is remembered across refreshes and can be changed mid-trip from the selector in the top bar; the next line is spoken and heard in the new language.

It starts with no `.env` and no keys (`docker-compose.yml` passes empty values, which mean "not set", and works on any Compose v2). Without keys, SMS shows **"SMS not set up"** and offers call/SMS links instead; the demo shows a preview of the SMS it would send.
Chrome's speech recognition needs an internet connection. Without one, the app shows an offline banner.

Without Docker: `node server.js` (Node 20+, no dependencies). Tests: `npm test`.

## What happens

Examples in English, with the Hindi in brackets.

| Step | He says | The app |
|---|---|---|
| Consent | "yes" ("हाँ") | Says and shows: *voice timing and loudness are measured on this device; your audio goes to the browser's speech service (Google, in Chrome) to be transcribed; if you don't answer an alarm, or you ask for help, an SMS with your name, route and approximate place on the route (estimated from time, not GPS) goes to your contact.* Only an explicit yes counts |
| Name, contact, route | "I am Ramesh", "nine eight seven…", "Nagpur to Hyderabad" | Each answer is shown large and read back with "Is that right?" ("सही है?"). "No" repeats that step |
| Start | "start" / "let's go" ("चलो", "शुरू करो") | Tara introduces herself once ("I'm Tara. I'll ride along the whole way. Say 'chai break' to stop, 'help' for help."), then "Let's go, Ramesh bhai." |
| Calibration | answers 2 short questions ("Which town comes up next?", "Chai or coffee tonight?") | Sets **his own** baseline (latency, words/sec, pauses, loudness) |
| Check-ins | 1–3 words on a new topic each time: the route, the next chai, home, the load, music, the road, or saying the next dhaba's name back | Scores each reply against his baseline and shows the reason and breakdown. Never the same topic twice in a row; no sleep questions while he is steady. Tara remembers a few likes (home town, chai, dhaba, music) on this phone only and brings them up later |
| Amber | answers slowly | Asks sooner, and only now asks how he feels ("Feeling sleepy? Just say it."), taking turns with the next stop: "Apna Dhaba is 9 kilometres ahead. What will you have there with your chai?" |
| Red / no answer | silence | 8 s: repeats louder in simpler words. 16 s: a rising alarm and "Stop at the next dhaba or petrol pump and sleep for twenty minutes" ("अगले ढाबे या पेट्रोल पंप पे गाड़ी लगाओ, बीस मिनट सो लो"). Never the road shoulder. 46 s: SMS to his contact |
| Any time | "take a break" / "I need rest" ("चाय ब्रेक", "आराम करना है"; confirmed by voice) · "I'm fine" / "I'm awake" ("मैं ठीक हूँ"; during the alarm "okay" / "ठीक है" also works) · "help" / "emergency" ("मदद") · "end the trip" ("सफ़र खत्म"; between check-ins, confirmed by voice) | Pauses 20 min · cancels the alarm (whole reply only) and asks a fresh question · asks "message your contact?" then alerts them · ends the trip |

There is also a break reminder every 2 hours, whatever the score.

### 2-minute demo script (`?demo=1`, tap **2-minute demo**)

1. **0:00** Tara introduces herself. Check-in 1 is about the **route** ("Which town comes up next?"). Say a town.
2. **0:15** Check-in 2 is about **chai** ("Chai or coffee tonight?"). Say "chai". The baseline is set.
3. **0:30** Check-in 3 is an **attention task** from the route data ("Next dhaba is Apna Dhaba… Say the name to confirm"). Say the name; the log shows "named the stop". That is three different topics, and no sleep words yet.
4. **0:45** Tap **Try it → Slow reply** and answer. The level goes **amber**: "Your answers are coming a little slow tonight", then the dhaba nudge. This is the first time sleep is mentioned.
5. **1:05** Tap **Silence** and say nothing: the louder re-ask at 8 s, the alarm at 16 s, and the SMS preview at 30 s (demo timing).
6. **1:40** Say "band karo" or "I'm awake" to stop the alarm. Then say "end the trip" and "yes" to end the trip by voice.

## How the score works

Each check-in scores 0–100. It measures **how quickly and fluently he answers compared with his own start-of-trip baseline**, from the two calibration answers.
The browser takes RMS frames from the microphone through a Web Audio `AnalyserNode`. Each signal is a pure function in `public/lib/signals.js` and is unit-tested.

| Signal | Points | How it is measured |
|---|---|---|
| Latency | 30 | From the end of our spoken question to his first voice. Voice is RMS above an **adaptive noise floor**: the 20th percentile of cabin noise before the question, raised above the engine's own peaks when it revs. The onset is the start of the sustained stretch (≥250 ms) that runs straight into the first recognised word. Earlier energy separated by a gap of more than 300 ms, such as a passenger, a horn or an engine burst, is ignored. If no such stretch exists, or it starts more than 1.5 s before the words, the recogniser's own timing is used |
| Pace | 20 | Words per second vs his baseline. Short replies fall back to energy peaks per second |
| Pauses | 15 | Share of the answer spent below the noise threshold, vs his baseline |
| Loudness | 15 | Mean voiced RMS vs his baseline |
| Answered | 20 | A clear reply of 2+ words that shares a word with the question topic. Short, off-topic or low-confidence replies lose points. Needing a re-ask caps this part |

- **Bands:** 75+ = "कोई बदलाव नहीं / no change noticed" (grey-blue). 40–74 = amber. Under 40 = red. A missed answer goes straight to red.
- **Level rules:** from steady, a middle band goes amber and a low band goes red. In amber, a second middle band in a row goes red. Red steps back up one level per good answer.
- **Timers.** **Demo mode** (`?demo=1` or the toggle in the log) turns minutes into seconds and tightens three timers so the whole story fits about 2 minutes (marked below). Real-mode values are unchanged. Every reply is processed live by the speech recogniser.

| Timer | Real mode | Demo mode |
|---|---|---|
| Calibration questions | 2 and 7 min after "start" | right after the start line, back to back |
| Check-in interval | 15 min (10 min from 1–5 am); 5 min at amber/red | 8 s (demo only); 5 s |
| Break reminder (any score, names the next sample stop) | every 2 h | every 120 s |
| "चाय ब्रेक" pause | 20 min | 20 s |
| No answer: louder, simpler re-ask | 8 s after the question | 8 s (same) |
| No answer: missed, red, rising alarm + spoken "अगले ढाबे या पेट्रोल पंप पे गाड़ी लगाओ…" | 16 s | 16 s (same) |
| No answer: SMS to the contact | 46 s (30 s after the alarm) | 30 s (demo only: 14 s after the alarm) |
| Route position (places him on the sample route) | 45 km/h | 15 km/h (demo only, so the sign does not churn) |
| A reply ends after this much silence | 1.5 s | 1.5 s (same) |
- **Trip log:** every check-in records the question, transcript, delay in ms, words/sec, pause %, loudness, score, reason and level. Export it as JSON from the log panel.

### Optional live link (Vercel)

`vercel.json` serves `public/` as static files; `api/config.js` and `api/alert.js` are serverless functions that reuse `alerts.js` (same validation, idempotency and limits as `server.js`). Docker compose is unchanged.

- **SMS is always off on a public deployment.** When `VERCEL` is set and `ALLOW_PUBLIC_SMS` is not, `alerts.js` ignores any Twilio keys and `DEMO_CONTACT`, never calls Twilio, and `/api/alert` answers "SMS not set up". The demo shows its SMS preview card. Do not add Twilio variables to the Vercel project.
- `.vercelignore` keeps `.env`, tests, reviews and `node_modules` out of the upload.
- Works best in Chrome (desktop or Android): the app uses the Web Speech API.

### Limits — please read

- This is a **wake-up aid, not a medical device**. It does not judge whether anyone is fit to drive, and it is **never a substitute for rest**. It can miss a slowdown, and it can raise false alarms in heavy noise.
- **Alarm cancel is strict.** Only a short reply that is entirely "I'm awake" / "I'm fine" (or its Hindi, Punjabi or Tamil equivalent, with filler such as "haan" or "bhai") cancels the alarm. Anything else keeps it going: radio, songs, passengers, and "haan, bas aankh lag gayi thi". Replies such as "I am sleepy" or "नींद आ रही है" also repeat the warning; the app reacts to what was said and does not detect anything from it. The big "I'm awake" button is the manual way out.
- **SMS needs a spoken yes**, except in two cases: the 46 s no-answer timeout, and an explicit help request during the alarm. Between check-ins, a help phrase asks "should I message your contact now? Yes or no" first. A chai break is also confirmed by voice before check-ins pause for 20 minutes, and "neend aa rahi hai" said between check-ins offers one.
- Web Speech recognition sends audio to the browser vendor's speech service, so it needs internet. Timing and loudness are measured on the device.
- Latency on the web is approximate, to about ±200 ms. Noise that runs into his first word with no gap (under 300 ms) can still make an answer look up to that much faster. Browser recognition events and speaker echo add jitter. That is why scores compare him with **himself**, not with a fixed norm.
- "Off-topic" is a light word-overlap heuristic. Pitch is not measured (roadmap).
- There is no speaker check. If a passenger answers a check-in, that answer is scored as the driver's.
- **Command matching:** commands match whole words only, so "हेल्पर" never means "help". Negated phrases ("ठीक नहीं हूँ") never cancel the alarm. There is no bare "ब्रेक", because it also means *brake*. Hinglish, Haryanvi, Bhojpuri, Punjabi and Tamil variants are listed in `lines.json`, with tests in `tests/usage.test.js`.
- The question bank has 45+ open questions per language. The product spec targets 120; the prototype ships fewer.
- Setup is meant to be done while parked. The app says so before the first question.
- There is no GPS in the web prototype. His position on the route is estimated from trip time at 45 km/h. The dhabas in `public/stops.json` are **sample data with generic names**, not real businesses.
- Desktop Chrome often has no Punjabi or Tamil voice. The line is then shown large on screen with a chime. English and Hindi work end to end first.
- The browser tab must stay open and in front: the app uses Wake Lock and warns when the tab is hidden. The production target is an Android app with a foreground service.

## What is stored

**Never stored anywhere: audio, transcripts, or the words a driver says.** Check-ins are scored on the phone.

- **No account / no database (the default):** the sign-in record (mobile number + hashed PIN: PBKDF2-SHA256, 100k rounds, random salt), trip summaries and the baseline live in this phone's local storage only. The demo and "Start my own trip" work without signing in.
- **With the database on** (`DB_ENABLED=1` + Neon `DATABASE_URL` + `DB_ID_SECRET` or `MEMORY_ID_SECRET`), signing in keeps a small account in Postgres (`db/001_init.sql`):
  - `drivers`: id = HMAC-SHA256(secret, phone) (the number itself is not stored), PIN as a scrypt hash (never the PIN), name, language, contact's name, failed tries / lockout time.
  - `trips`: start, end, and counts only (check-ins, ambers, alarms, stops).
  - `alerts`: time, level, SMS state (sent / failed / preview).
  - `baselines`: his usual reply time per hour of the night (median ms, pace, loudness, sample count).
  - `fleets` / `fleet_drivers`: which drivers a fleet owner sees. The demo fleet "Shree Ganesh Transport" is seeded server-side and marked SAMPLE.
- **Memory (Mem0):** signed in, Tara keeps at most 6 short facts (name, home town, chai, dhaba, one family name, music; 40 characters each) in Mem0 under an ID made from a hash of the number and PIN, never the number itself. Not signed in, they stay on the phone.
- **Forget:** one tap deletes his database rows (`DELETE /api/db/me`: alerts, trips, baselines, fleet links, account) and his Mem0 facts.
- Writes go through a queue on the phone and sync in the background; the check-in, alarm and SMS path never waits on the database. If the database is off or down, the app works exactly as before, on the phone.

## Environment variables (all optional)

Copy `.env.example` to `.env` to enable real SMS through Twilio. Compose reads `.env` automatically for variable interpolation; without it every value is empty, which means "not set".

| Variable | Purpose |
|---|---|
| `TWILIO_ACCOUNT_SID` | Twilio account SID |
| `TWILIO_AUTH_TOKEN` | Twilio auth token (never logged or returned by the server) |
| `TWILIO_FROM` | Your Twilio sender number, in E.164 format |
| `DEMO_CONTACT` | Optional. Your own verified mobile for the `?demo=1` driver. Without it, demo alerts never send an SMS; the alarm shows a preview card of the exact SMS that would go |
| `MEM0_API_KEY` | Optional. Mem0 key for Tara's per-driver memory (`/api/memory`). Without it the API answers 503 and memory stays on the phone |
| `MEMORY_ID_SECRET` | Optional, 16+ characters. HMAC secret for the memory user ID and its sign-in token |
| `DB_ENABLED` | Optional. `1` turns on the account database (`/api/db`). Anything else: 503 `{configured:false}` and the phone-only app |
| `DATABASE_URL` / `POSTGRES_URL` | Set by the Vercel Neon integration. Read on the server only (lib/db.js talks to Neon's SQL-over-HTTP endpoint with fetch; no npm packages). Never logged or returned |
| `DB_ID_SECRET` | Optional, 16+ characters. HMAC secret for driver ids and the session cookie; falls back to `MEMORY_ID_SECRET`. Changing it orphans existing accounts |
| `MIGRATE_TOKEN` | Optional, 16+ characters. Enables the one-time `POST /api/db?op=migrate`, `op=seed-sample` and `op=selftest` (header `x-migrate-token`). Unset: those routes answer 404. Remove it after use |
| `PORT` | Server port (default 3000) |

**SMS behaviour:**
- **Relay limits:** `/api/alert` can text any valid Indian mobile with a short fixed message (3 per 10 min server-wide, 2 per address, 1 per trip per 5 min). Fine for a prototype; put it behind auth before any public deployment.
- **Demo SMS guard:** the `?demo=1` driver's preset number is never texted. Demo alerts go only to `DEMO_CONTACT`; if it is not set, nothing is sent and the alarm shows a preview card of the exact SMS text ("Demo — this SMS would go to Ramesh's contact:"), with no call/SMS links.
- **States:** not set up → sending → sent (last 4 characters of the Twilio SID, and the time) / failed (a plain reason taken from the Twilio error code, e.g. 21608 "number not verified" on a trial account) / rate-limited. A call/SMS link to the contact is always offered.
- **Limits:** at most one retry. One SMS per alert ID, and at most one per trip every 5 minutes.
- **Message:** Hindi + English: name, what happened, time, route and approximate km. It never includes audio or transcripts.

## Screen design

The screen is styled like a truck instrument cluster at night. The dial is the one hero, the voice orb is also the mic button, and an NH-style plate shows the next stop. A quiet night-highway scene runs behind it.

- **Top-bar controls:**
  - **Scenery:** On / Still / Off.
  - **Screen:** Night / Dim / Day. Dim is the default after 22:00 and swaps colour tokens, so text stays at 4.5:1 or above.
  - **Language.**
- **No flashing anywhere.** The alarm breathes at 1 Hz, at most 1.5 Hz once it escalates; sound and vibration carry the urgency.
- **Reduced motion:** with `prefers-reduced-motion`, the scene is a single still frame, the orb is a static disc and the needle jumps straight to the value.
- **Performance:** the scene runs at 30 fps with the pixel ratio capped, pauses when the tab is hidden, and lowers its own detail on slow devices.

## Code map

```
server.js            static server + /api/config + /api/alert (no dependencies)
public/scene.js      ambient night-highway canvas
public/orb.js        voice orb driven by mic RMS and TTS state
public/dial.js       alertness dial: cached ticks, glowing arc, spring needle
alerts.js            Twilio SMS service: idempotent, 1 retry, rate limit, sanitised errors
public/index.html    one screen: gauge, spoken line, score reveal, alarm, trip log
public/app.js        the conductor: setup by voice, check-in loop, alarm ladder, persistence
public/voice.js      Web Speech wrapper (auto-restart, never listens while speaking), mic meter, alarm tone
public/lib/          pure logic: scoring, signals, levels, schedule, intent matching, SMS wording
public/lines.json    every spoken line in en/hi/pa/ta, commands in all scripts, 45+ questions per language
public/stops.json    sample route presets and stops
tests/               node:test unit tests (npm test)
```

## Built during Round 2 (27–30 Nov 2026) with AI coding tools

This repository was written during Round 2 with AI coding assistance (Claude Code), directed and reviewed by Aakash Kumar. It was not adapted from a template. Fonts come from Google Fonts, with system fallbacks.
