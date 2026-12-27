// Offline speech-to-text.
// Default engine: Moonshine base.en (via sherpa-onnx, ONNX runtime). It is fast
// on a small CPU (about 0.3-1 s per command). Backup engine: Whisper base.en
// (accurate, about 3 s per command). Last fallback: Vosk small.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT } from './config.js';

const require = createRequire(import.meta.url);
const log = (msg) => console.warn(`[stt] ${msg}`);

// Things Whisper sometimes writes when the audio is only noise.
const HALLUCINATIONS = [
  'thank you',
  'thanks',
  'thanks for watching',
  'thank you for watching',
  'please subscribe',
  'like and subscribe',
  'you',
  'bye',
  'bye bye',
  'okay',
  'hmm',
  'uh',
  'um',
  'music',
  'subtitle by',
  'subtitles by',
];

function resolveDir(dir, fallback) {
  const value = dir || fallback;
  return path.isAbsolute(value) ? value : path.join(ROOT, value);
}

function pickModelFile(dir, kind) {
  const files = fs.readdirSync(dir);
  const matches = files
    .filter((f) => f.endsWith('.onnx') && f.includes(kind))
    .sort((a, b) => {
      const ai = a.includes('.int8.') ? 0 : 1;
      const bi = b.includes('.int8.') ? 0 : 1;
      return ai - bi || a.localeCompare(b);
    });
  return matches.length ? path.join(dir, matches[0]) : null;
}

function cleanText(raw) {
  let text = String(raw ?? '')
    .replace(/\[[^\]]*\]/g, ' ') // [BLANK_AUDIO], [Music]
    .replace(/\([^)]*\)/g, ' ') // (music), (laughs)
    .replace(/[♪♫]+/g, ' ')
    .replace(/^[\s\-–—.,]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  const bare = text.toLowerCase().replace(/[.!?,;:]+$/g, '').trim();
  if (!bare) return '';
  if (HALLUCINATIONS.some((h) => bare === h || bare.startsWith(`${h} `))) return '';
  return text;
}

// Clean up recorded speech before recognition: remove low rumble and raise a quiet voice.
export function preprocessPcm(pcm) {
  const count = Math.floor(pcm.length / 2);
  const samples = new Float32Array(count);
  if (!count) return samples;
  const a = 0.98; // high-pass, about 50 Hz at 16 kHz
  let prevIn = 0;
  let prevOut = 0;
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < count; i++) {
    const x = pcm.readInt16LE(i * 2) / 32768;
    const y = x - prevIn + a * prevOut;
    prevIn = x;
    prevOut = y;
    samples[i] = y;
    const abs = Math.abs(y);
    if (abs > peak) peak = abs;
    sumSq += y * y;
  }
  const rms = Math.sqrt(sumSq / count);
  if (peak > 0 && rms > 0) {
    let gain = Math.min(6, 0.12 / rms);
    gain = Math.min(gain, 0.98 / peak);
    if (gain > 1) {
      for (let i = 0; i < count; i++) samples[i] *= gain;
    }
  }
  return samples;
}

export class SpeechToText {
  constructor(config) {
    const stt = config.stt || {};
    const pref = stt.engine || 'auto';
    this.enginePref = pref === 'whisper' ? 'sherpa' : pref;
    this.moonshineDir = resolveDir(stt.moonshineModelDir, 'models/sherpa-onnx-moonshine-base-en-int8');
    this.sherpaDir = resolveDir(stt.sherpaModelDir, 'models/sherpa-onnx-whisper-base.en');
    this.voskDir = resolveDir(stt.modelDir, 'models/vosk-model-small-en-us-0.15');
    this.numThreads = stt.numThreads || Math.max(1, Math.min(4, os.availableParallelism?.() || os.cpus().length || 2));
    this.engine = null;
    this.sherpa = null;
    this.whisper = null;
    this.vosk = null;
    this.secondOpinion = stt.secondOpinion !== false;
  }

  get label() {
    if (this.engine === 'moonshine') return 'Moonshine base.en';
    if (this.engine === 'sherpa') return 'Whisper base.en';
    if (this.engine === 'vosk') return 'Vosk small';
    return 'none';
  }

  moonshineFiles() {
    if (!fs.existsSync(this.moonshineDir)) return null;
    const files = fs.readdirSync(this.moonshineDir);
    const find = (name) => files.find((f) => f.includes(name) && f.endsWith('.onnx'));
    const preprocessor = find('preprocess');
    const encoder = find('encode');
    const uncachedDecoder = find('uncached_decode');
    const cachedDecoder = find('cached_decode');
    const tokens = files.find((f) => f.endsWith('tokens.txt'));
    if (!preprocessor || !encoder || !uncachedDecoder || !cachedDecoder || !tokens) return null;
    const full = (file) => path.join(this.moonshineDir, file);
    return {
      preprocessor: full(preprocessor),
      encoder: full(encoder),
      uncachedDecoder: full(uncachedDecoder),
      cachedDecoder: full(cachedDecoder),
      tokens: full(tokens),
    };
  }

  sherpaReady() {
    return [pickModelFile(this.sherpaDir, 'encoder'), pickModelFile(this.sherpaDir, 'decoder')].every(Boolean);
  }

  async load() {
    if (this.engine) return;
    const order = this.enginePref === 'auto' ? ['moonshine', 'sherpa', 'vosk'] : [this.enginePref];
    const errors = [];
    for (const engine of order) {
      try {
        if (engine === 'moonshine') this.loadMoonshine();
        else if (engine === 'sherpa') this.loadSherpa();
        else if (engine === 'vosk') this.loadVosk();
        else throw new Error(`Unknown speech engine "${engine}". Use "moonshine", "sherpa" (Whisper), "vosk" or "auto".`);
        this.engine = engine;
        return;
      } catch (err) {
        errors.push(`${engine}: ${err.message}`);
        if (this.enginePref !== 'auto') throw err;
        log(`${engine} is not ready (${err.message}). Trying another engine.`);
      }
    }
    throw new Error(`No speech model is ready. ${errors.join(' | ')} Run ./install.sh to download the model.`);
  }

  loadMoonshine() {
    const files = this.moonshineFiles();
    if (!files) {
      throw new Error(`Moonshine model files are missing in ${this.moonshineDir}`);
    }
    let sherpa;
    try {
      sherpa = require('sherpa-onnx-node');
    } catch (err) {
      throw new Error(`sherpa-onnx-node is not installed (${err.message})`);
    }
    this.sherpa = new sherpa.OfflineRecognizer({
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: {
        moonshine: {
          preprocessor: files.preprocessor,
          encoder: files.encoder,
          uncachedDecoder: files.uncachedDecoder,
          cachedDecoder: files.cachedDecoder,
        },
        tokens: files.tokens,
        numThreads: this.numThreads,
        provider: 'cpu',
        debug: 0,
      },
    });
  }

  whisperModelFiles() {
    if (!fs.existsSync(this.sherpaDir)) {
      throw new Error(`model folder not found at ${this.sherpaDir}`);
    }
    const encoder = pickModelFile(this.sherpaDir, 'encoder');
    const decoder = pickModelFile(this.sherpaDir, 'decoder');
    const tokens = fs.readdirSync(this.sherpaDir).find((f) => f.endsWith('tokens.txt'));
    if (!encoder || !decoder || !tokens) {
      throw new Error(`Whisper model files are missing in ${this.sherpaDir}`);
    }
    return { encoder, decoder, tokens };
  }

  buildWhisper() {
    const { encoder, decoder, tokens } = this.whisperModelFiles();
    let sherpa;
    try {
      sherpa = require('sherpa-onnx-node');
    } catch (err) {
      throw new Error(`sherpa-onnx-node is not installed (${err.message})`);
    }
    return new sherpa.OfflineRecognizer({
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: {
        whisper: { encoder, decoder, language: 'en', task: 'transcribe' },
        tokens: path.join(this.sherpaDir, tokens),
        numThreads: this.numThreads,
        provider: 'cpu',
        debug: 0,
      },
    });
  }

  loadSherpa() {
    this.sherpa = this.buildWhisper();
  }

  // Whisper is loaded the first time Moonshine gives a weak result.
  ensureWhisper() {
    if (this.whisper) return this.whisper;
    if (!this.secondOpinion || this.enginePref !== 'auto' || this.engine !== 'moonshine') return null;
    try {
      this.whisper = this.buildWhisper();
      return this.whisper;
    } catch (err) {
      log(`Whisper backup is not ready (${err.message}).`);
      this.secondOpinion = false;
      return null;
    }
  }

  loadVosk() {
    const files = ['am', 'conf', 'graph'];
    if (!fs.existsSync(this.voskDir) || !files.every((f) => fs.existsSync(path.join(this.voskDir, f)))) {
      throw new Error(`Vosk model not found at ${this.voskDir}`);
    }
    // Vosk's native library loads synchronously, so require it here.
    const { VoskModel, VoskConfig } = require('voskify');
    VoskConfig.setLogLevel(-1);
    this.vosk = new VoskModel(this.voskDir);
  }

  decodeWith(recognizer, samples) {
    const stream = recognizer.createStream();
    stream.acceptWaveform({ samples, sampleRate: 16000 });
    recognizer.decode(stream);
    const result = recognizer.getResult(stream);
    return cleanText(result?.text);
  }

  // pcm: Buffer with 16-bit signed LE mono PCM at 16 kHz
  async transcribe(pcm) {
    if (!this.engine) throw new Error('Speech model is not loaded.');
    if (this.engine === 'moonshine' || this.engine === 'sherpa') {
      return this.decodeWith(this.sherpa, preprocessPcm(pcm));
    }
    const recognizer = this.vosk.createRecognizer();
    try {
      await recognizer.acceptWaveform(pcm);
      const result = recognizer.getFinalResult();
      return cleanText(result?.text);
    } finally {
      recognizer.free();
    }
  }

  // Try the same audio again with Whisper when Moonshine is not sure.
  async transcribeSecondOpinion(pcm) {
    if (!this.engine) return '';
    const recognizer = this.ensureWhisper();
    if (!recognizer) return '';
    try {
      return this.decodeWith(recognizer, preprocessPcm(pcm));
    } catch (err) {
      log(`Whisper backup failed (${err.message}).`);
      return '';
    }
  }

  close() {
    this.whisper = null;
    if (this.vosk) {
      try {
        this.vosk.free();
      } catch {
        // ignore double free
      }
      this.vosk = null;
    }
    this.sherpa = null;
    this.engine = null;
  }
}
