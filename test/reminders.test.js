import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseCommand } from '../src/intents.js';
import { Assistant } from '../src/assistant.js';
import { ReminderStore } from '../src/reminders.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function tempConfig(dir) {
  return {
    tv: {},
    tts: { enabled: false },
    brain: { enabled: false },
    apps: {},
    memory: { file: path.join(dir, 'memory.json') },
    calendar: { file: path.join(dir, 'calendar.json') },
    reminders: { file: path.join(dir, 'reminders.json') },
  };
}

test('reminder phrases parse durations and clock times', () => {
  let res = parseCommand('remind me in 20 minutes to call mom');
  assert.equal(res.type, 'reminder');
  assert.equal(res.ms, 20 * 60 * 1000);
  assert.equal(res.text, 'call mom');
  assert.equal(res.label, 'in 20 minutes');

  res = parseCommand('set a reminder in an hour to drink water');
  assert.equal(res.type, 'reminder');
  assert.equal(res.ms, 60 * 60 * 1000);
  assert.equal(res.text, 'drink water');
  assert.equal(res.label, 'in 1 hour');

  res = parseCommand('remind me to stretch in 30 seconds');
  assert.equal(res.type, 'reminder');
  assert.equal(res.ms, 30 * 1000);
  assert.equal(res.text, 'stretch');
  assert.equal(res.label, 'in 30 seconds');

  res = parseCommand('remind me in 10 minutes');
  assert.equal(res.type, 'reminder');
  assert.equal(res.text, 'your reminder');

  const now = new Date(2026, 11, 26, 10, 0, 0);
  res = parseCommand('remind me at 6 pm to call mom', { now });
  assert.equal(res.type, 'reminder');
  assert.equal(res.ms, 8 * 60 * 60 * 1000);
  assert.equal(res.text, 'call mom');
  assert.equal(res.label, 'at 6 pm');

  res = parseCommand('remind me at 9 30 am to leave', { now });
  assert.equal(res.ms, 23.5 * 60 * 60 * 1000);
  assert.equal(res.label, 'at 9:30 am');
  assert.equal(res.text, 'leave');

  // Past a day: a clock time that has passed today fires tomorrow.
  res = parseCommand('remind me at 9 am to leave', { now });
  assert.equal(res.ms, 23 * 60 * 60 * 1000);
  assert.equal(res.label, 'at 9 am');
});

test('a reminder beeps and speaks when the time comes', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-rem-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const said = [];
  const beeps = [];
  const assistant = new Assistant(tempConfig(dir), {
    log: () => {},
    speakFn: async (text) => {
      said.push(text);
      return true;
    },
    beepFn: async () => {
      beeps.push(true);
      return true;
    },
    memory: { answer: () => null },
    fetchFn: async () => {
      throw new Error('offline');
    },
  });

  const res = await assistant.handleText('remind me in 1 second to stretch');
  assert.equal(res.ok, true);
  assert.equal(res.spoken, 'Okay, sir. I will remind you in 1 second.');
  assert.equal(beeps.length, 0);
  assert.equal(said.length, 1);

  await sleep(1300);
  assert.equal(beeps.length, 1);
  assert.equal(said.at(-1), 'Reminder, sir. Stretch.');
});

test('reminders are saved, listed, cancelled, and survive a restart', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-rem-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const config = tempConfig(dir);
  const options = {
    log: () => {},
    speakFn: async () => false,
    beepFn: async () => true,
    fetchFn: async () => {
      throw new Error('offline');
    },
  };
  const assistant = new Assistant(config, options);

  let res = await assistant.handleText('remind me in 20 minutes to call mom');
  assert.equal(res.ok, true);
  res = await assistant.handleText('remind me in 40 minutes to drink water');
  assert.equal(res.ok, true);
  assert.ok(fs.existsSync(config.reminders.file), 'reminders.json should be written');

  // A new Assistant (a restart) still has both reminders.
  const restarted = new Assistant(config, options);
  assert.equal(restarted.reminders.list().length, 2);

  res = await restarted.handleText('what are my reminders');
  assert.equal(res.ok, true);
  assert.match(res.spoken, /^You have 2 reminders, sir:/);
  assert.match(res.spoken, /call mom/);
  assert.match(res.spoken, /drink water/);

  res = await restarted.handleText('cancel reminder about call mom');
  assert.equal(res.ok, true);
  assert.equal(res.spoken, 'I cancelled call mom, sir.');
  assert.equal(restarted.reminders.list().length, 1);

  res = await restarted.handleText('cancel all reminders');
  assert.equal(res.ok, true);
  assert.equal(res.spoken, 'I cancelled all your reminders, sir.');
  assert.equal(restarted.reminders.list().length, 0);
  assert.equal(new ReminderStore({ file: config.reminders.file }).list().length, 0);
});

test('a reminder saved before a restart fires, then idle asks to strike it out', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-rem-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const config = tempConfig(dir);
  const store = new ReminderStore({ file: config.reminders.file });
  const entry = store.add({ text: 'stretch', dueAt: Date.now() + 150 });

  const said = [];
  let beeps = 0;
  const assistant = new Assistant(config, {
    log: () => {},
    speakFn: async (text) => {
      said.push(text);
      return true;
    },
    beepFn: async () => {
      beeps++;
      return true;
    },
    fetchFn: async () => {
      throw new Error('offline');
    },
  });

  await sleep(500);
  assert.equal(beeps, 1);
  assert.ok(said.includes('Reminder, sir. Stretch.'));
  assert.equal(new ReminderStore({ file: config.reminders.file }).get(entry.id).status, 'fired');

  const prompt = assistant.nextIdlePrompt();
  assert.equal(prompt.kind, 'reminder');
  assert.match(prompt.spoken, /stretch/);
  assert.match(prompt.spoken, /Shall I strike it out\?/);

  assistant.pending = { type: 'strike', kind: prompt.kind, id: prompt.id };
  const res = await assistant.handleText('yeah yeah');
  assert.equal(res.intent.type, 'strike_yes');
  assert.equal(assistant.reminders.get(entry.id), null);
  assert.equal(assistant.nextIdlePrompt(), null);
});
