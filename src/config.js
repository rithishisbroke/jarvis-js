import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG_PATH = process.env.JARVIS_CONFIG || path.join(ROOT, 'config.json');

export const DEFAULTS = {
  tv: {
    host: '',
    port: 5555,
    adb: 'adb',
    // TV volume duck disabled.
    duck: false,
    // Volume while listening is this share of the current volume (0.2 = 20%).
    duckRatio: 0.2,
  },
  audio: {
    // auto: parecord, then arecord, then ffmpeg
    backend: 'auto',
    device: '@DEFAULT_SOURCE@',
    sampleRate: 16000,
    // Audio dropped at the start (capture tools often begin with a pop).
    warmupMs: 400,
    // Optional full override, for example ["parecord","-d","my-mic","--raw","--format=s16le","--rate=16000","--channels=1"]
    command: null,
  },
  clap: {
    // How many claps wake the assistant. 2 = double clap. Set 1 for a single clap.
    claps: 2,
    // Max time between the first clap and the last clap.
    windowMs: 1100,
    // Claps closer than this are treated as one clap (echo).
    minGapMs: 90,
    // A clap must be at least this loud (0..1 of full scale).
    minRms: 0.025,
    // A clap must be this many times louder than the quiet level of the room.
    noiseFactor: 2.0,
    // Peak / RMS. Claps are sharp spikes; speech and music are flatter.
    crestMin: 1.2,
    // High-frequency energy / total energy. Claps are broadband; speech vowels are low.
    minHfRatio: 0.3,
    // A clap must die down within this time. Longer sounds are speech or doors.
    maxBurstMs: 180,
    // Time window used to follow the quiet room noise level.
    noiseWindowMs: 2000,
  },
  listen: {
    // Voice activity thresholds for the command recorder.
    speechRms: 0.02,
    noiseFactor: 2.2,
    // Stop listening this long after speech stops. Shorter = faster replies.
    silenceMs: 600,
    startTimeoutMs: 2000,
    maxSeconds: 7,
    preRollMs: 300,
  },
  stt: {
    // auto: Moonshine base.en (fast), then Whisper base.en, then Vosk small.
    // Set 'moonshine', 'sherpa' (Whisper) or 'vosk' to force one engine.
    engine: 'sherpa',
    // Moonshine base.en in ONNX format (fast, about 0.3-1 s per command)
    moonshineModelDir: 'models/sherpa-onnx-moonshine-base-en-int8',
    // Whisper base.en in ONNX format (backup, accurate, about 3 s per command)
    sherpaModelDir: 'models/sherpa-onnx-whisper-base.en',
    // Vosk small (fast backup model)
    modelDir: 'models/vosk-model-small-en-us-0.15',
    // CPU threads for the speech model. 0 = use a safe default for this CPU.
    numThreads: 0,
    // When Moonshine is unsure, try the same audio again with Whisper.
    secondOpinion: true,
  },
  tts: {
    enabled: true,
    // auto: use the neural Piper voice if its model is there, else espeak-ng.
    engine: 'auto',
    // Neural voice model folder (sherpa-onnx VITS / Piper format).
    modelDir: 'models/sherpa-tts/vits-piper-en_GB-alan-medium-int8',
    // Language code for the neural voice (espeak-ng accent).
    lang: 'en-gb',
    // Speaking speed for the neural voice (1 = normal).
    speed: 1.0,
    // CPU threads for the neural voice (0 = safe default).
    numThreads: 0,
    // espeak-ng fallback settings.
    command: 'espeak-ng',
    voice: 'en-us',
    rate: 170,
    pitch: 45,
  },
  // General questions and weather. Uses free online services (no keys):
  // Pollinations AI, Wikipedia, DuckDuckGo, and wttr.in.
  brain: {
    // Use the internet for weather and open questions. Chat, time, jokes and maths stay local.
    enabled: true,
    // Use the free AI text service for open questions (set false for Wikipedia and DuckDuckGo only).
    ai: true,
    // Allow weather lookups with wttr.in.
    weather: true,
    // City for weather. Empty = guess from the network location.
    location: '',
    // 'c' for Celsius, 'f' for Fahrenheit.
    unit: 'c',
    // Time limit for online lookups (milliseconds).
    timeoutMs: 3000,
  },
  // Login code that NetMirror asks for after some hours.
  netmirror: { otp: '111111' },
  // Extra apps for "open <name>". Example: { "Sonos": "com.sonos.acr", "My IPTV": "com.example.iptv" }
  apps: {},
  // Notes from "remember ...". Empty file = memory.json in this folder.
  memory: { file: '' },
  // Calendar events added by voice. Empty file = calendar.json in this folder.
  calendar: { file: '' },
  // Timed reminders saved across restarts. Empty file = reminders.json in this folder.
  reminders: { file: '' },
  // Ask about past events/reminders while Jarvis is idle.
  proactive: { enabled: true, idleDelayMs: 60000 },
  // Songs for "play my music" / "drop my needle".
  // Use "Title Artist" or { "title": "...", "artist": "..." }.
  myMusic: [{ title: 'Thunderstruck', artist: 'AC/DC' }],
  wakeResponse: 'Yes, sir? What shall I do for you?',
};

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function deepMerge(base, extra) {
  const out = { ...base };
  if (!isPlainObject(extra)) return out;
  for (const [key, value] of Object.entries(extra)) {
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = deepMerge(out[key], value);
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

export function loadConfig({ configPath = CONFIG_PATH } = {}) {
  let fileConfig = {};
  if (fs.existsSync(configPath)) {
    try {
      fileConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch (err) {
      throw new Error(`Config file ${configPath} is not valid JSON: ${err.message}`);
    }
  }
  return deepMerge(structuredClone(DEFAULTS), fileConfig);
}

export function saveConfig(patch, { configPath = CONFIG_PATH } = {}) {
  let current = {};
  if (fs.existsSync(configPath)) {
    try {
      current = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch (err) {
      throw new Error(`Config file ${configPath} is not valid JSON: ${err.message}`);
    }
  }
  const next = deepMerge(current, patch);
  fs.writeFileSync(configPath, JSON.stringify(next, null, 2) + '\n');
  return next;
}

export function parseTvAddress(input) {
  const raw = String(input || '').trim();
  const match = raw.match(/^([A-Za-z0-9][A-Za-z0-9.-]*)(?::(\d{1,5}))?$/);
  if (!match) throw new Error(`Invalid TV address "${input}". Use an IP like 192.168.1.50 or 192.168.1.50:5555.`);
  const host = match[1];
  const port = match[2] ? Number(match[2]) : 5555;
  if (port < 1 || port > 65535) throw new Error(`Invalid port ${port}.`);
  return { host, port };
}
