import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Memory } from '../src/memory.js';
import { parseCommand } from '../src/intents.js';
import { Assistant } from '../src/assistant.js';

test('memory saves and recalls the name and facts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-memory-'));
  const file = path.join(dir, 'memory.json');
  try {
    const memory = new Memory({ file });
    assert.match(memory.answer('what is my name'), /do not know your name/i);
    assert.equal(memory.setName('rithish'), 'rithish');
    assert.equal(memory.answer('what is my name'), 'Your name is Rithish, sir.');
    assert.equal(memory.remember('my wifi password is blue123').text, 'your wifi password is blue123');
    assert.equal(memory.answer('what is my wifi password'), 'Your wifi password is blue123, sir.');
    memory.remember('that i like tea');
    const all = memory.answer('what do you remember');
    assert.match(all, /wifi password/);
    assert.match(all, /you like tea/);
    assert.equal(memory.forget('wifi password').count, 1);
    assert.equal(memory.answer('what is my wifi password'), null);
    assert.equal(memory.forget('name').count, 1);
    assert.match(memory.answer('what is my name'), /do not know your name/i);
    // Notes stay on disk for the next run.
    const reloaded = new Memory({ file });
    assert.equal(reloaded.data.facts.length, 1);
    assert.equal(reloaded.data.facts[0].text, 'you like tea');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('remember and forget commands work through the assistant', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-memory-'));
  const file = path.join(dir, 'memory.json');
  try {
    const memory = new Memory({ file });
    const config = { tv: { host: '', port: 5555, adb: 'adb' }, tts: { enabled: false }, brain: { enabled: false }, apps: {} };
    const assistant = new Assistant(config, { log: () => {}, speakFn: async () => false, memory });

    assert.equal(parseCommand('remember my name is Rithish').type, 'remember_name');
    assert.equal(parseCommand('Jarvis, remember that I like tea').type, 'remember_fact');
    assert.equal(parseCommand('forget everything').what, 'all');
    assert.equal(parseCommand('forget my name').what, 'name');
    assert.equal(parseCommand('forget it').type, 'cancel');

    let res = await assistant.handleText('remember my name is Rithish');
    assert.equal(res.ok, true);
    assert.equal(res.spoken, 'I will remember that your name is rithish, sir.');

    res = await assistant.handleText('what is my name');
    assert.equal(res.source, 'memory');
    assert.equal(res.spoken, 'Your name is Rithish, sir.');

    res = await assistant.handleText('remember that I like tea');
    assert.equal(res.spoken, 'I will remember that you like tea, sir.');

    res = await assistant.handleText('what is my favourite colour');
    assert.notEqual(res.source, 'memory');

    res = await assistant.handleText('what do you remember');
    assert.equal(res.source, 'memory');
    assert.match(res.spoken, /you like tea/);

    res = await assistant.handleText('forget my name');
    assert.equal(res.ok, true);
    assert.equal(res.spoken, 'I forgot your name, sir.');

    res = await assistant.handleText('what is my name');
    assert.equal(res.source, 'memory');
    assert.match(res.spoken, /do not know your name/i);

    res = await assistant.handleText('forget everything');
    assert.equal(res.spoken, 'I forgot everything, sir.');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
