// Clap detection and voice-activity recording, working on 16 kHz mono PCM frames.
// A frame is 10 ms = 160 samples.

export const FRAME_MS = 10;

export function frameStats(samples) {
  let sum = 0;
  let peak = 0;
  let diffSum = 0;
  let prev = 0;
  const n = samples.length || 1;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] / 32768;
    sum += v * v;
    const a = Math.abs(v);
    if (a > peak) peak = a;
    const d = v - prev;
    diffSum += d * d;
    prev = v;
  }
  const rms = Math.sqrt(sum / n);
  return { rms, peak, crest: rms > 1e-5 ? peak / rms : 0, hf: Math.sqrt(diffSum / n) };
}

// Detects N sharp claps inside a short time window (default: double clap).
// A clap = sudden rise above the room noise, high peak-to-average ratio, and a
// quick decay. Speech, music and doors are longer than maxBurstMs and are ignored.
//
// The room noise floor is tracked with a rolling low percentile, so steady
// background noise (fans, traffic, mains hum) does not raise the trigger level
// the way a simple average does.
export class DoubleClapDetector {
  constructor(options = {}) {
    this.claps = options.claps ?? 2;
    this.windowMs = options.windowMs ?? 1100;
    this.minGapMs = options.minGapMs ?? 90;
    this.minRms = options.minRms ?? 0.025;
    this.noiseFactor = options.noiseFactor ?? 2.0;
    this.crestMin = options.crestMin ?? 1.2;
    this.minHfRatio = options.minHfRatio ?? 0.3;
    this.maxBurstMs = options.maxBurstMs ?? 180;
    this.noiseWindowMs = options.noiseWindowMs ?? 2000;
    this.frameMs = options.frameMs ?? FRAME_MS;
    this.reset({ keepNoise: false });
  }

  reset({ keepNoise = true } = {}) {
    if (!keepNoise) {
      this.noiseFloor = 0.003;
      this.noiseWindow = [];
      this.totalFrames = 0;
    }
    this.frame = 0;
    this.prevRms = 0;
    this.burst = null;
    this.lastClapFrame = null;
    this.clapFrames = [];
  }

  trackNoise(rms) {
    const window = this.noiseWindow;
    window.push(rms);
    const maxLen = Math.max(10, Math.round(this.noiseWindowMs / this.frameMs));
    if (window.length > maxLen) window.shift();
    // 20th percentile: loud frames (claps, speech, a door) are left out.
    const sorted = [...window].sort((a, b) => a - b);
    const target = Math.max(0.0008, sorted[Math.floor(sorted.length * 0.2)]);
    // Follow the room down quickly and up slowly.
    const rate = target > this.noiseFloor ? 0.02 : 0.25;
    this.noiseFloor += (target - this.noiseFloor) * rate;
  }

  push(stats) {
    const { rms, crest } = stats;
    // High-frequency content: claps are broadband bursts, speech vowels are low.
    const hfRatio = stats.hf !== undefined ? stats.hf / Math.max(rms, 1e-6) : 1;
    const frame = this.frame++;
    this.totalFrames = (this.totalFrames || 0) + 1;

    this.trackNoise(rms);
    const threshold = Math.max(this.minRms, this.noiseFloor * this.noiseFactor);

    let clapDetected = false;
    let trigger = false;
    let rejected = null;

    if (!this.burst) {
      const rising = rms > this.prevRms * 1.5 && rms > this.noiseFloor * 1.5;
      const shaped = crest >= this.crestMin && hfRatio >= this.minHfRatio;
      if (rms >= threshold && rising) {
        if (shaped) {
          this.burst = { startFrame: frame, peak: rms, maxCrest: crest, maxHfRatio: hfRatio };
        } else {
          // Loud onset that fails the shape check. Reported so calibrate can explain it.
          rejected = crest < this.crestMin ? 'flat (crest too low)' : 'low pitch (high-frequency ratio too low)';
        }
      }
    } else {
      const b = this.burst;
      if (rms > b.peak) b.peak = rms;
      if (crest > b.maxCrest) b.maxCrest = crest;
      if (hfRatio > b.maxHfRatio) b.maxHfRatio = hfRatio;
      const elapsedMs = (frame - b.startFrame + 1) * this.frameMs;
      const decayed = rms < Math.max(b.peak * 0.45, this.noiseFloor * 1.3);
      if (decayed || elapsedMs > this.maxBurstMs + this.frameMs) {
        this.burst = null;
        if (!decayed || elapsedMs > this.maxBurstMs + this.frameMs) {
          // Still loud after maxBurstMs: speech, music, a door.
          rejected = 'too long';
        } else if (b.maxCrest < this.crestMin) {
          rejected = 'flat (crest too low)';
        } else if (b.maxHfRatio < this.minHfRatio) {
          rejected = 'low pitch (high-frequency ratio too low)';
        } else {
          const r = this.registerClap(frame);
          clapDetected = r.clap;
          trigger = r.trigger;
        }
      }
    }

    this.prevRms = rms;
    return { trigger, clap: clapDetected, noiseFloor: this.noiseFloor, threshold, rms, crest, hfRatio, rejected };
  }

  registerClap(frame) {
    const gapFromLast = this.lastClapFrame === null ? Infinity : (frame - this.lastClapFrame) * this.frameMs;
    if (gapFromLast < this.minGapMs) {
      // Echo or bounce of the same clap.
      return { clap: false, trigger: false };
    }
    this.lastClapFrame = frame;
    this.clapFrames = this.clapFrames.filter((f) => (frame - f) * this.frameMs <= this.windowMs);
    this.clapFrames.push(frame);
    if (this.clapFrames.length >= this.claps) {
      this.clapFrames = [];
      return { clap: true, trigger: true };
    }
    return { clap: true, trigger: false };
  }
}

// Records one spoken command: waits for speech to start, then stops after a
// short silence. Keeps a little audio before the speech starts so the first
// word is not cut off.
export class CommandRecorder {
  constructor(options = {}, { noiseFloor = 0.003, sampleRate = 16000 } = {}) {
    this.speechRms = options.speechRms ?? 0.02;
    this.noiseFactor = options.noiseFactor ?? 2.2;
    this.noiseFloor = noiseFloor;
    this.silenceMs = options.silenceMs ?? 800;
    this.startTimeoutMs = options.startTimeoutMs ?? 4500;
    this.maxSeconds = options.maxSeconds ?? 8;
    this.preRollFrames = Math.round((options.preRollMs ?? 300) / FRAME_MS);
    this.sampleRate = sampleRate;
    this.bytesPerFrame = Math.round(sampleRate / 100) * 2;

    this.preRoll = [];
    this.captured = [];
    this.started = false;
    this.elapsedMs = 0;
    this.captureMs = 0;
    this.activeMs = 0;
    this.silenceAcc = 0;
    // Average level of the current speech, used to spot pauses even in a noisy room.
    this.speechLevel = 0;
    this.trailingQuiet = 0;
  }

  threshold() {
    return Math.max(this.speechRms, this.noiseFloor * this.noiseFactor);
  }

  // A frame below this level is a pause, not speech.
  quietThreshold() {
    return Math.max(this.noiseFloor * 1.35, this.threshold() * 0.5, this.speechLevel * 0.2);
  }

  process(frame) {
    const stats = frameStats(frame);
    const threshold = this.threshold();
    const active = stats.rms > threshold;
    this.elapsedMs += FRAME_MS;

    if (!this.started) {
      this.preRoll.push(frame);
      if (this.preRoll.length > this.preRollFrames) this.preRoll.shift();
      if (active) {
        this.started = true;
        this.captured = [...this.preRoll];
        this.preRoll = [];
        this.captureMs = this.captured.length * FRAME_MS;
        this.activeMs = FRAME_MS;
        this.silenceAcc = 0;
        this.speechLevel = stats.rms;
        this.trailingQuiet = 0;
      } else if (this.elapsedMs >= this.startTimeoutMs) {
        return { done: true, reason: 'no-speech' };
      }
      return { done: false };
    }

    this.captured.push(frame);
    this.captureMs += FRAME_MS;
    if (stats.rms > threshold) {
      this.speechLevel = this.speechLevel ? this.speechLevel * 0.8 + stats.rms * 0.2 : stats.rms;
      this.activeMs += FRAME_MS;
      this.silenceAcc = 0;
      this.trailingQuiet = 0;
    } else if (stats.rms < this.quietThreshold()) {
      this.silenceAcc += FRAME_MS;
      this.trailingQuiet++;
    } else {
      // Soft speech between the two levels: keep the sentence open.
      this.silenceAcc = 0;
      this.trailingQuiet = 0;
    }

    if (this.silenceAcc >= this.silenceMs) {
      return { done: true, reason: 'ok', pcm: this.pcm() };
    }
    if (this.captureMs >= this.maxSeconds * 1000) {
      return { done: true, reason: 'max', pcm: this.pcm() };
    }
    return { done: false };
  }

  pcm() {
    // Drop most of the trailing silence; keep 200 ms so soft word endings stay.
    const drop = Math.max(0, this.trailingQuiet - 20);
    const frames = drop ? this.captured.slice(0, Math.max(1, this.captured.length - drop)) : this.captured;
    const out = Buffer.alloc(frames.length * this.bytesPerFrame);
    frames.forEach((frame, i) => {
      for (let j = 0; j < frame.length; j++) {
        out.writeInt16LE(frame[j], i * this.bytesPerFrame + j * 2);
      }
    });
    return out;
  }
}
