// Microphone capture. Spawns parecord / arecord / ffmpeg and emits 10 ms PCM
// frames (16-bit signed, mono, 16 kHz by default).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { FRAME_MS } from './clap.js';

export function findBinary(name) {
  if (!name) return null;
  if (name.includes('/')) {
    try {
      fs.accessSync(name, fs.constants.X_OK);
      return name;
    } catch {
      return null;
    }
  }
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // try next directory
    }
  }
  return null;
}

export function buildCaptureCommand(config) {
  const rate = config.audio.sampleRate || 16000;
  if (Array.isArray(config.audio.command) && config.audio.command.length) {
    return { cmd: config.audio.command[0], args: config.audio.command.slice(1), name: config.audio.command[0] };
  }
  const device = config.audio.device || '@DEFAULT_SOURCE@';
  const backend = config.audio.backend || 'auto';
  const order = backend === 'auto' ? ['parecord', 'arecord', 'ffmpeg'] : [backend];

  for (const tool of order) {
    const bin = findBinary(tool);
    if (!bin) continue;
    if (tool === 'parecord') {
      return {
        cmd: bin,
        name: 'parecord',
        args: ['-d', device, '--raw', '--format=s16le', `--rate=${rate}`, '--channels=1', '--latency-msec=50', '--process-time-msec=20'],
      };
    }
    if (tool === 'arecord') {
      return {
        cmd: bin,
        name: 'arecord',
        args: ['-q', '-t', 'raw', '-f', 'S16_LE', '-r', String(rate), '-c', '1', '-D', device.startsWith('@') ? 'default' : device],
      };
    }
    if (tool === 'ffmpeg') {
      return {
        cmd: bin,
        name: 'ffmpeg',
        args: [
          '-hide_banner', '-loglevel', 'error',
          '-f', 'pulse', '-i', device.startsWith('@') ? 'default' : device,
          '-ac', '1', '-ar', String(rate), '-f', 's16le', '-',
        ],
      };
    }
  }
  throw new Error(
    `No microphone capture tool found (tried: ${order.join(', ')}). ` +
      'Install pipewire-pulse / pulseaudio-utils (parecord), alsa-utils (arecord) or ffmpeg, ' +
      'or set audio.command in config.json.',
  );
}

export class MicCapture {
  constructor(config, { onFrame, onError, log = () => {} } = {}) {
    this.config = config;
    this.onFrame = onFrame;
    this.onError = onError;
    this.log = log;
    this.proc = null;
    this.stopping = false;
    this.name = null;
    // Drop the first frames: capture tools often start with a loud pop.
    this.warmupMs = 400;
  }

  start() {
    const { cmd, args, name } = buildCaptureCommand(this.config);
    this.name = name;
    const rate = this.config.audio.sampleRate || 16000;
    const frameBytes = Math.round((rate * FRAME_MS) / 1000) * 2;
    let skipFrames = Math.max(0, Math.round((this.config.audio.warmupMs ?? this.warmupMs) / FRAME_MS));
    this.leftover = Buffer.alloc(0);
    this.stderrTail = '';
    this.stopping = false;

    this.proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });

    this.proc.stderr.on('data', (chunk) => {
      this.stderrTail = (this.stderrTail + chunk.toString()).slice(-500);
    });

    this.proc.stdout.on('data', (chunk) => {
      let buf = this.leftover.length ? Buffer.concat([this.leftover, chunk]) : chunk;
      let offset = 0;
      while (buf.length - offset >= frameBytes) {
        const samples = new Int16Array(frameBytes / 2);
        for (let i = 0; i < samples.length; i++) {
          samples[i] = buf.readInt16LE(offset + i * 2);
        }
        offset += frameBytes;
        if (skipFrames > 0) {
          skipFrames--;
          continue;
        }
        try {
          this.onFrame(samples);
        } catch (err) {
          this.log(`Frame handler error: ${err.message}`);
        }
      }
      this.leftover = buf.subarray(offset);
    });

    this.proc.on('error', (err) => {
      if (this.stopping) return;
      this.onError?.(new Error(`Could not start ${name}: ${err.message}`));
    });

    this.proc.on('exit', (code, signal) => {
      if (this.stopping) return;
      const tail = this.stderrTail.trim();
      this.onError?.(
        new Error(`Microphone capture (${name}) stopped unexpectedly (code ${code}${signal ? `, signal ${signal}` : ''}).${tail ? ` ${tail}` : ''}`),
      );
    });
  }

  stop() {
    this.stopping = true;
    if (this.proc) {
      try {
        this.proc.kill('SIGTERM');
      } catch {
        // already gone
      }
      this.proc = null;
    }
  }
}
