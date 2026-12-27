import test from 'node:test';
import assert from 'node:assert/strict';
import { DoubleClapDetector, CommandRecorder, frameStats } from '../src/clap.js';

const SR = 16000;
const FRAME = 160;

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return (s / 4294967296) * 2 - 1;
  };
}

function frameFrom(fn) {
  const arr = new Int16Array(FRAME);
  for (let i = 0; i < FRAME; i++) {
    const v = Math.max(-1, Math.min(1, fn(i)));
    arr[i] = Math.round(v * 32767);
  }
  return arr;
}

function silenceFrames(count) {
  return Array.from({ length: count }, () => new Int16Array(FRAME));
}

function noiseFrames(count, rand, amp = 0.002) {
  return Array.from({ length: count }, () => frameFrom(() => amp * rand()));
}

// 15 ms broadband burst with a very fast decay, plus a sharp first transient.
function clapFrames(rand, amp = 0.8) {
  const frames = [];
  for (let f = 0; f < 2; f++) {
    frames.push(
      frameFrom((i) => {
        const n = f * FRAME + i;
        const t = n / SR;
        return amp * Math.exp(-t / 0.004) * rand() + (n === 0 ? amp * 0.6 : 0);
      }),
    );
  }
  return frames;
}

function toneFrames(count, freq, amp) {
  let n = 0;
  return Array.from({ length: count }, () => frameFrom(() => amp * Math.sin((2 * Math.PI * freq * n++) / SR)));
}

function feed(frames, detector) {
  return frames.map((frame) => detector.push(frameStats(frame)));
}

test('double clap triggers the wake signal exactly once', () => {
  const rand = rng(1234);
  const frames = [
    ...noiseFrames(50, rand),
    ...clapFrames(rand),
    ...noiseFrames(30, rand), // 300 ms gap
    ...clapFrames(rand),
    ...noiseFrames(60, rand),
  ];
  const detector = new DoubleClapDetector();
  const events = feed(frames, detector);
  assert.equal(events.filter((e) => e.clap).length, 2);
  assert.equal(events.filter((e) => e.trigger).length, 1);
  const triggerIndex = events.findIndex((e) => e.trigger);
  assert.ok(triggerIndex > 50 + 2 + 30, `trigger came at frame ${triggerIndex}`);
});

test('one clap does not trigger the double clap wake', () => {
  const rand = rng(7);
  const frames = [...noiseFrames(50, rand), ...clapFrames(rand), ...noiseFrames(120, rand)];
  const detector = new DoubleClapDetector({ claps: 2 });
  const events = feed(frames, detector);
  assert.equal(events.filter((e) => e.clap).length, 1);
  assert.equal(events.filter((e) => e.trigger).length, 0);
});

test('single-clap mode triggers on one clap', () => {
  const rand = rng(8);
  const frames = [...noiseFrames(50, rand), ...clapFrames(rand), ...noiseFrames(60, rand)];
  const detector = new DoubleClapDetector({ claps: 1 });
  const events = feed(frames, detector);
  assert.equal(events.filter((e) => e.trigger).length, 1);
});

test('claps too far apart do not trigger', () => {
  const rand = rng(9);
  const frames = [
    ...noiseFrames(50, rand),
    ...clapFrames(rand),
    ...noiseFrames(120, rand), // 1.2 s gap, window is 0.9 s
    ...clapFrames(rand),
    ...noiseFrames(40, rand),
  ];
  const detector = new DoubleClapDetector();
  const events = feed(frames, detector);
  assert.equal(events.filter((e) => e.trigger).length, 0);
});

test('speech-like tones do not trigger or count as claps', () => {
  const frames = [
    ...silenceFrames(40),
    ...toneFrames(20, 220, 0.3), // 200 ms syllable
    ...silenceFrames(20),
    ...toneFrames(25, 300, 0.35),
    ...silenceFrames(20),
    ...toneFrames(15, 180, 0.3),
    ...silenceFrames(60),
  ];
  const detector = new DoubleClapDetector();
  const events = feed(frames, detector);
  assert.equal(events.filter((e) => e.clap).length, 0);
  assert.equal(events.filter((e) => e.trigger).length, 0);
});

test('short low-frequency thumps are rejected (not broadband enough)', () => {
  const frames = [
    ...silenceFrames(40),
    ...toneFrames(3, 80, 0.7),
    ...silenceFrames(20),
    ...toneFrames(3, 80, 0.7),
    ...silenceFrames(40),
  ];
  const detector = new DoubleClapDetector();
  const events = feed(frames, detector);
  assert.equal(events.filter((e) => e.clap).length, 0);
});

test('steady background noise does not trigger', () => {
  const rand = rng(99);
  const frames = noiseFrames(300, rand, 0.08);
  const detector = new DoubleClapDetector();
  const events = feed(frames, detector);
  assert.equal(events.filter((e) => e.trigger).length, 0);
});

test('claps in a noisy room are detected with the adaptive threshold', () => {
  const rand = rng(4242);
  const amb = 0.085; // room noise RMS about 0.049
  const frames = [
    ...noiseFrames(150, rand, amb),
    ...clapFrames(rand, 0.5),
    ...noiseFrames(25, rand, amb), // 250 ms gap
    ...clapFrames(rand, 0.5),
    ...noiseFrames(80, rand, amb),
  ];
  const detector = new DoubleClapDetector();
  const events = feed(frames, detector);
  assert.equal(events.filter((e) => e.trigger).length, 1);
  assert.ok(events.some((e) => e.clap));
});

test('one clap in a noisy room does not wake the assistant', () => {
  const rand = rng(4243);
  const frames = [...noiseFrames(150, rand, 0.085), ...clapFrames(rand, 0.5), ...noiseFrames(100, rand, 0.085)];
  const detector = new DoubleClapDetector();
  const events = feed(frames, detector);
  assert.equal(events.filter((e) => e.clap).length, 1);
  assert.equal(events.filter((e) => e.trigger).length, 0);
});

test('loud low-pitched thumps are rejected and reported with a reason', () => {
  const frames = [
    ...silenceFrames(40),
    ...toneFrames(3, 80, 0.7),
    ...silenceFrames(20),
    ...toneFrames(3, 80, 0.7),
    ...silenceFrames(40),
  ];
  const detector = new DoubleClapDetector();
  const events = feed(frames, detector);
  assert.equal(events.filter((e) => e.clap).length, 0);
  assert.ok(events.some((e) => e.rejected), 'expected a rejection reason for calibrate');
});

test('CommandRecorder records speech and stops after silence', () => {
  const frames = [
    ...silenceFrames(100),
    ...toneFrames(60, 250, 0.3), // 600 ms speech-like sound
    ...silenceFrames(120),
  ];
  const recorder = new CommandRecorder({ startTimeoutMs: 2000, silenceMs: 800 });
  let done = null;
  for (const frame of frames) {
    const r = recorder.process(frame);
    if (r.done) {
      done = r;
      break;
    }
  }
  assert.ok(done, 'recorder should finish');
  assert.equal(done.reason, 'ok');
  const seconds = done.pcm.length / 2 / SR;
  assert.ok(seconds > 0.9 && seconds < 1.5, `recorded ${seconds}s`);
  // pre-roll + speech must contain loud samples
  assert.ok(done.pcm.some((b) => b !== 0));
});

test('CommandRecorder ends quickly after a pause in a noisy room', () => {
  const rand = rng(55);
  const frames = [
    ...noiseFrames(100, rand, 0.03), // steady room noise, RMS about 0.017
    ...toneFrames(50, 250, 0.15), // 500 ms speech-like sound
    ...noiseFrames(150, rand, 0.03), // 1.5 s of room noise after the words
  ];
  const recorder = new CommandRecorder(
    { startTimeoutMs: 2000, silenceMs: 600, maxSeconds: 7 },
    { noiseFloor: 0.017, sampleRate: SR },
  );
  let done = null;
  for (const frame of frames) {
    const r = recorder.process(frame);
    if (r.done) {
      done = r;
      break;
    }
  }
  assert.ok(done, 'recorder should finish');
  assert.equal(done.reason, 'ok');
  const seconds = done.pcm.length / 2 / SR;
  assert.ok(seconds < 2.0, `recorded ${seconds}s; it should stop soon after the pause`);
});

test('CommandRecorder does not stop in the middle of a sentence', () => {
  const frames = [
    ...silenceFrames(30),
    ...toneFrames(40, 250, 0.3), // first words
    ...silenceFrames(25), // short breathing pause, shorter than silenceMs
    ...toneFrames(40, 250, 0.3), // rest of the sentence
    ...silenceFrames(100),
  ];
  const recorder = new CommandRecorder({ startTimeoutMs: 2000, silenceMs: 600 });
  let done = null;
  for (const frame of frames) {
    const r = recorder.process(frame);
    if (r.done) {
      done = r;
      break;
    }
  }
  assert.ok(done);
  assert.equal(done.reason, 'ok');
  assert.ok(done.pcm.length / 2 / SR > 1.0, 'the whole sentence should be recorded');
});

test('CommandRecorder reports no-speech when the user stays quiet', () => {
  const recorder = new CommandRecorder({ startTimeoutMs: 1500 });
  let done = null;
  for (let i = 0; i < 300 && !done; i++) {
    const r = recorder.process(new Int16Array(FRAME));
    if (r.done) done = r;
  }
  assert.ok(done);
  assert.equal(done.reason, 'no-speech');
});
