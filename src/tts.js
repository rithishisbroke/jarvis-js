// Text-to-speech.
// Default (auto): a neural Piper voice that runs offline through sherpa-onnx.
// If its model is missing, fall back to espeak-ng. Generated speech is cached
// in the temp folder so repeated lines (like the wake reply) replay at once.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT } from './config.js';
import { findBinary } from './audio.js';

const require = createRequire(import.meta.url);

const DEFAULT_MODEL_DIR = 'models/sherpa-tts/vits-piper-en_GB-alan-medium-int8';
const CACHE_DIR = path.join(os.tmpdir(), 'jarvis-tts-cache');
const CACHE_MAX = 200;
const SENTENCE_GAP_MS = 120;

let loadedKey = null;
let loaded = null;
let queue = Promise.resolve();

function resolveDir(dir, fallback) {
  const value = dir || fallback;
  return path.isAbsolute(value) ? value : path.join(ROOT, value);
}

function modelFiles(config) {
  const dir = resolveDir(config.tts?.modelDir, DEFAULT_MODEL_DIR);
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir);
  const model = files.find((f) => f.endsWith('.onnx'));
  const tokens = files.find((f) => f.endsWith('tokens.txt'));
  if (!model || !tokens) return null;
  return { dir, model: path.join(dir, model), tokens: path.join(dir, tokens) };
}

async function createEngine(config, { log = () => {} } = {}) {
  const tts = config.tts || {};
  const pref = tts.engine || 'auto';
  if (pref !== 'espeak') {
    const files = modelFiles(config);
    if (!files) {
      if (pref === 'piper') {
        const dir = resolveDir(tts.modelDir, DEFAULT_MODEL_DIR);
        throw new Error(`voice model not found in ${dir}. Run ./install.sh to download it.`);
      }
    } else {
      try {
        const sherpa = require('sherpa-onnx-node');
        const { phonemize } = await import('phonemizer');
        const numThreads = tts.numThreads || Math.max(1, Math.min(2, os.availableParallelism?.() || os.cpus().length || 2));
        const engine = await sherpa.OfflineTts.createAsync({
          model: {
            vits: { model: files.model, tokens: files.tokens },
            numThreads,
            provider: 'cpu',
            debug: 0,
          },
          maxNumSentences: 1,
        });
        return {
          engine: 'piper',
          sherpa,
          tts: engine,
          phonemize,
          sampleRate: engine.sampleRate,
          lang: tts.lang || engine.lang || 'en-gb',
        };
      } catch (err) {
        if (pref === 'piper') throw err;
        log(`Neural voice is not ready (${err.message}). Using espeak-ng.`);
      }
    }
  }
  const command = tts.command || 'espeak-ng';
  const bin = findBinary(command);
  if (!bin) throw new Error('espeak-ng is not installed.');
  return { engine: 'espeak', command: bin };
}

export function warmUpTts(config, { log = () => {} } = {}) {
  return getEngine(config, { log }).catch((err) => {
    log(`Voice is not ready (${err.message}).`);
    return null;
  });
}

function getEngine(config, { log = () => {} } = {}) {
  const tts = config.tts || {};
  const key = [tts.engine || 'auto', resolveDir(tts.modelDir, DEFAULT_MODEL_DIR), tts.lang || '', tts.command || ''].join('|');
  if (loaded && loadedKey === key) return loaded;
  loadedKey = key;
  loaded = createEngine(config, { log }).catch((err) => {
    if (loadedKey === key) {
      loaded = null;
      loadedKey = null;
    }
    throw err;
  });
  return loaded;
}

function cacheFile(config, text) {
  const tts = config.tts || {};
  const pref = tts.engine || 'auto';
  const usingNeural = pref !== 'espeak' && !!modelFiles(config);
  const key = usingNeural
    ? ['piper', tts.modelDir || DEFAULT_MODEL_DIR, tts.lang || '', tts.speed ?? 1, text].join('|')
    : ['espeak', tts.command || 'espeak-ng', tts.voice || 'en-us', tts.rate ?? 170, tts.pitch ?? 45, text].join('|');
  const hash = crypto.createHash('sha1').update(key).digest('hex');
  return path.join(CACHE_DIR, `${hash}.wav`);
}

function pruneCache() {
  try {
    const files = fs
      .readdirSync(CACHE_DIR)
      .filter((f) => f.endsWith('.wav'))
      .map((f) => path.join(CACHE_DIR, f));
    if (files.length <= CACHE_MAX) return;
    files.sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs);
    for (const file of files.slice(0, files.length - CACHE_MAX)) fs.rmSync(file, { force: true });
  } catch {
    // Cache cleanup is optional.
  }
}

function playerFor(file) {
  const candidates = [
    ['paplay', [file]],
    ['pw-play', [file]],
    ['ffplay', ['-nodisp', '-autoexit', '-loglevel', 'quiet', file]],
  ];
  for (const [name, args] of candidates) {
    const bin = findBinary(name);
    if (bin) return { bin, args };
  }
  return null;
}

function playFile(file, { log = () => {} } = {}) {
  return new Promise((resolve) => {
    const player = playerFor(file);
    if (!player) {
      log('No audio player found (paplay, pw-play or ffplay).');
      resolve(false);
      return;
    }
    execFile(player.bin, player.args, { timeout: 120000 }, (err) => {
      if (err) {
        log(`Speech playback failed (${err.code || err.message}).`);
        resolve(false);
        return;
      }
      resolve(true);
    });
  });
}

function speakEspeak(text, config, engine, { log = () => {} } = {}) {
  return new Promise((resolve) => {
    const tts = config.tts || {};
    const args = [
      '-v', tts.voice || 'en-us',
      '-s', String(tts.rate ?? 170),
      '-p', String(tts.pitch ?? 45),
      '--', text,
    ];
    execFile(engine.command, args, { timeout: 60000 }, (err) => {
      if (err) {
        log(`Speech output failed (${err.code || err.message}). Check that espeak-ng is installed.`);
        resolve(false);
        return;
      }
      resolve(true);
    });
  });
}

async function speakNeural(text, config, engine, { log = () => {} } = {}) {
  const file = cacheFile(config, text);
  if (!fs.existsSync(file)) {
    try {
      const sentences = await engine.phonemize(text, engine.lang);
      const sentenceCps = sentences
        .map((s) => Array.from(String(s), (c) => c.codePointAt(0)))
        .filter((cps) => cps.length);
      if (!sentenceCps.length) return false;
      const speed = Number(config.tts?.speed) || 1;
      const gap = Math.round((engine.sampleRate * SENTENCE_GAP_MS) / 1000);
      const chunks = [];
      for (const cps of sentenceCps) {
        const audio = engine.tts.generate({
          text: '',
          generationConfig: { sid: 0, speed, phonemeCodepoints: [cps] },
        });
        if (audio?.samples?.length) chunks.push(audio.samples);
      }
      if (!chunks.length) return false;
      const total = chunks.reduce((n, chunk) => n + chunk.length + gap, 0);
      const samples = new Float32Array(total);
      let offset = 0;
      chunks.forEach((chunk, i) => {
        samples.set(chunk, offset);
        offset += chunk.length + (i < chunks.length - 1 ? gap : 0);
      });
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp.wav`;
      engine.sherpa.writeWave(tmp, { samples, sampleRate: engine.sampleRate });
      fs.renameSync(tmp, file);
      pruneCache();
    } catch (err) {
      log(`Speech output failed (${err.message}).`);
      return false;
    }
  }
  return playFile(file, { log });
}

function writeBeep(file) {
  const rate = 22050;
  const toneMs = 160;
  const gapMs = 90;
  const tones = 2;
  const totalMs = tones * toneMs + (tones - 1) * gapMs;
  const samples = Math.round((rate * totalMs) / 1000);
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    const ms = (i / rate) * 1000;
    const inTone = ms % (toneMs + gapMs) < toneMs;
    const value = inTone ? Math.sin((2 * Math.PI * 880 * i) / rate) * 0.3 : 0;
    data.writeInt16LE(Math.round(value * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(file, Buffer.concat([header, data]));
}

// Two short beeps for reminders. Works offline and needs no model.
export function playBeep({ log = () => {} } = {}) {
  const file = path.join(CACHE_DIR, 'beep.wav');
  try {
    if (!fs.existsSync(file)) writeBeep(file);
  } catch (err) {
    log(`Beep failed (${err.message}).`);
    return Promise.resolve(false);
  }
  return playFile(file, { log });
}

export function speak(text, config, { log = () => {} } = {}) {
  const tts = config.tts || {};
  const clean = String(text ?? '').trim();
  if (!tts.enabled || !clean) return Promise.resolve(false);
  const run = async () => {
    // A repeated neural line plays straight from the cache; no model load needed.
    if ((tts.engine || 'auto') !== 'espeak') {
      const file = cacheFile(config, clean);
      if (fs.existsSync(file)) return playFile(file, { log });
    }
    let engine;
    try {
      engine = await getEngine(config, { log });
    } catch (err) {
      log(`Speech output failed (${err.message}).`);
      return false;
    }
    if (engine.engine === 'espeak') return speakEspeak(clean, config, engine, { log });
    return speakNeural(clean, config, engine, { log });
  };
  const result = queue.then(run, run);
  queue = result.then(() => {}, () => {});
  return result;
}
