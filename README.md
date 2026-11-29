# Jaagte Raho — a voice co-driver for night runs

**Theme: Livelihoods & small business** · Wispr Voice Bharat, Round 2

Jaagte Raho keeps a solo truck driver talking through the night, in Hindi, Punjabi or Tamil. It notices when his answers slow down, and it gets him to stop at the next dhaba. After a one-tap start, everything is by voice. He never has to look at or touch the screen.

**Who it's for:** long-haul truck drivers who drive alone overnight, for example Nagpur → Hyderabad on NH44. They are 25–55, often have little English, and drive in a loud cabin. Buses carry two drivers who take turns. Trucks usually carry one, with nobody to keep him company or to call for help.

## Run it (3 steps)

1. `docker compose up --build`
2. Open **http://localhost:3000** in **Google Chrome**. Add `?demo=1` for demo timers and a **Demo driver** link that skips setup (राजू, Nagpur → Hyderabad); his replies are still live voice.
3. Tap **शुरू करो** and allow the microphone. From then on, just talk.

It starts with no `.env` and no keys. Without keys, SMS shows **"SMS key not set"** and offers call/SMS links instead.
Chrome's speech recognition needs an internet connection. Without one, the app shows an offline banner.

Without Docker: `node server.js` (Node 20+, no dependencies). Tests: `npm test`.

## What happens

| Step | He says | The app |
|---|---|---|
| Language | "हिंदी" | Asks in Hindi, Punjabi and Tamil, then continues in his language |
| Consent | "हाँ" | Says and shows: *voice timing and loudness are measured on this device; words are transcribed by the browser's speech service* |
| Name, contact, route | "राजू", "नौ आठ सात…", "नागपुर से हैदराबाद" | Each answer is shown large and read back with "सही है?". "नहीं" repeats that step |
| Start | "साथी, चलो" (or "शुरू करो", "चलिए") | "चलो राजू भाई, मैं साथ हूँ।" |
| Calibration | answers 2 casual questions | Sets **his own** baseline (latency, words/sec, pauses, loudness) |
| Check-ins | answers open questions ("आज खाना कहाँ खाया?") | Scores each reply against his baseline and shows the reason and breakdown |
| Amber | answers slowly | Asks sooner. The question names the next stop: "9 किलोमीटर आगे … है, वहाँ चाय पियोगे?" |
| Red / no answer | silence | 8 s: repeats louder in simpler words. 16 s: a rising alarm and "अब रुकना है। अगले ढाबे या पेट्रोल पंप पे गाड़ी लगाओ, बीस मिनट सो लो". Never the road shoulder. 46 s: SMS to his contact |
| Any time | "चाय ब्रेक" / "चाय पीनी है" · "मैं ठीक हूँ" / "जाग रहा हूँ" (during the alarm "ठीक है" also works) · "मदद" / "emergency" | Pauses 20 min · cancels the alarm and asks a fresh question · alerts the contact now |

There is also a break reminder every 2 hours, whatever the score.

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
- **Timers.** **Demo mode** (`?demo=1` or the toggle in the log) only turns minutes into seconds. Every reply is still live voice.

| Timer | Real mode | Demo mode |
|---|---|---|
| Calibration questions | 2 and 7 min after "साथी, चलो" | right after the start line, back to back |
| Check-in interval | 15 min (10 min from 1–5 am); 5 min at amber/red | 15 s; 5 s |
| Break reminder (any score, names the next sample stop) | every 2 h | every 120 s |
| "चाय ब्रेक" pause | 20 min | 20 s |
| No answer: louder, simpler re-ask | 8 s after the question | 8 s (same) |
| No answer: missed, red, rising alarm + spoken "अगले ढाबे या पेट्रोल पंप पे गाड़ी लगाओ…" | 16 s | 16 s (same) |
| No answer: SMS to the contact (30 s after the alarm) | 46 s | 46 s (same) |
| A reply ends after this much silence | 1.5 s | 1.5 s (same) |
- **Trip log:** every check-in records the question, transcript, delay in ms, words/sec, pause %, loudness, score, reason and level. Export it as JSON from the log panel.

### Limits — please read

- This is a **wake-up aid, not a medical device**. It never says he is "safe", and it is **never a substitute for rest**. It can miss tiredness, and it can raise false alarms in heavy noise.
- Web Speech recognition sends audio to the browser vendor's speech service, so it needs internet. Timing and loudness are measured on the device.
- Latency on the web is approximate, to about ±200 ms. Noise that runs into his first word with no gap (under 300 ms) can still make an answer look up to that much faster. Browser recognition events and speaker echo add jitter. That is why scores compare him with **himself**, not with a fixed norm.
- "Off-topic" is a light word-overlap heuristic. Pitch is not measured (roadmap).
- There is no speaker check. If a passenger answers a check-in, that answer is scored as the driver's.
- **Command matching:** commands match whole words only, so "हेल्पर" never means "help". Negated phrases ("ठीक नहीं हूँ") never cancel the alarm. There is no bare "ब्रेक", because it also means *brake*. Hinglish, Haryanvi, Bhojpuri, Punjabi and Tamil variants are listed in `lines.json`, with tests in `tests/usage.test.js`.
- The question bank has 45+ open questions per language. The product spec targets 120; the prototype ships fewer.
- Setup is meant to be done while parked. The app says so before the first question.
- There is no GPS in the web prototype. His position on the route is estimated from trip time at 45 km/h. The dhabas in `public/stops.json` are **sample data with generic names**, not real businesses.
- Desktop Chrome often has no Punjabi or Tamil voice. The line is then shown large on screen with a chime. Hindi works end to end first.
- The browser tab must stay open and in front: the app uses Wake Lock and warns when the tab is hidden. The production target is an Android app with a foreground service.

## Environment variables (all optional)

Copy `.env.example` to `.env` to enable real SMS through Twilio. `docker-compose.yml` loads `.env` only if it exists.

| Variable | Purpose |
|---|---|
| `TWILIO_ACCOUNT_SID` | Twilio account SID |
| `TWILIO_AUTH_TOKEN` | Twilio auth token (never logged or returned by the server) |
| `TWILIO_FROM` | Your Twilio sender number, in E.164 format |
| `PORT` | Server port (default 3000) |

**SMS behaviour:**
- **States:** key not set → sending → sent (last 4 characters of the Twilio SID, and the time) / failed (a plain reason taken from the Twilio error code, e.g. 21608 "number not verified" on a trial account) / rate-limited. A call/SMS link to the contact is always offered.
- **Limits:** at most one retry. One SMS per alert ID, and at most one per trip every 5 minutes.
- **Message:** Hindi + English: name, what happened, time, route and approximate km. It never includes audio or transcripts.

## Code map

```
server.js            static server + /api/config + /api/alert (no dependencies)
alerts.js            Twilio SMS service: idempotent, 1 retry, rate limit, sanitised errors
public/index.html    one screen: gauge, spoken line, score reveal, alarm, trip log
public/app.js        the conductor: setup by voice, check-in loop, alarm ladder, persistence
public/voice.js      Web Speech wrapper (auto-restart, never listens while speaking), mic meter, alarm tone
public/lib/          pure logic: scoring, signals, levels, schedule, intent matching, SMS wording
public/lines.json    every spoken line in hi/pa/ta, commands in all scripts, 45+ questions per language
public/stops.json    sample route presets and stops
tests/               node:test unit tests (npm test)
```

## Built during Round 2 (27–30 Nov 2026) with AI coding tools

This repository was written during Round 2 with AI coding assistance (Claude Code), directed and reviewed by the team. It was not adapted from a template. Fonts come from Google Fonts, with system fallbacks.
