// Always-on clap listener: mic -> clap wake -> record -> speech to text -> assistant.
// Shared by console mode (jarvis run) and the desktop UI (jarvis ui).
import { Assistant } from './assistant.js';
import { SpeechToText } from './stt.js';
import { speak, warmUpTts } from './tts.js';
import { MicCapture } from './audio.js';
import { DoubleClapDetector, CommandRecorder, frameStats } from './clap.js';
import { parseCommand } from './intents.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const DEFAULT_WAKE_TEXT = 'Yes, sir? What shall I do for you?';

// onEvent gets plain objects: { state, text?, heard?, followUp?, ready? }.
// States: loading, idle, wake, speaking, listening, thinking, notice, error, closed.
export async function startDaemon(config, { log = console.log, onEvent = () => {} } = {}) {
  const emit = (event) => {
    try {
      onEvent(event);
    } catch {
      // A display callback must never stop the assistant.
    }
  };
  const stt = new SpeechToText(config);
  let state = 'idle';
  let recorder = null;
  let capture = null;
  let shuttingDown = false;
  let resolveExit;
  let idleTimer = null;
  let duckPromise = Promise.resolve();
  let lastWakeTime = 0;
  // If the last wake was within this time, use a short "Yes, sir." instead of the full greeting.
  const WAKE_THRESHOLD_MS = 60 * 1000;
  const exitPromise = new Promise((resolve) => {
    resolveExit = resolve;
  });

  const assistant = new Assistant(config, {
    log,
    speakFn: async (text, cfg, opts) => {
      emit({ state: 'speaking', text });
      return speak(text, cfg, opts);
    },
    onReminderDone: () => {
      // A reminder speaks while the assistant waits; return the window to idle.
      if (state === 'idle') {
        emit({ state: 'idle' });
        scheduleIdlePrompt();
      }
    },
  });
  const detector = new DoubleClapDetector(config.clap);
  const rate = config.audio.sampleRate || 16000;

  function clearIdlePrompt() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  // Check for past events after a quiet spell. A fixedDelay is used for later rechecks.
  function scheduleIdlePrompt(fixedDelay = null) {
    clearIdlePrompt();
    if (config.proactive?.enabled === false || shuttingDown) return;
    const base = Number(config.proactive?.idleDelayMs) || 60000;
    const delay = fixedDelay ?? Math.round(base * (1 + Math.random() * 0.4));
    idleTimer = setTimeout(() => {
      idleTimer = null;
      runIdlePrompt();
    }, delay);
    if (typeof idleTimer.unref === 'function') idleTimer.unref();
  }

  // TV volume duck is disabled: the TV keeps its volume while Jarvis listens.
  function startDuck() {
    duckPromise = Promise.resolve();
  }

  async function restoreTv(options = {}) {
    duckPromise = Promise.resolve();
  }

  function restoreOptionsFor(result) {
    const intent = result?.intent;
    if (intent?.type === 'key' && intent.key === 'MUTE') return { skip: true };
    if (intent?.type === 'key' && (intent.key === 'VOLUME_UP' || intent.key === 'VOLUME_DOWN')) {
      return { volumeChanged: true };
    }
    return {};
  }

  async function shutdown(code = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    clearIdlePrompt();
    capture?.stop();
    stt.close();
    await sleep(50);
    if (code === 0) emit({ state: 'closed' });
    resolveExit(code);
  }

  async function startIdle() {
    await sleep(250);
    detector.reset();
    state = 'idle';
    emit({ state: 'idle' });
    scheduleIdlePrompt();
  }

  async function listenForCommand({ followUp = false } = {}) {
    await sleep(250);
    recorder = new CommandRecorder(config.listen, { noiseFloor: detector.noiseFloor, sampleRate: rate });
    state = 'listening';
    emit({ state: 'listening', followUp });
    log(followUp ? 'Listening for the answer...' : 'Listening...');
  }

  // When Moonshine gives nothing useful, ask Whisper to listen again.
  async function transcribeCommand(pcm) {
    let text = await stt.transcribe(pcm);
    const isUnknown = (t) => !t || parseCommand(t, { pending: assistant.pending, now: new Date() }).type === 'unknown';
    if (isUnknown(text) && config.stt?.secondOpinion !== false) {
      const alt = await stt.transcribeSecondOpinion(pcm);
      if (alt && (!text || !isUnknown(alt))) {
        log(`Second opinion: "${alt}"`);
        text = alt;
      }
    }
    return text;
  }

  async function finishListen(res) {
    if (state !== 'listening') return;
    state = 'busy';
    recorder = null;
    if (res.reason === 'no-speech') {
      log('I did not hear anything.');
      if (assistant.pending) assistant.pending = null;
      emit({ state: 'notice', text: 'I did not hear anything, sir.' });
      await restoreTv();
      await startIdle();
      return;
    }
    emit({ state: 'thinking' });
    let result = null;
    let followUp = false;
    try {
      const seconds = (res.pcm.length / 2 / rate).toFixed(1);
      log(`Heard ${seconds}s of speech. Transcribing...`);
      const text = await transcribeCommand(res.pcm);
      if (!text) {
        log('I did not catch any words.');
        if (assistant.pending) assistant.pending = null;
        emit({ state: 'notice', text: 'I did not catch any words, sir.' });
      } else {
        log(`You said: "${text}"`);
        emit({ state: 'thinking', heard: text });
        result = await assistant.handleText(text);
        if (result?.awaitFollowUp) {
          followUp = true;
        }
      }
    } catch (err) {
      log(`Error: ${err.message}`);
      emit({ state: 'notice', text: 'Something went wrong, sir.' });
    }
    if (followUp) {
      // Keep listening for the answer; the TV stays quiet until the follow-up is done.
      await listenForCommand({ followUp: true });
      return;
    }
    await restoreTv(restoreOptionsFor(result));
    await startIdle();
  }

  async function wake() {
    if (state !== 'idle') return;
    state = 'busy';
    clearIdlePrompt();
    detector.reset();
    startDuck();
    const now = Date.now();
    const recent = lastWakeTime > 0 && now - lastWakeTime < WAKE_THRESHOLD_MS;
    lastWakeTime = now;
    const wakeText = recent ? 'Yes, sir.' : (config.wakeResponse || DEFAULT_WAKE_TEXT);
    emit({ state: 'wake', text: wakeText });
    try {
      await assistant.say(wakeText);
      await listenForCommand();
    } catch (err) {
      log(`Error: ${err.message}`);
      await restoreTv();
      await startIdle();
    }
  }

  // While idle, ask about one past event or reminder and listen for yes or no.
  async function runIdlePrompt() {
    if (state !== 'idle' || shuttingDown) return;
    let prompt = null;
    try {
      prompt = assistant.nextIdlePrompt();
    } catch (err) {
      log(`Could not check past events (${err.message}).`);
    }
    if (!prompt) {
      // Check again later, for example after a date passes at midnight.
      scheduleIdlePrompt(10 * 60 * 1000);
      return;
    }
    state = 'busy';
    clearIdlePrompt();
    detector.reset();
    startDuck();
    assistant.pending = { type: 'strike', kind: prompt.kind, id: prompt.id };
    emit({ state: 'wake', text: prompt.spoken });
    try {
      await assistant.say(prompt.spoken);
      await listenForCommand({ followUp: true });
    } catch (err) {
      log(`Error: ${err.message}`);
      assistant.pending = null;
      await restoreTv();
      await startIdle();
    }
  }

  log('Loading the offline speech model...');
  emit({ state: 'loading' });
  // Load the neural voice in the background so it is ready for the first reply.
  warmUpTts(config, { log });
  await stt.load();
  log(`Speech model ready (${stt.label}).`);

  capture = new MicCapture(config, {
    log,
    onFrame(frame) {
      if (state === 'idle') {
        const r = detector.push(frameStats(frame));
        if (r.trigger) wake();
      } else if (state === 'listening') {
        const r = recorder.process(frame);
        if (r.done) finishListen(r);
      }
      // state === 'busy': frames are dropped so the assistant does not hear itself
    },
    onError(err) {
      console.error(`\n[jarvis] ${err.message}`);
      log(err.message);
      emit({ state: 'error', text: err.message });
      shutdown(1);
    },
  });

  process.once('SIGINT', () => shutdown(0));
  process.once('SIGTERM', () => shutdown(0));

  capture.start();
  const clapText = config.clap.claps === 1 ? 'Clap once' : `Clap ${config.clap.claps} times`;
  log(`Mic ready (${capture.name}). ${clapText} to wake me.`);
  log(
    config.tv.host
      ? `TV: ${config.tv.host}:${config.tv.port} (connects when you ask).`
      : 'TV address is not set yet. Run: ./bin/jarvis tv setup <tv-ip>',
  );
  log('Press Ctrl+C to stop.');
  emit({ state: 'idle', ready: true });
  scheduleIdlePrompt();

  return { stop: (code = 0) => shutdown(code), done: exitPromise };
}
