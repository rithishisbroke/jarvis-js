import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Assistant } from '../src/assistant.js';
import { Calendar, parseDatePhrase } from '../src/calendar.js';
import { parseCommand } from '../src/intents.js';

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

test('date phrases parse month names, day words and relative days', () => {
  const now = new Date(2026, 11, 26, 10, 0, 0); // 26 December 2026
  assert.deepEqual(parseDatePhrase('february 14', now), { month: 2, day: 14 });
  assert.deepEqual(parseDatePhrase('14th of february', now), { month: 2, day: 14 });
  assert.deepEqual(parseDatePhrase('may 7', now), { month: 5, day: 7 });
  assert.deepEqual(parseDatePhrase('7 may', now), { month: 5, day: 7 });
  assert.deepEqual(parseDatePhrase('february fourteenth', now), { month: 2, day: 14 });
  assert.deepEqual(parseDatePhrase('today', now), { month: 12, day: 26, relative: 'today' });
  assert.deepEqual(parseDatePhrase('tomorrow', now), { month: 12, day: 27, relative: 'tomorrow' });
  assert.equal(parseDatePhrase('netflix', now), null);
  assert.equal(parseDatePhrase('february 30', now), null);
});

test('calendar commands become clear intents', () => {
  const now = new Date(2026, 11, 26, 10, 0, 0);
  const cases = [
    ['my birthday is on May 7', { type: 'calendar_add', text: 'my birthday', month: 5, day: 7, yearly: true }],
    ['public exams are on February 14', { type: 'calendar_add', text: 'public exams', month: 2, day: 14, yearly: false }],
    ['remember that my birthday is on May 7', { type: 'calendar_add', text: 'my birthday', month: 5, day: 7 }],
    ['add a party on February 14', { type: 'calendar_add', text: 'party', month: 2, day: 14 }],
    ['I have an exam on February 14', { type: 'calendar_add', month: 2, day: 14 }],
    ["what's happening on February 14", { type: 'calendar_day', month: 2, day: 14 }],
    ['what is on May 7', { type: 'calendar_day', month: 5, day: 7 }],
    ['what is on today', { type: 'calendar_day', relative: 'today' }],
    ["what's coming up this week", { type: 'calendar_week' }],
    ["what's on my calendar", { type: 'calendar_list' }],
    ['what are my reminders', { type: 'reminders_list' }],
    ['cancel reminder about call mom', { type: 'reminders_cancel', query: 'call mom' }],
    ['cancel all reminders', { type: 'reminders_clear' }],
    ['read the TV screen', { type: 'read_screen' }],
    ['click Search', { type: 'screen_tap', query: 'search' }],
    ['suggest some movies', { type: 'movie_suggest' }],
    ['search avatar in netmirror', { type: 'netmirror_search', query: 'avatar' }],
    ['play avatar on net mirror', { type: 'netmirror_play', query: 'avatar' }],
    ['go to netmirror', { type: 'netmirror_open' }],
    ['open net mirror', { type: 'netmirror_open' }],
    ['search avatar on netflix', { type: 'netmirror_search', query: 'avatar', platform: 'netflix' }],
    ['play avatar on prime video', { type: 'netmirror_play', query: 'avatar', platform: 'prime' }],
    ['play avatar in disney plus hotstar', { type: 'netmirror_play', query: 'avatar', platform: 'hotstar' }],
    ['search avatar on jiohotstar', { type: 'netmirror_search', query: 'avatar', platform: 'hotstar' }],
  ];
  for (const [text, expected] of cases) {
    const got = parseCommand(text, { now });
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(got[key], value, `"${text}" -> ${JSON.stringify(got)}`);
    }
  }
});

test('strike-out follow-up answers parse as yes or no', () => {
  const pending = { type: 'strike', kind: 'calendar', id: 'c1' };
  assert.equal(parseCommand('yes', { pending }).type, 'strike_yes');
  assert.equal(parseCommand('yeah yeah', { pending }).type, 'strike_yes');
  assert.equal(parseCommand('okay do it', { pending }).type, 'strike_yes');
  assert.equal(parseCommand('no', { pending }).type, 'strike_no');
  assert.equal(parseCommand('no keep it', { pending }).type, 'strike_no');
  assert.equal(parseCommand('what is the weather', { pending }).type, 'weather');
});

test('calendar stores events, repeats birthdays, and lists future days', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-cal-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'calendar.json');
  const calendar = new Calendar({ file });
  const now = new Date(2026, 11, 26, 10, 0, 0);

  let res = calendar.add({ text: 'my birthday', month: 5, day: 7, now });
  assert.equal(res.updated, false);
  assert.equal(res.event.text, 'your birthday');
  assert.equal(res.event.yearly, true);
  assert.equal(res.event.year, null);

  res = calendar.add({ text: 'public exams', month: 2, day: 14, now });
  assert.equal(res.updated, false);
  assert.equal(res.event.yearly, false);
  assert.equal(res.event.year, 2027);

  // Adding the same event again updates it instead of duplicating.
  res = calendar.add({ text: 'the public exams', month: 2, day: 14, now });
  assert.equal(res.updated, true);
  assert.equal(calendar.data.events.length, 2);

  assert.equal(calendar.eventsOn(2, 14).length, 1);
  assert.equal(calendar.pastEvents(now).length, 0);

  const week = calendar.upcoming(new Date(2027, 1, 10), { days: 7 });
  assert.equal(week.length, 1);
  assert.equal(week[0].event.text, 'public exams');
  assert.equal(week[0].date.getDate(), 14);

  const list = calendar.upcomingList(now, { limit: 5 });
  assert.ok(list.some((i) => i.event.text === 'your birthday' && i.date.getFullYear() === 2027));

  const past = calendar.pastEvents(new Date(2027, 1, 15));
  assert.equal(past.length, 1);
  assert.equal(past[0].text, 'public exams');
  assert.equal(calendar.keep(past[0].id), true);
  assert.equal(calendar.pastEvents(new Date(2027, 1, 15)).length, 0);
});

test('Assistant adds and reads calendar events', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-cal-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fixed = new Date(2026, 11, 26, 10, 0, 0);
  const assistant = new Assistant(tempConfig(dir), {
    log: () => {},
    speakFn: async () => false,
    beepFn: async () => true,
    fetchFn: async () => {
      throw new Error('offline');
    },
    now: () => fixed,
  });

  let res = await assistant.handleText('public exams are on February 14');
  assert.equal(res.ok, true);
  assert.equal(res.spoken, 'Added public exams on 14 February, sir.');

  res = await assistant.handleText('my birthday is on May 7');
  assert.equal(res.ok, true);
  assert.equal(res.spoken, 'Added your birthday on 7 May, sir.');

  res = await assistant.handleText("what's happening on February 14");
  assert.equal(res.ok, true);
  assert.equal(res.spoken, 'On 14 February: public exams, sir.');

  res = await assistant.handleText('what is on May 7');
  assert.equal(res.spoken, 'On 7 May: your birthday, sir.');

  res = await assistant.handleText('add a party on February 14');
  assert.equal(res.spoken, 'Added party on 14 February, sir.');

  res = await assistant.handleText("what's happening on February 14");
  assert.equal(res.spoken, 'On 14 February: public exams and party, sir.');

  res = await assistant.handleText("what's happening on January 1");
  assert.equal(res.spoken, 'Nothing is on your calendar for 1 January, sir.');

  // The events are on disk for the next run.
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'calendar.json'), 'utf8'));
  assert.equal(saved.events.length, 3);
});

test('idle asks about a past event and removes it only after yes', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-cal-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const config = tempConfig(dir);
  const calendar = new Calendar({ file: config.calendar.file });
  const old = calendar.add({ text: 'old exam', month: 12, day: 25, now: new Date(2026, 11, 20, 10, 0, 0) });
  assert.ok(old.event.year === 2026);

  const fixed = new Date(2026, 11, 26, 10, 0, 0);
  const assistant = new Assistant(config, {
    log: () => {},
    speakFn: async () => false,
    beepFn: async () => true,
    fetchFn: async () => {
      throw new Error('offline');
    },
    now: () => fixed,
  });

  let prompt = assistant.nextIdlePrompt();
  assert.equal(prompt.kind, 'calendar');
  assert.match(prompt.spoken, /old exam/);
  assert.match(prompt.spoken, /25 December/);
  assert.match(prompt.spoken, /Shall I strike it out\?/);

  assistant.pending = { type: 'strike', kind: prompt.kind, id: prompt.id };
  let res = await assistant.handleText('yeah yeah');
  assert.equal(res.intent.type, 'strike_yes');
  assert.equal(res.spoken, 'I struck out old exam, sir.');
  assert.equal(assistant.calendar.eventsOn(12, 25).length, 0);
  assert.equal(new Calendar({ file: config.calendar.file }).eventsOn(12, 25).length, 0);
  assert.equal(assistant.nextIdlePrompt(), null);

  // A "no" keeps the event and stops the question for this session.
  const old2 = assistant.calendar.add({
    text: 'old test',
    month: 12,
    day: 25,
    now: new Date(2026, 11, 20, 10, 0, 0),
  });
  prompt = assistant.nextIdlePrompt();
  assert.equal(prompt.kind, 'calendar');
  assistant.pending = { type: 'strike', kind: prompt.kind, id: prompt.id };
  res = await assistant.handleText('no keep it');
  assert.equal(res.intent.type, 'strike_no');
  assert.equal(res.spoken, 'Okay, sir. I will keep it.');
  assert.equal(assistant.calendar.get(old2.event.id).kept, true);
  assert.equal(assistant.nextIdlePrompt(), null);
});
