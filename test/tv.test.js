import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Assistant } from '../src/assistant.js';
import { TvController, TvError } from '../src/tv.js';

function makeFakeAdb(dir, name, script) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, script, { mode: 0o755 });
  return file;
}

const OK_ADB = `#!/bin/sh
case "$*" in
  "connect 192.168.1.50:5555") echo "connected to 192.168.1.50:5555" ;;
  "-s 192.168.1.50:5555 get-state") echo "device" ;;
  "-s 192.168.1.50:5555 shell pm list packages")
    echo "package:com.google.android.youtube.tv"
    echo "package:com.sonos.acr"
    echo "package:com.android.tv.settings"
    ;;
  "-s 192.168.1.50:5555 shell monkey"*) echo "Events injected: 1" ;;
  "-s 192.168.1.50:5555 shell am start -a android.intent.action.VIEW -d 'https://www.youtube.com/results?search_query=funny%20cat%20videos' -p com.google.android.youtube.tv")
    echo "Starting: Intent { act=android.intent.action.VIEW }" ;;
  "-s 192.168.1.50:5555 shell am start -a android.intent.action.VIEW -d 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' -p com.google.android.youtube.tv")
    echo "Starting: Intent { act=android.intent.action.VIEW }" ;;
  "-s 192.168.1.50:5555 shell am start -a android.intent.action.VIEW -d 'https://www.youtube.com/results?search_query=Back%20in%20Black%20AC%2FDC' -p com.google.android.youtube.tv")
    echo "Starting: Intent { act=android.intent.action.VIEW }" ;;
  "-s 192.168.1.50:5555 shell am start -a android.intent.action.VIEW -d 'https://www.youtube.com/shorts' -p com.google.android.youtube.tv")
    echo "Starting: Intent { act=android.intent.action.VIEW }" ;;
  "-s 192.168.1.50:5555 shell input keyevent "*|"-s 192.168.1.50:5555 shell am force-stop "*) echo "" ;;
  *) echo "unexpected adb call: $*" >&2; exit 1 ;;
esac
`;

const UNAUTHORIZED_ADB = `#!/bin/sh
case "$*" in
  "connect 192.168.1.51:5555") echo "failed to authenticate to 192.168.1.51:5555" ;;
  "-s 192.168.1.51:5555 get-state") echo "error: device unauthorized" >&2; exit 1 ;;
  *) echo "unexpected adb call: $*" >&2; exit 1 ;;
esac
`;

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof data === 'string' ? data : JSON.stringify(data)),
  };
}

// Fake YouTube search page that names one video.
const VIDEO_FETCH = async () => jsonResponse('<html>"videoRenderer":{"videoId":"dQw4w9WgXcQ"}</html>');

test('Assistant controls a TV through ADB commands', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-tv-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const adb = makeFakeAdb(dir, 'adb', OK_ADB);

  const spoken = [];
  const config = {
    tv: { host: '192.168.1.50', port: 5555, adb },
    tts: { enabled: false },
    brain: { enabled: false },
    apps: {},
  };
  const assistant = new Assistant(config, {
    log: () => {},
    speakFn: async (text) => {
      spoken.push(text);
      return false;
    },
    fetchFn: VIDEO_FETCH,
  });

  const tv = new TvController(config);
  assert.equal(await tv.getState(), 'device');
  const installed = await tv.installedPackages();
  assert.equal(installed.size, 3);

  let res = await assistant.handleText('Control my TV');
  assert.equal(res.ok, true);
  assert.equal(res.spoken, 'TV is connected, sir.');

  res = await assistant.handleText('open YouTube');
  assert.equal(res.ok, true);
  assert.equal(res.spoken, 'Opening YouTube, sir.');
  assert.equal(res.app.package, 'com.google.android.youtube.tv');

  res = await assistant.handleText('open sonos');
  assert.equal(res.ok, true);
  assert.equal(res.app.package, 'com.sonos.acr');

  res = await assistant.handleText('open netflix');
  assert.equal(res.ok, false);
  assert.equal(res.spoken, 'Netflix is not installed on the TV, sir.');

  res = await assistant.handleText('go home');
  assert.equal(res.ok, true);
  assert.equal(res.spoken, 'Going home, sir.');

  res = await assistant.handleText('volume up');
  assert.equal(res.spoken, 'Volume up, sir.');

  res = await assistant.handleText('turn off the tv');
  assert.equal(res.spoken, 'Turning off the TV, sir.');

  res = await assistant.handleText('close sonos');
  assert.equal(res.spoken, 'Closed Sonos, sir.');

  res = await assistant.handleText('play funny cat videos on youtube');
  assert.equal(res.ok, true);
  assert.equal(res.intent.type, 'youtube_play');
  assert.equal(res.spoken, 'Playing funny cat videos on YouTube, sir.');
  assert.equal(res.query, 'funny cat videos');
  assert.equal(res.method, 'intent');
  assert.equal(res.videoId, 'dQw4w9WgXcQ');
  assert.equal(res.url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');

  res = await assistant.handleText('blah blah');
  assert.equal(res.spoken, 'Sorry, sir. I did not understand that.');

  assert.equal(spoken.length, 10);
});

test('YouTube sections open with a deep link, and exit closes the app', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-tv-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const adb = makeFakeAdb(dir, 'adb', OK_ADB);
  const config = { tv: { host: '192.168.1.50', port: 5555, adb }, tts: { enabled: false }, brain: { enabled: false }, apps: {} };
  const assistant = new Assistant(config, { log: () => {}, speakFn: async () => false });

  let res = await assistant.handleText('open YouTube and go to Shorts');
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.intent.type, 'youtube_section');
  assert.equal(res.section, 'shorts');
  assert.equal(res.method, 'intent');
  assert.equal(res.url, 'https://www.youtube.com/shorts');
  assert.equal(res.spoken, 'Opening Shorts on YouTube, sir.');

  res = await assistant.handleText('exit YouTube');
  assert.equal(res.ok, true);
  assert.equal(res.intent.type, 'close_app');
  assert.equal(res.spoken, 'Closed YouTube, sir.');
});

test('music request asks for a mood, then plays a song from that mood', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-tv-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const adb = makeFakeAdb(dir, 'adb', OK_ADB);
  const config = { tv: { host: '192.168.1.50', port: 5555, adb }, tts: { enabled: false }, brain: { enabled: false }, apps: {} };
  const spoken = [];
  const assistant = new Assistant(config, {
    log: () => {},
    speakFn: async (text) => {
      spoken.push(text);
      return false;
    },
    random: () => 0,
    fetchFn: VIDEO_FETCH,
  });

  let res = await assistant.handleText('play something cool');
  assert.equal(res.intent.type, 'mood_prompt');
  assert.equal(res.awaitFollowUp, true);
  assert.equal(res.spoken, 'What mood would you like, sir?');
  assert.equal(assistant.pending, 'mood');

  res = await assistant.handleText('I want rock music');
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.intent.type, 'mood_answer');
  assert.equal(res.mood, 'rock');
  assert.equal(res.song.title, 'Believer');
  assert.equal(res.song.artist, 'Imagine Dragons');
  assert.equal(res.videoId, 'dQw4w9WgXcQ');
  assert.equal(res.url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(res.spoken, 'Playing Believer by Imagine Dragons, sir.');
  assert.equal(assistant.pending, null);
  assert.deepEqual(spoken, ['What mood would you like, sir?', 'Playing Believer by Imagine Dragons, sir.']);

  // A direct mood request skips the question.
  res = await assistant.handleText('play some jazz');
  assert.equal(res.intent.type, 'mood_play');
  assert.equal(res.mood, 'jazz');
  assert.equal(res.song.artist, 'Laufey');
});

test('weather and general questions are answered with sir', async (t) => {
  const config = {
    tv: { host: '', port: 5555, adb: 'adb' },
    tts: { enabled: false },
    brain: { enabled: true, ai: true, weather: true, unit: 'c', timeoutMs: 1000 },
    apps: {},
  };
  const fetchFn = async (url) => {
    if (url.startsWith('https://wttr.in/')) {
      return jsonResponse({
        current_condition: [
          { temp_C: '28', temp_F: '82', FeelsLikeC: '29', FeelsLikeF: '84', weatherDesc: [{ value: 'Partly Cloudy' }], humidity: '50' },
        ],
        weather: [{ mintempC: '21', maxtempC: '28', hourly: [{ chanceofrain: '10' }] }],
      });
    }
    if (url.startsWith('https://text.pollinations.ai/')) {
      return { ok: true, status: 200, text: async () => 'Black holes are regions of space where gravity is very strong, sir.' };
    }
    return jsonResponse({}, 404);
  };
  const assistant = new Assistant(config, { log: () => {}, speakFn: async () => false, fetchFn, random: () => 0 });

  let res = await assistant.handleText("what's the weather in Mumbai");
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.intent.type, 'weather');
  assert.match(res.spoken, /^In Mumbai, it is 28 degrees Celsius and partly cloudy right now, sir\./);

  res = await assistant.handleText('how are you');
  assert.equal(res.ok, true);
  assert.equal(res.source, 'chat');
  assert.equal(res.spoken, 'I am very well, sir. Ready to help.');

  res = await assistant.handleText('are you here');
  assert.equal(res.ok, true);
  assert.equal(res.spoken, 'I am here, sir.');

  res = await assistant.handleText('Jarvis');
  assert.equal(res.ok, true);
  assert.equal(res.intent.type, 'presence');
  assert.equal(res.spoken, 'I am here, sir.');

  res = await assistant.handleText('explain black holes');
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.source, 'ai');
  assert.match(res.spoken, /Black holes .*, sir\./);
});

test('YouTube search falls back to opening the app when the link fails', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-tv-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const adb = makeFakeAdb(
    dir,
    'adb',
    `#!/bin/sh
case "$*" in
  "connect 192.168.1.50:5555") echo "connected to 192.168.1.50:5555" ;;
  "-s 192.168.1.50:5555 get-state") echo "device" ;;
  "-s 192.168.1.50:5555 shell pm list packages") echo "package:com.google.android.youtube.tv" ;;
  "-s 192.168.1.50:5555 shell am start "*) echo "Error: Activity not started, unable to resolve Intent" ;;
  "-s 192.168.1.50:5555 shell monkey"*) echo "Events injected: 1" ;;
  *) echo "unexpected adb call: $*" >&2; exit 1 ;;
esac
`,
  );
  const config = { tv: { host: '192.168.1.50', port: 5555, adb }, tts: { enabled: false }, brain: { enabled: false }, apps: {} };
  const assistant = new Assistant(config, { log: () => {}, speakFn: async () => false });
  const res = await assistant.handleText('search youtube for space documentaries');
  assert.equal(res.ok, true);
  assert.equal(res.method, 'launch');
  assert.equal(res.spoken, 'Searching YouTube for space documentaries, sir.');
});

test('Unauthorized TV returns clear instruction', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-tv-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const adb = makeFakeAdb(dir, 'adb', UNAUTHORIZED_ADB);
  const config = { tv: { host: '192.168.1.51', port: 5555, adb }, tts: { enabled: false }, brain: { enabled: false }, apps: {} };
  const assistant = new Assistant(config, { log: () => {}, speakFn: async () => false });
  const res = await assistant.handleText('open YouTube');
  assert.equal(res.ok, false);
  assert.equal(res.spoken, 'Please allow USB debugging on the TV screen, sir, then ask me again.');
  assert.match(res.error, /Always allow/);
});

test('TV address not set returns clear instruction', async () => {
  const config = { tv: { host: '', port: 5555, adb: 'adb' }, tts: { enabled: false }, brain: { enabled: false }, apps: {} };
  const assistant = new Assistant(config, { log: () => {}, speakFn: async () => false });
  const res = await assistant.handleText('open YouTube');
  assert.equal(res.ok, false);
  assert.equal(res.spoken, 'The TV address is not set yet, sir. Run the TV setup command first.');
  assert.ok(res.error.includes('tv setup'));
});

test('TvController rejects bad package names', async () => {
  const config = { tv: { host: '192.168.1.50', port: 5555, adb: 'adb' } };
  const tv = new TvController(config);
  await assert.rejects(() => tv.launch('com.bad; rm -rf /'), (err) => err instanceof TvError);
});

test('volume steps repeat the volume key and "play my music" plays Thunderstruck', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-tv-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const logFile = path.join(dir, 'adb.log');
  const adb = makeFakeAdb(
    dir,
    'adb',
    `#!/bin/sh
echo "$*" >> "${logFile}"
case "$*" in
  "connect 192.168.1.50:5555") echo "connected to 192.168.1.50:5555" ;;
  "-s 192.168.1.50:5555 get-state") echo "device" ;;
  "-s 192.168.1.50:5555 shell pm list packages") echo "package:com.google.android.youtube.tv" ;;
  "-s 192.168.1.50:5555 shell am start "*) echo "Starting: Intent { act=android.intent.action.VIEW }" ;;
  *) echo "" ;;
esac
`,
  );
  const config = { tv: { host: '192.168.1.50', port: 5555, adb }, tts: { enabled: false }, brain: { enabled: false }, apps: {} };
  const assistant = new Assistant(config, { log: () => {}, speakFn: async () => false, fetchFn: VIDEO_FETCH });

  let res = await assistant.handleText('increase volume by 10');
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.spoken, 'Volume up by 10, sir.');
  const lines = fs.readFileSync(logFile, 'utf8').trim().split('\n');
  const vol = lines.filter((line) => line.includes('input keyevent KEYCODE_VOLUME_UP'));
  assert.equal(vol.length, 10, vol.join(' | '));

  res = await assistant.handleText('play my music');
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.intent.type, 'my_music');
  assert.equal(res.song.title, 'Thunderstruck');
  assert.equal(res.song.artist, 'AC/DC');
  assert.equal(res.spoken, 'Playing Thunderstruck by AC DC, sir.');
});

test('"play my music" picks from the myMusic list in config', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-tv-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const adb = makeFakeAdb(dir, 'adb', OK_ADB);
  const config = {
    tv: { host: '192.168.1.50', port: 5555, adb },
    tts: { enabled: false },
    brain: { enabled: false },
    apps: {},
    myMusic: [{ title: 'Kesariya', artist: 'Arijit Singh' }, 'Believer Imagine Dragons'],
  };
  const assistant = new Assistant(config, {
    log: () => {},
    speakFn: async () => false,
    fetchFn: VIDEO_FETCH,
    random: () => 0,
  });

  let res = await assistant.handleText('drop my needle');
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.intent.type, 'my_music');
  assert.equal(res.song.title, 'Kesariya');
  assert.equal(res.spoken, 'Playing Kesariya by Arijit Singh, sir.');

  // The next request picks the other song, not the same one again.
  res = await assistant.handleText('play my music');
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.song.title, 'Believer Imagine Dragons');
  assert.equal(res.spoken, 'Playing Believer Imagine Dragons, sir.');
});
