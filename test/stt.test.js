import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { loadConfig, ROOT } from '../src/config.js';
import { SpeechToText, preprocessPcm } from '../src/stt.js';
import { parseCommand } from '../src/intents.js';
import { findApp } from '../src/tv-apps.js';

function synth(dir, text) {
  const wav = path.join(dir, 'cmd.wav');
  const raw = path.join(dir, 'cmd.raw');
  execFileSync('espeak-ng', ['-v', 'en-us', '-s', '160', '-w', wav, text]);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', wav, '-ac', '1', '-ar', '16000', '-f', 's16le', raw]);
  return fs.readFileSync(raw);
}

function toolsReady(t) {
  try {
    execFileSync('espeak-ng', ['--version'], { stdio: 'ignore' });
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    t.skip('espeak-ng or ffmpeg is not installed');
    return false;
  }
}

test('preprocessPcm removes rumble and raises a quiet voice', () => {
  const count = 16000;
  const pcm = Buffer.alloc(count * 2);
  for (let i = 0; i < count; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 300 * i) / 16000) * 1600) + 2000;
    pcm.writeInt16LE(sample, i * 2);
  }
  const out = preprocessPcm(pcm);
  assert.equal(out.length, count);
  let peak = 0;
  let sum = 0;
  for (const value of out) {
    peak = Math.max(peak, Math.abs(value));
    sum += value;
  }
  assert.ok(peak > 0.1 && peak <= 0.99, `peak ${peak}`);
  assert.ok(Math.abs(sum / out.length) < 0.01, 'DC offset should be removed');

  const silence = preprocessPcm(Buffer.alloc(3200));
  assert.ok(silence.every((value) => value === 0));
});

test('Whisper speech recognition turns synthesized speech into commands', async (t) => {
  const modelDir = path.join(ROOT, 'models', 'sherpa-onnx-whisper-base.en');
  if (!fs.existsSync(path.join(modelDir, 'base.en-encoder.int8.onnx'))) {
    t.skip('Whisper model not downloaded (run ./install.sh)');
    return;
  }
  if (!toolsReady(t)) return;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-stt-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const config = loadConfig();
  config.stt.engine = 'sherpa';
  const stt = new SpeechToText(config);
  await stt.load();
  assert.equal(stt.engine, 'sherpa');

  const started = Date.now();
  const text = await stt.transcribe(synth(dir, 'open youtube'));
  const elapsed = Date.now() - started;
  assert.ok(text.length > 0, 'expected recognized text');
  const intent = parseCommand(text);
  assert.equal(intent.type, 'open_app', `recognized "${text}"`);
  assert.equal(findApp(intent.query)?.name, 'YouTube', `recognized "${text}"`);
  console.log(`     espeak "open youtube" -> Whisper "${text}" in ${elapsed} ms`);

  const searchText = await stt.transcribe(synth(dir, 'play funny cat videos on youtube'));
  const searchIntent = parseCommand(searchText);
  assert.equal(searchIntent.type, 'youtube_play', `recognized "${searchText}"`);
  assert.match(searchIntent.query, /funny/, `recognized "${searchText}"`);
  stt.close();
});

test('Moonshine (default engine) turns synthesized speech into commands quickly', async (t) => {
  const modelDir = path.join(ROOT, 'models', 'sherpa-onnx-moonshine-base-en-int8');
  if (!fs.existsSync(path.join(modelDir, 'preprocess.onnx'))) {
    t.skip('Moonshine model not downloaded (run ./install.sh)');
    return;
  }
  if (!toolsReady(t)) return;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-stt-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const config = loadConfig();
  config.stt.engine = 'auto';
  const stt = new SpeechToText(config);
  await stt.load();
  assert.equal(stt.engine, 'moonshine');

  const started = Date.now();
  const text = await stt.transcribe(synth(dir, 'open youtube'));
  const elapsed = Date.now() - started;
  assert.ok(text.length > 0, 'expected recognized text');
  const intent = parseCommand(text);
  assert.equal(intent.type, 'open_app', `recognized "${text}"`);
  assert.equal(findApp(intent.query)?.name, 'YouTube', `recognized "${text}"`);
  console.log(`     espeak "open youtube" -> Moonshine "${text}" in ${elapsed} ms`);
  stt.close();
});

test('Vosk fallback engine still turns synthesized speech into commands', async (t) => {
  const modelDir = path.join(ROOT, 'models', 'vosk-model-small-en-us-0.15');
  if (!fs.existsSync(path.join(modelDir, 'am'))) {
    t.skip('Vosk model not downloaded');
    return;
  }
  if (!toolsReady(t)) return;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-stt-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const config = loadConfig();
  config.stt.engine = 'vosk';
  const stt = new SpeechToText(config);
  await stt.load();
  assert.equal(stt.engine, 'vosk');

  const text = await stt.transcribe(synth(dir, 'open youtube'));
  assert.ok(text.length > 0, 'expected recognized text');
  const intent = parseCommand(text);
  assert.equal(intent.type, 'open_app', `recognized "${text}"`);
  assert.equal(findApp(intent.query)?.name, 'YouTube', `recognized "${text}"`);
  stt.close();
});
