# Jarvis-js

A local voice assistant for Arch Linux. It listens to the microphone all the time.
Clap twice to wake it. Then say a command, and it controls your TCL Google TV
over Wi-Fi with ADB (Android Debug Bridge).

- Free: no paid APIs, no cloud accounts, no API keys.
- TV commands run offline. Speech to text, speech output and TV control all run locally.
  Weather and open questions use free online services (see below) when the internet is on.
- Speech to text: Moonshine base.en (runs locally with ONNX Runtime, about 0.3-1 s per command).
  Whisper base.en is the accurate backup (about 3 s per command); Vosk small is the last backup.
  Set `stt.engine` to `moonshine`, `sherpa` (Whisper) or `vosk` to force one.
- Voice output: a natural neural Piper voice (British male, runs locally with sherpa-onnx).
  Falls back to espeak-ng if the voice model is missing.
- TV control: `adb` over the local network.
- Fuzzy app names and accent-friendly matching: "open Sonos", "open so nos", "when you tube",
  "open utube", "pray my music", "drop my needle", "wolume up by 10" and "Javis" are understood.
- Talks to you as "sir". Handles YouTube sections (Shorts, Music, Subscriptions, Library),
  weather, general questions, small talk, jokes, and music moods.
- Optional desktop window (`jarvis ui`): a black screen that opens a blue
  arc-reactor animation and shows your words and Jarvis's reply when you clap twice.
- Online help for questions (no keys): Pollinations text AI, Wikipedia, DuckDuckGo, and wttr.in
  for weather. Chat, time, jokes and maths work offline. Turn it off with `brain.enabled: false`.

## What you need

- Arch Linux (PipeWire or PulseAudio for audio) with a microphone.
- Node.js 20 or newer. `./install.sh` installs a local copy in `.tools/` if Node is missing (no sudo needed).
- `adb` (`android-tools`), and `parecord` (PulseAudio/PipeWire), `arecord` or `ffmpeg`.
- `paplay` (or `pw-play` / `ffplay`) to play the spoken replies. `espeak-ng` is the fallback voice.
- A TCL Google TV on the same Wi-Fi with USB debugging on.
- About 800 MB of disk space for Node (local copy), the speech models, the neural voice model and their runtimes.

## Install

```bash
./install.sh            # checks tools, downloads Node if needed, downloads the Whisper model, installs npm deps
# or, to also install missing system packages with pacman:
./install.sh --system
```

The fast speech model is `sherpa-onnx-moonshine-base-en-int8` (about 240 MB download, 275 MB unpacked).
The backup speech model is `sherpa-onnx-whisper-base.en` (about 200 MB download, 154 MB unpacked).
The voice model is `vits-piper-en_GB-alan-medium-int8` (about 37 MB unpacked).
Whisper hears free sentences well, so requests like "play funny cat videos on YouTube"
and "I want to watch something funny" work too.

Kokoro-82M was tested on this PC: it took about 27 seconds per sentence on the 2-core
CPU, so it is too slow for a voice assistant. The Piper neural voice sounds natural
and makes a sentence in about 1 to 3 seconds.
The app is started with `./bin/jarvis` (console) or `./bin/jarvis ui` (window).

## TV setup (TCL Google TV)

1. On the TV: **Settings > System > About**, then press **Android TV OS build** 7 times.
   (Older builds: **Settings > Device Preferences > About > Build**.)
2. Open **Settings > System > Developer options**. Turn on **USB debugging**.
   If you also see **Network debugging** or **ADB over network**, turn it on too.
3. Find the TV IP: **Settings > Network & Internet >** your network. It looks like `192.168.1.50`.
   A fixed IP in your router (DHCP reservation) stops it from changing later.
4. Save the address and connect:

```bash
./bin/jarvis tv setup 192.168.1.50
```

5. The TV shows **"Allow USB debugging?"**. Tick **"Always allow from this computer"** and press **Allow**.
6. Check it worked:

```bash
./bin/jarvis tv connect     # should say: TV connected at 192.168.1.50:5555
./bin/jarvis tv status
./bin/jarvis tv apps        # known apps with + installed / - not installed
```

If the prompt did not appear, run `./bin/jarvis tv setup 192.168.1.50` again and look at the TV screen.

## Use

```bash
./bin/jarvis                 # start the clap listener (normal mode)
```

1. Clap twice. The assistant says "Yes, sir? What shall I do for you?".
2. Say a command:
   - "Control my TV" - connect to the TV and check the link
   - "Open YouTube", "Open Sonos", "Open Netflix", "Open Spotify" - close app names also work
   - "Play funny cat videos on YouTube" - play the first matching YouTube video at once
   - "Play Back in Black by AC/DC", "play kesariya" - play the first matching song
   - "Search YouTube for lofi music" - open the search results page instead of playing
   - "I want to watch something funny", "I want to see something good", "I'm feeling happy"
     - vague words become a useful search (funny videos, trending videos, happy songs)
   - "Play Mr Bean" or "put on lofi music" - a known app opens; anything else plays the first YouTube match
   - "Are you here?", "Jarvis" - Jarvis replies "I am here, sir."
   - "Exit YouTube" or "Close YouTube" - stop an app
   - "Go to Shorts", "Open YouTube and go to Shorts" - jump to a YouTube section
   - "Go to subscriptions", "open saved videos", "go to history", "open YouTube Music"
   - "Play some music" or "play something cool" - Jarvis asks "What mood would you like, sir?"
     and listens for your answer without another clap. Say "rock", "jazz", "happy",
     "bollywood", "lofi", "romantic", "workout" and more. It picks a song for that mood,
     for example rock can play "Believer" by Imagine Dragons, "Thunderstruck" by AC/DC or
     "Numb" by Linkin Park. New songs are mixed with classics. "Play rock music" works directly.
   - "Play my music" or "drop my needle" - play a song from your list (`myMusic` in config.json; default Thunderstruck by AC/DC)
   - "Increase volume by 10", "volume down by 5", "turn it up by ten" - repeat the volume key
   - "What's the weather?", "What's the weather in Mumbai?", "Will it rain tomorrow?"
   - "Good morning", "Brief me" - a short briefing: time, date, today's calendar events and weather
   - "Remind me in 20 minutes to call mom", "Remind me at 6 pm to call mom" - Jarvis beeps and speaks the reminder
   - "What are my reminders", "Cancel reminder about call mom", "Cancel all reminders" - list or cancel reminders
   - "My birthday is on May 7", "Public exams are on February 14", "Add a party on February 14" - add a calendar event
     (birthdays and anniversaries repeat every year)
   - "What's happening on February 14", "What's on May 7", "What's on today", "What's coming up this week" - read the calendar
   - "Go to NetMirror", "Suggest some movies" - open NetMirror (handles the login code it asks for at night)
   - "Search avatar in NetMirror", "Play avatar on NetMirror" - search or play on the right OTT platform
   - "Search avatar on Netflix", "Play avatar on Prime Video", "Play avatar on Hotstar" - pick the OTT yourself
   - "Read the TV screen", "Click Search" - read the words on the TV screen and press an item by name
   - TV volume drops while Jarvis listens after a clap, and comes back after the reply
   - When idle, Jarvis asks about a past event or a finished reminder: "Shall I strike it out?" Say yes or no
     - Reminders and calendar events are saved in `reminders.json` and `calendar.json`, so they survive restarts
   - "Convert 10 km to miles", "How many grams in a pound", "100 c to f" - offline unit conversions
     (length, weight, volume and temperature)
   - "What time is it?", "How are you?", "What are you doing?", "Tell me a joke"
   - "Who is Albert Einstein?", "What is the capital of France?", "What is 5 plus 7?"
   - "Go home", "Go back", "Up", "Down", "Left", "Right", "Select"
   - "Volume up", "Volume down", "Mute", "Pause", "Play", "Next", "Previous"
   - "Turn off the TV", "Turn on the TV"
   - "Remember my name is Rithish", "Remember my wifi password is blue123", "Remember that I like tea"
   - "What is my name?", "What is my wifi password?", "What do you remember?"
   - "Forget my name", "Forget my wifi password", "Forget everything"
   - "Help"
3. Press Ctrl+C to stop it.

## The Jarvis window

```bash
./bin/jarvis ui                    # open the Jarvis app window
./bin/jarvis ui --install-desktop  # once: add "J.A.R.V.I.S." to your app menu
```

The window is black while it waits. Clap twice: a blue arc-reactor animation
comes on and the window shows "Yes, sir? What shall I do for you?". It then
shows what you said and the reply. When the reply is done, the window fades
back to black. Closing the window stops Jarvis.

The window opens with Chromium in app mode (it also finds a Chromium AppImage
in `~/AppImages`). If Chromium is not found, it uses Firefox. To test without
a window, run `./bin/jarvis ui --no-browser` and open the printed address in
any browser.

Other ways to start it:

```bash
./bin/jarvis say "open YouTube"       # typed command, same actions (good for testing without the mic)
./bin/jarvis say "play some music" --then "rock"   # typed mood conversation
./bin/jarvis say "what's the weather" --no-tts      # typed question, no voice output
./bin/jarvis listen                   # wait for one spoken command now, no clap needed
./bin/jarvis calibrate --seconds 15   # test the clap detection with your mic and room
```

`./bin/jarvis say` and `tv open` speak the reply through the neural voice (espeak-ng fallback).
Add `--no-tts` for silent runs.

## Clap tuning

Run `./bin/jarvis calibrate`. Clap twice and talk normally. It prints each clap it
finds (rms, crest, hf, noise floor) and says if the wake pattern matched.
Loud sounds it rejects show a reason (`too long`, `flat`, `low pitch`).

The detector follows the quiet level of the room with a rolling 20th percentile,
so steady fan or street noise does not raise the trigger level. Defaults:
`minRms` 0.025, `noiseFactor` 2.0, `crestMin` 1.2, `minHfRatio` 0.3,
`maxBurstMs` 180, `windowMs` 1100, `minGapMs` 90.

If claps are still missed or speech wakes it, adjust `config.json`:

- Claps missed (too quiet): lower `clap.minRms` or `clap.noiseFactor`.
- Speech or TV sound wakes it: raise `clap.minHfRatio`, `clap.crestMin` or `clap.minRms`.
- Claps far apart: increase `clap.windowMs`. Close claps count as one: lower `clap.minGapMs`.
- Want one clap instead of two: set `clap.claps` to `1`.

## Configuration

`./bin/jarvis tv setup` writes `config.json` in this folder. All settings and
their defaults are in `config.example.json`; copy it to `config.json` to edit by hand.

- `apps`: extra app names for "open <name>". Example:
  `"apps": { "My IPTV": "com.example.iptv" }`.
  To find the package name of an app on the TV: `./bin/jarvis tv find sonos`.
- `stt`: speech model settings. `engine` is `auto` (Moonshine, then Whisper, then Vosk),
  `moonshine` (fast), `sherpa` (Whisper, accurate) or `vosk`.
  `moonshineModelDir`, `sherpaModelDir` and `modelDir` are the model folders.
  `numThreads` 0 means auto. `secondOpinion` (default `true`) retries unclear or empty
  Moonshine results with Whisper base.en on the same audio. Before recognition, Jarvis removes
  low rumble and raises a quiet voice. If Moonshine still misses your accent, set `engine` to `sherpa`.
- `tv.duck` (default `true`): lower the TV volume while Jarvis listens after a clap, then
  restore it after the reply. `tv.duckRatio` (default 0.2) is the share of the old volume
  used while listening (14 becomes 3).
- `audio.device`: PipeWire/PulseAudio source name. Default `@DEFAULT_SOURCE@`.
  Set a different source if the wrong microphone is used.
- `audio.command`: full override of the capture program (array of command + arguments).
  The program must write raw 16-bit signed mono PCM at `audio.sampleRate` to stdout.
- `brain`: weather and general questions. `enabled` (default `true`) allows online lookups;
  set it to `false` to keep everything offline (chat, time, jokes and maths still work).
  `ai` (default `true`) uses the free Pollinations text service for open questions.
  Set it to `false` to use only Wikipedia and DuckDuckGo. `weather` turns wttr.in on or off.
  `location` is your city for weather (empty = guess from the network); `unit` is `"c"` or `"f"`;
  `timeoutMs` is the time limit for each online lookup.
- `tts.enabled`: set to `false` to turn off the voice.
- `tts.engine`: `auto` (default) uses the neural voice when its model is present, else
  espeak-ng. Set `piper` to require the neural voice, or `espeak` to use espeak-ng only.
  `modelDir` is the voice folder, `lang` is the accent (`en-gb`), `speed` is 1.0 for normal,
  `numThreads` 0 means auto. `voice`, `rate` and `pitch` are espeak-ng fallback settings.
- `listen.silenceMs` (default 600): how long a pause ends your command. Lower it for a faster
  reply, raise it if it cuts you off too early. `listen.maxSeconds` (default 7) is the
  longest command.
- `myMusic`: songs for "play my music" and "drop my needle". Each entry is
  `{ "title": "...", "artist": "..." }` or a single string like `"Kesariya Arijit Singh"`.
  Jarvis picks one at random and avoids the same song twice in a row.
- `memory.file`: where "remember" notes are saved (default `memory.json` in this folder).
- `calendar.file`: where calendar events are saved (default `calendar.json` in this folder).
- `reminders.file`: where timed reminders are saved (default `reminders.json` in this folder).
- `proactive.enabled` (default `true`): while idle, ask about past events and finished reminders.
  `proactive.idleDelayMs` (default 60000) is the quiet time before the first check.
- `wakeResponse`: what it says after the clap (default "Yes, sir? What shall I do for you?").

## Troubleshooting

- **"Please allow USB debugging on the TV screen"**: accept the dialog on the TV.
  Some TCL firmwares only show it after you send the command again.
- **"I can not reach the TV"**: the TV is off, on another network, or network debugging is off.
  Check `./bin/jarvis tv status` and the IP. The TV must be on or in network standby; a fully
  switched-off TV cannot be woken over ADB.
- **Port 5555 does not work**: some newer Google TV builds show **Wireless debugging** with a
  changing port and a pairing code. Pair with `adb pair <ip>:<pair-port>`, then use the
  address and port from the TV screen: `./bin/jarvis tv setup <ip>:<port>`.
- **No microphone audio**: run `./bin/jarvis calibrate`. If it shows no audio, check the input
  source: `pactl list short sources`, then set `audio.device` to the right source name.
- **An app is not found or the wrong package opens**: run `./bin/jarvis tv find <word>`,
  then add the package name under `apps` in `config.json`.
- **"Sonos is not installed on the TV"**: Sonos is a phone app for many people. If the TV has
  an Android TV Sonos app, its package name is found with `./bin/jarvis tv find sonos`.
- **It hears the wrong words**: the default engine is Moonshine base.en (fast). Jarvis cleans
  the recorded sound and, when the result is empty or not a known command, tries Whisper base.en
  on the same audio (`stt.secondOpinion`). If that still misses your accent, set `stt.engine`
  to `sherpa` to use Whisper for every command (slower, about 3 s, very robust with accents).
  `vosk` is the lightest fallback. Check `audio.device` with `pactl list short sources` too:
  a quiet or wrong microphone is the most common cause. Common mis-hearings ("utube", "whether",
  "wolume", "Javis", "na") are also corrected by the command parser.
- **NetMirror or the TV screen does not work**: screen reading needs the TV on and the ADB link.
  Test it with `./bin/jarvis say "read the TV screen" --no-tts`. NetMirror's layout can change
  with an app update; if the Search tab or Play button is not found, the screen dump shows what
  Jarvis can see. NetMirror must be installed (`./bin/jarvis tv apps --installed`).
- **The TV volume stays low after a command**: Jarvis lowers the volume on clap and restores it
  after the reply. If the TV was turned off or its volume changed by hand during the command,
  the saved level can be lost. Say "volume up" or "volume down" to fix it, or set `tv.duck`
  to `false` in `config.json`.
- **A song opens the search page instead of playing**: the first video id could not be
  found, so the assistant opened the search results. Check the internet connection on this
  PC; the YouTube search page is fetched to find the first video. "Search YouTube for ..."
  always opens the search page on purpose.
- **YouTube search opens the app but not the search page**: some TV builds do not take the
  search link. The assistant then opens YouTube and searches the same link on the next try
  with a plain `am start`. If both links fail, it only opens the app.
- **Weather or answers do not work**: those lookups need the internet. Check the connection, or set
  `brain.weather` / `brain.ai` / `brain.enabled` in `config.json`. If the AI service is slow or
  busy, Jarvis uses Wikipedia and DuckDuckGo instead. The question text goes to those free online
  services; TV commands stay on your network.
- **"I opened YouTube, I could not jump straight to Shorts"**: your TV build did not accept the
  section link. The YouTube app is open, so pick the section with the remote. You can also test
  links by hand: `adb -s <tv-ip>:5555 shell am start -a android.intent.action.VIEW -d 'https://www.youtube.com/shorts'`.
- **The mood follow-up is not heard**: after "What mood would you like, sir?" just say the mood
  at once, without clapping. If nothing is heard, say the mood and clap as usual.
- **"Help" is not understood**: short words are easy to mis-hear. "Help", "help me",
  "can you help me", "what can you do" and small mis-hearings like "kelp" or "hell" now
  all give the help reply.
- **The Jarvis window does not open**: install Chromium or Firefox, or run
  `./bin/jarvis ui --no-browser` and open the printed address. The window is black on
  purpose, so wait a second for the "CLAP TWICE TO WAKE" hint.
- **The voice is slow or quiet**: the neural voice needs a moment for the first line; repeated
  lines come from the cache at once. It plays through `paplay` (or `pw-play` / `ffplay`). If the
  voice model is missing, set `tts.engine` to `espeak` or run `./install.sh` to download it.
  Check `pactl info` if there is no sound, or set `tts.enabled` to `false`.
- **It waits too long after you stop talking**: lower `listen.silenceMs` (default 600 ms).
  If it cuts you off in the middle of a sentence, raise it a little.

## Tests

```bash
PATH="$PWD/.tools/node/bin:$PATH" npm test
```

Tests cover fuzzy app names, command parsing (including help phrases), moods, chat and
maths, weather parsing, web answer fallbacks, calendar dates and events, saved reminders,
TV screen parsing and NetMirror flows with saved screen dumps, TV volume lowering and
restore, the UI server and its state stream, clap detection with synthetic audio, voice
recording, TV control (including YouTube sections and the mood flow) with a fake `adb`,
and offline speech recognition with a synthesized voice. The real TV, the real microphone,
the real browser window, live NetMirror playback and the live online services need a manual check.

## Files

- `src/index.js` - command line
- `src/daemon.js` - the always-on clap-to-command loop (console and window)
- `src/ui.html` - the Jarvis window: black screen and blue arc-reactor animation
- `src/ui-server.js` - local page server and live state updates for the window
- `src/ui-window.js` - opens the window with Chromium (or Firefox)
- `src/desktop.js` - adds the app menu launcher (`jarvis ui --install-desktop`)
- `assets/jarvis.svg` - app icon
- `src/clap.js` - clap detector and command recorder
- `src/audio.js` - microphone capture (parecord / arecord / ffmpeg)
- `src/stt.js` - speech cleanup, Moonshine and Whisper (sherpa-onnx) speech to text, with Vosk fallback
- `src/tts.js` - neural Piper voice (sherpa-onnx), espeak-ng fallback and speech cache
- `src/youtube.js` - finds the first YouTube video for a "play" request
- `src/intents.js` - spoken sentence to action (commands, sections, weather, questions, moods)
- `src/moods.js` - music moods and their songs
- `src/knowledge.js` - chat, maths, briefing, weather, Wikipedia, DuckDuckGo, free AI answers
- `src/convert.js` - offline unit conversions (length, weight, volume, temperature)
- `src/calendar.js` - calendar events by date (saved in `calendar.json`)
- `src/reminders.js` - timed reminders that survive restarts (saved in `reminders.json`)
- `src/tv-screen.js` - reads the TV screen and finds buttons and NetMirror movie cards
- `src/memory.js` - local notes for "remember my name is ..." (saved in `memory.json`)
- `src/fuzzy.js` - fuzzy string matching
- `src/tv-apps.js` - app catalog and package guessing
- `src/tv.js` - ADB TV control, screen reading and taps, YouTube section links and direct video links
- `src/assistant.js` - runs actions, follow-up questions and replies
- `bin/jarvis` - launcher
- `install.sh` - one-time setup
