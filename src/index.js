#!/usr/bin/env node
// Jarvis-js: offline clap-activated voice assistant for Arch Linux + Google TV.
import { loadConfig, saveConfig, parseTvAddress, CONFIG_PATH } from './config.js';
import { Assistant } from './assistant.js';
import { SpeechToText } from './stt.js';
import { MicCapture } from './audio.js';
import { DoubleClapDetector, CommandRecorder, frameStats } from './clap.js';
import { TvController } from './tv.js';
import { describeApps } from './tv-apps.js';
import { startDaemon } from './daemon.js';
import { startUiServer } from './ui-server.js';
import { openJarvisWindow } from './ui-window.js';
import { installDesktopEntry } from './desktop.js';

const log = (msg) => console.log(`[jarvis ${new Date().toLocaleTimeString('en-GB', { hour12: false })}] ${msg}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const VALUE_FLAGS = new Set(['--tv', '--seconds', '--config', '--then']);
const BOOL_FLAGS = new Set(['--no-tts', '--verbose', '--installed', '--no-browser', '--install-desktop']);

function parseArgv(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg === '-h' || arg === '--help') {
      flags.help = true;
      continue;
    }
    if (VALUE_FLAGS.has(arg)) {
      const value = argv[++i];
      if (value === undefined) throw new Error(`Missing value for ${arg}`);
      flags[arg.slice(2)] = value;
      continue;
    }
    if (BOOL_FLAGS.has(arg)) {
      flags[arg.slice(2)] = true;
      continue;
    }
    if (arg.startsWith('--')) throw new Error(`Unknown option ${arg}. Try --help.`);
    positional.push(arg);
  }
  return { flags, positional };
}

function printHelp() {
  console.log(`jarvis-js - offline voice assistant for your TV

Usage:
  jarvis                      Start the always-on clap listener (default)
  jarvis ui                   Open the Jarvis window: black screen, blue reactor on clap
  jarvis ui --install-desktop Add a "J.A.R.V.I.S." launcher to the desktop app menu
  jarvis ui --no-browser      Start the window server only; open the printed address yourself
  jarvis calibrate [--seconds N]   Show clap detection levels from the mic (N=12)
  jarvis listen               Listen for one command now (no clap needed)
  jarvis say "<command>"      Run a typed command or question, e.g. "open YouTube"
  jarvis say "<command>" --then "<answer>"  Answer a follow-up, e.g. "play some music" --then "rock"
  jarvis tv setup <ip[:port]> Save the TV address and test the connection
  jarvis tv connect           Connect to the TV over ADB
  jarvis tv status            Show the ADB connection state
  jarvis tv open <app>        Open an app by name, e.g. "open youtube"
  jarvis tv apps [--installed]  List known apps and whether the TV has them
  jarvis tv find <keyword>    Find installed TV packages that contain a word
  jarvis help                 Show this help

Options:
  --tv <ip[:port]>   Use this TV address for this run only
  --no-tts           Do not speak replies
  --config <file>    Use another config file (default: config.json)
  --then "<answer>"   Follow-up answer for "jarvis say" (for mood prompts)
  --no-browser       For "jarvis ui": do not open a browser window
  --install-desktop  For "jarvis ui": add the app menu launcher and exit

Examples:
  ./bin/jarvis tv setup 192.168.1.50
  ./bin/jarvis say "open Sonos"
  ./bin/jarvis say "what is the weather" --no-tts
  ./bin/jarvis say "play some music" --then "rock"
  ./bin/jarvis calibrate --seconds 15

Wake word: clap twice (change clap.claps in config.json), then say a command:
  "Control my TV"  "Open YouTube"  "Go home"  "Volume up"  "Pause"
  "Turn off the TV"  "Exit YouTube"
  "Go to Shorts"  "Open YouTube and go to Shorts"  "Open YouTube Music"
  "Play funny cat videos on YouTube"  "I want to watch something funny"
  "Play some music"  ->  "rock"  (or "jazz", "happy", "bollywood" ...)
  "What's the weather?"  "Will it rain tomorrow in Mumbai?"
  "What time is it?"  "How are you?"  "Tell me a joke"  "Who is Albert Einstein?"
  "Good morning"  "My birthday is on May 7"  "What's on May 7"
  "What's coming up this week"  "Remind me in 10 minutes to call mom"
  "What are my reminders"  "Cancel reminder about call mom"  "Convert 10 km to miles"
  "Suggest some movies"  "Go to NetMirror"  "Play avatar on Netflix"  "Read the TV screen"`);
}

async function runDaemon(config) {
  const daemon = await startDaemon(config, { log });
  return daemon.done;
}

async function runUi(config, flags) {
  if (flags['install-desktop']) {
    const file = installDesktopEntry();
    log(`Desktop app installed: ${file}`);
    log('Look for "J.A.R.V.I.S." in your app menu.');
    return 0;
  }

  let daemon = null;
  const ui = await startUiServer({
    graceMs: 5000,
    onClientGone() {
      log('UI window closed. Stopping.');
      daemon?.stop(0);
    },
  });
  log(`UI ready at ${ui.url}`);
  if (flags['no-browser']) {
    log('Open the address above in a browser. Press Ctrl+C to stop.');
  } else if (!(await openJarvisWindow(ui.url, { log }))) {
    log(`No supported browser found (Chromium or Firefox). Open ${ui.url} in a browser.`);
  }

  let code = 0;
  try {
    daemon = await startDaemon(config, {
      log,
      onEvent(event) {
        if (event.state === 'error') log(`Error: ${event.text}`);
        ui.broadcast(event);
      },
    });
    code = await daemon.done;
  } catch (err) {
    code = 1;
    log(`Error: ${err.message}`);
    ui.broadcast({ state: 'error', text: err.message });
  }
  if (code === 0) ui.broadcast({ state: 'closed' });
  // On an error, keep the window open a few seconds so the message can be read.
  if (code !== 0) await sleep(8000);
  ui.close();
  return code;
}

async function runCalibrate(config, flags) {
  const seconds = Math.max(3, Number(flags.seconds || 12));
  const detector = new DoubleClapDetector(config.clap);
  let triggers = 0;
  let claps = 0;
  let frames = 0;
  let peakRms = 0;
  let lastThreshold = 0;

  log(`Calibration for ${seconds}s. Clap ${config.clap.claps === 1 ? 'once' : 'twice'} now. Talk normally too: speech must not trigger.`);
  await new Promise((resolve) => {
    let capture = null;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      capture?.stop();
      resolve();
    };
    const timer = setTimeout(finish, seconds * 1000);
    try {
      capture = new MicCapture(config, {
        log,
        onFrame(frame) {
          frames++;
          const r = detector.push(frameStats(frame));
          peakRms = Math.max(peakRms, r.rms);
          lastThreshold = r.threshold;
          if (r.clap) {
            claps++;
            log(
              `Clap #${claps}  rms=${r.rms.toFixed(3)} crest=${r.crest.toFixed(1)} hf=${r.hfRatio.toFixed(2)} ` +
                `noise=${r.noiseFloor.toFixed(4)} threshold=${r.threshold.toFixed(3)}`,
            );
          }
          if (r.rejected) {
            log(
              `Loud sound ignored: ${r.rejected}  rms=${r.rms.toFixed(3)} crest=${r.crest.toFixed(1)} ` +
                `hf=${r.hfRatio.toFixed(2)} noise=${r.noiseFloor.toFixed(4)} threshold=${r.threshold.toFixed(3)}`,
            );
          }
          if (r.trigger) {
            triggers++;
            log('>>> WAKE TRIGGER (clap pattern matched)');
          }
        },
        onError(err) {
          console.error(`[jarvis] ${err.message}`);
          finish();
        },
      });
      capture.start();
    } catch (err) {
      console.error(`[jarvis] ${err.message}`);
      finish();
    }
  });

  log(
    `Done. audio=${(frames / 100).toFixed(1)}s claps=${claps} triggers=${triggers} ` +
      `noiseFloor=${detector.noiseFloor.toFixed(4)} threshold=${lastThreshold.toFixed(3)} loudestRms=${peakRms.toFixed(3)}`,
  );
  if (frames === 0) {
    log('No audio came from the microphone. Check PipeWire/PulseAudio input, mic mute, and audio.device in config.json.');
  } else if (claps === 0) {
    log(
      `No claps detected. Clap louder or closer to the mic, or lower clap.minRms (now ${config.clap.minRms}) ` +
        `or clap.noiseFactor (now ${config.clap.noiseFactor}) in config.json.`,
    );
  } else if (triggers === 0) {
    log(
      `Claps were heard but the wake pattern did not match. Clap again within ${config.clap.windowMs} ms ` +
        `(clap.windowMs), or set clap.claps to 1 for a single clap.`,
    );
  } else {
    log('Clap detection works.');
  }
  return triggers > 0 ? 0 : 1;
}

async function runSay(config, positional, flags = {}) {
  const text = positional.slice(1).join(' ').trim();
  if (!text) {
    console.error('Usage: jarvis say "<command>" [--then "<answer>"]');
    return 2;
  }
  const assistant = new Assistant(config, { log });
  log(`Command: "${text}"`);
  let res = await assistant.handleText(text);
  if (res.awaitFollowUp) {
    const answer = typeof flags.then === 'string' ? flags.then.trim() : '';
    if (!answer) {
      log(`Follow-up needed. Run: ./bin/jarvis say "${text}" --then "<your answer>"`);
      return 0;
    }
    log(`You said: "${answer}"`);
    res = await assistant.handleText(answer);
  }
  return res.ok ? 0 : 1;
}

async function runListen(config) {
  const stt = new SpeechToText(config);
  await stt.load();
  const assistant = new Assistant(config, { log });
  const rate = config.audio.sampleRate || 16000;
  const warmupFrames = 50; // 500 ms of room noise before recording

  function recordOnce() {
    let noiseSum = 0;
    let seen = 0;
    let recorder = null;
    return new Promise((resolve) => {
      let capture = null;
      let finished = false;
      const finish = (value) => {
        if (finished) return;
        finished = true;
        capture?.stop();
        resolve(value);
      };
      try {
        capture = new MicCapture(config, {
          log,
          onFrame(frame) {
            if (!recorder) {
              noiseSum += frameStats(frame).rms;
              seen++;
              if (seen >= warmupFrames) {
                const floor = Math.max(0.001, noiseSum / seen);
                recorder = new CommandRecorder(config.listen, { noiseFloor: floor, sampleRate: rate });
              }
              return;
            }
            const r = recorder.process(frame);
            if (r.done) finish(r);
          },
          onError(err) {
            console.error(`[jarvis] ${err.message}`);
            finish({ error: err });
          },
        });
        capture.start();
      } catch (err) {
        console.error(`[jarvis] ${err.message}`);
        resolve({ error: err });
      }
    });
  }

  for (let round = 0; round < 3; round++) {
    log(round === 0 ? 'Listening now. Say your command...' : 'Listening for the answer...');
    const res = await recordOnce();
    if (res.error) {
      stt.close();
      return 1;
    }
    if (res.reason === 'no-speech') {
      log('No speech detected.');
      stt.close();
      return 1;
    }
    const seconds = (res.pcm.length / 2 / rate).toFixed(1);
    log(`Heard ${seconds}s of speech. Transcribing...`);
    const text = await stt.transcribe(res.pcm);
    if (!text) {
      log('I did not catch any words.');
      stt.close();
      return 1;
    }
    log(`You said: "${text}"`);
    const result = await assistant.handleText(text);
    if (result.awaitFollowUp && round < 2) continue;
    stt.close();
    return result.ok ? 0 : 1;
  }
  stt.close();
  return 1;
}

async function runTv(config, flags, positional, configPath) {
  const sub = positional[1];
  let tvConfig = config;

  if (sub === 'setup') {
    const addr = positional[2];
    if (!addr) {
      console.error('Usage: jarvis tv setup <tv-ip[:port]>');
      return 2;
    }
    const { host, port } = parseTvAddress(addr);
    saveConfig({ tv: { host, port } }, { configPath });
    tvConfig = loadConfig({ configPath });
    log(`Saved TV address ${host}:${port} to ${configPath}.`);
    const tv = new TvController(tvConfig, { log });
    try {
      await tv.connect();
      log('Connected to the TV. If the TV showed "Allow USB debugging?", it is now allowed.');
      return 0;
    } catch (err) {
      log(err.message);
      log('Address saved, but the TV is not connected yet. Turn on the TV and network debugging, then run: ./bin/jarvis tv connect');
      return 1;
    }
  }

  const tv = new TvController(tvConfig, { log });

  switch (sub) {
    case 'connect': {
      try {
        await tv.connect();
        log(`TV connected at ${tv.serial}.`);
        return 0;
      } catch (err) {
        console.error(`[jarvis] ${err.message}`);
        return 1;
      }
    }
    case 'status': {
      const state = await tv.getState();
      log(`TV ${tv.serial || '(not set)'}: ${state}`);
      if (state === 'no-host') log('Run: ./bin/jarvis tv setup <tv-ip>');
      return state === 'device' ? 0 : 1;
    }
    case 'apps': {
      let installed = null;
      try {
        installed = await tv.installedPackages();
      } catch (err) {
        log(`Could not read installed apps (${err.message}). Showing the known list only.`);
      }
      for (const app of describeApps(installed)) {
        const mark = app.installed === false ? '-' : '+';
        const suffix = installed && app.installed === false ? '  (not installed)' : '';
        console.log(`${mark} ${app.name.padEnd(20)} ${app.package}${suffix}`);
      }
      if (installed) log(`${installed.size} packages on the TV. Unknown installed apps are matched by words in the package name.`);
      if (flags.installed && installed) {
        for (const pkg of [...installed].sort()) console.log(pkg);
      }
      return 0;
    }
    case 'find': {
      const keyword = positional.slice(2).join(' ').trim().toLowerCase();
      if (!keyword) {
        console.error('Usage: jarvis tv find <keyword>');
        return 2;
      }
      let installed;
      try {
        installed = await tv.installedPackages({ force: true });
      } catch (err) {
        console.error(`[jarvis] ${err.message}`);
        return 1;
      }
      const hits = [...installed].filter((pkg) => pkg.toLowerCase().includes(keyword)).sort();
      if (!hits.length) log(`No installed package contains "${keyword}".`);
      for (const hit of hits) console.log(hit);
      if (hits.length) log('To always open this app by name, add it under "apps" in config.json, e.g. { "My App": "package.name" }.');
      return hits.length ? 0 : 1;
    }
    case 'open': {
      const query = positional.slice(2).join(' ').trim();
      if (!query) {
        console.error('Usage: jarvis tv open <app name>');
        return 2;
      }
      const assistant = new Assistant(tvConfig, { log });
      const res = await assistant.handleText(`open ${query}`);
      return res.ok ? 0 : 1;
    }
    default:
      console.error('Usage: jarvis tv <setup <ip> | connect | status | apps [--installed] | find <keyword> | open <name>>');
      return 2;
  }
}

async function main() {
  let parsed;
  try {
    parsed = parseArgv(process.argv.slice(2));
  } catch (err) {
    console.error(`[jarvis] ${err.message}`);
    return 2;
  }
  const { flags, positional } = parsed;
  const configPath = flags.config || CONFIG_PATH;

  let config;
  try {
    config = loadConfig({ configPath });
  } catch (err) {
    console.error(`[jarvis] ${err.message}`);
    return 2;
  }
  if (flags['no-tts']) config.tts.enabled = false;
  if (flags.tv) {
    try {
      const { host, port } = parseTvAddress(flags.tv);
      config.tv.host = host;
      config.tv.port = port;
    } catch (err) {
      console.error(`[jarvis] ${err.message}`);
      return 2;
    }
  }

  const cmd = positional[0] || 'run';
  if (flags.help || cmd === 'help') {
    printHelp();
    return 0;
  }
  if (cmd === 'run' || cmd === 'start') return runDaemon(config);
  if (cmd === 'ui') return runUi(config, flags);
  if (cmd === 'calibrate') return runCalibrate(config, flags);
  if (cmd === 'say') return runSay(config, positional, flags);
  if (cmd === 'listen') return runListen(config);
  if (cmd === 'tv') return runTv(config, flags, positional, configPath);

  console.error(`[jarvis] Unknown command "${cmd}". Try --help.`);
  return 2;
}

main()
  .then((code) => {
    if (typeof code === 'number' && code !== 0) process.exitCode = code;
  })
  .catch((err) => {
    console.error(`[jarvis] ${err.message}`);
    process.exitCode = 1;
  });
