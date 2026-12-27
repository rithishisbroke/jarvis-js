import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  Knowledge,
  chatReply,
  cleanSpoken,
  evalMath,
  getWeather,
} from '../src/knowledge.js';
import { detectMood, pickSong, randomMood, MOODS } from '../src/moods.js';
import { convertUnits } from '../src/convert.js';
import { Calendar } from '../src/calendar.js';

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof data === 'string' ? data : JSON.stringify(data)),
  };
}

const WTTR = {
  nearest_area: [{ areaName: [{ value: 'Ballard Estate' }] }],
  current_condition: [
    {
      temp_C: '28',
      temp_F: '82',
      FeelsLikeC: '29',
      FeelsLikeF: '84',
      weatherDesc: [{ value: 'Partly Cloudy' }],
      humidity: '50',
    },
  ],
  weather: [
    {
      mintempC: '21',
      maxtempC: '28',
      mintempF: '70',
      maxtempF: '82',
      hourly: [{ chanceofrain: '10' }, { chanceofrain: '55' }],
    },
    {
      mintempC: '23',
      maxtempC: '29',
      mintempF: '73',
      maxtempF: '84',
      hourly: [{ chanceofrain: '20', weatherDesc: [{ value: 'Light rain' }] }],
    },
  ],
};

test('chat rules reply with personality and sir', () => {
  const fixed = new Date('2026-12-25T14:05:00');
  assert.match(chatReply('how are you', { now: fixed, random: () => 0 }), /sir/);
  assert.match(chatReply('what are you doing', { now: fixed, random: () => 0 }), /TV/);
  assert.equal(chatReply('what time is it', { now: fixed }), 'It is 2:05 pm, sir.');
  assert.match(chatReply('what is the date today', { now: fixed }), /25 December 2026, sir/);
  assert.match(chatReply('tell me a joke', { random: () => 0 }), /scarecrow/);
  assert.match(chatReply('thank you', { random: () => 0 }), /welcome, sir/);
  assert.equal(chatReply('what is the capital of France'), null);
});

test('maths questions are evaluated safely', () => {
  assert.equal(evalMath('what is 5 plus 7'), 'The answer is 12, sir.');
  assert.equal(evalMath('calculate 12 times 12'), 'The answer is 144, sir.');
  assert.equal(evalMath('what is 10 divided by 4'), 'The answer is 2.5, sir.');
  assert.equal(evalMath('what is 2 plus 3 times 4'), 'The answer is 14, sir.');
  assert.equal(evalMath('what is the square root of 81'), 'The answer is 9, sir.');
  assert.equal(evalMath('what is (2 plus 3) times 4'), 'The answer is 20, sir.');
  assert.equal(evalMath('what is 5'), null);
  assert.equal(evalMath('open youtube'), null);
  assert.equal(evalMath('what is 5 plus'), null);
  assert.equal(evalMath('what is process.exit(1)'), null);
});

test('every mood has songs and picks one', () => {
  for (const [key, entry] of Object.entries(MOODS)) {
    assert.ok(entry.songs.length > 0, key);
  }
  const rock = pickSong('rock', { random: () => 0 });
  assert.equal(rock.title, 'Believer');
  assert.equal(rock.artist, 'Imagine Dragons');
  assert.equal(rock.query, 'Believer Imagine Dragons');
  assert.match(pickSong('rock', { random: () => 0.99 }).title, /Centuries/);
  assert.equal(detectMood('I want to hear some rock music'), 'rock');
  assert.equal(detectMood('some lo fi beats'), 'lofi');
  assert.equal(detectMood('funny cat videos'), null);
  assert.ok(MOODS[randomMood({ random: () => 0 })]);
});

test('weather uses wttr.in data and speaks a summary', async () => {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    return jsonResponse(WTTR);
  };
  const res = await getWeather({ city: 'Mumbai', unit: 'c' }, { fetchFn, timeoutMs: 1000 });
  assert.equal(res.ok, true);
  assert.match(calls[0], /^https:\/\/wttr\.in\/Mumbai\?format=j1$/);
  assert.match(res.text, /In Mumbai, it is 28 degrees Celsius and partly cloudy right now, sir\./);
  assert.match(res.text, /feels like 29/i);
  assert.match(res.text, /range is 21 to 28 degrees/i);

  const tomorrow = await getWeather({ city: 'Mumbai', when: 'tomorrow', rain: true }, { fetchFn, timeoutMs: 1000 });
  assert.match(tomorrow.text, /tomorrow/i);
  assert.match(tomorrow.text, /between 23 and 29 degrees Celsius/);
  assert.match(tomorrow.text, /Chance of rain is 20 percent/);

  const f = await getWeather({ city: 'Mumbai', unit: 'f' }, { fetchFn, timeoutMs: 1000 });
  assert.match(f.text, /82 degrees Fahrenheit/);
});

test('weather reports missing places and offline service', async () => {
  let res = await getWeather({ city: 'Nowhere' }, { fetchFn: async () => jsonResponse('Unknown location', 404) });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'not-found');

  res = await getWeather({}, { fetchFn: async () => { throw new Error('no internet'); } });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'offline');
});

test('open questions go to the AI service, with Wikipedia and DuckDuckGo fallback', async () => {
  const aiFetch = async (url) => {
    assert.match(url, /^https:\/\/text\.pollinations\.ai\//);
    return { ok: true, status: 200, text: async () => 'The capital of France is Paris, sir.' };
  };
  const config = { brain: { enabled: true, ai: true, timeoutMs: 1000 } };
  const knowledge = new Knowledge(config, { fetchFn: aiFetch, random: () => 0 });
  let res = await knowledge.answer('what is the capital of France');
  assert.equal(res.ok, true);
  assert.equal(res.source, 'ai');
  assert.equal(res.text, 'The capital of France is Paris, sir.');

  // AI off: Wikipedia search and summary answer "who is" questions.
  const wikiFetch = async (url) => {
    if (url.includes('api.php?action=query&list=search')) {
      return jsonResponse({ query: { search: [{ title: 'Albert Einstein' }] } });
    }
    if (url.includes('page/summary/Albert_Einstein')) {
      return jsonResponse({
        type: 'standard',
        extract: 'Albert Einstein was a German-born theoretical physicist. He developed the theory of relativity. He won the Nobel Prize.',
      });
    }
    return jsonResponse({}, 404);
  };
  const offlineAI = new Knowledge(
    { brain: { enabled: true, ai: false, timeoutMs: 1000 } },
    { fetchFn: wikiFetch, random: () => 0 },
  );
  res = await offlineAI.answer('who is Albert Einstein');
  assert.equal(res.ok, true);
  assert.equal(res.source, 'wikipedia');
  assert.match(res.text, /Albert Einstein was a German-born theoretical physicist\. He developed the theory of relativity, sir\./);

  // No internet and no AI: chat still works, open questions fail softly.
  const offline = new Knowledge(
    { brain: { enabled: true, ai: true, timeoutMs: 1000 } },
    { fetchFn: async () => { throw new Error('offline'); } },
  );
  assert.equal((await offline.answer('how are you')).ok, true);
  res = await offline.answer('what is the tallest mountain');
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'not-found');
});

test('unit conversions work offline', () => {
  assert.equal(convertUnits('convert 10 km to miles'), '10 kilometres is 6.21 miles, sir.');
  assert.equal(convertUnits('how many grams in a pound'), '1 pound is 453.59 grams, sir.');
  assert.equal(convertUnits('what is 100 c in f'), '100 degrees Celsius is 212 degrees Fahrenheit, sir.');
  assert.equal(convertUnits('2 metres to cm'), '2 metres is 200 centimetres, sir.');
  assert.equal(convertUnits('how many centimetres are in 2 metres'), '2 metres is 200 centimetres, sir.');
  assert.equal(convertUnits('convert 1 litre to cups'), '1 litre is 4.23 cups, sir.');
  assert.equal(convertUnits('tell me a joke'), null);
  assert.equal(convertUnits('convert 10 km to kg'), null);
});

test('daily briefing reads time, date and weather', async () => {
  const fixed = new Date(2026, 11, 25, 14, 5, 0); // Friday 25 December 2026
  const knowledge = new Knowledge(
    { brain: { enabled: true, ai: false, location: 'Mumbai', timeoutMs: 1000 } },
    { fetchFn: async () => jsonResponse(WTTR), now: () => fixed, random: () => 0 },
  );
  let res = await knowledge.answer('good morning');
  assert.equal(res.ok, true);
  assert.equal(res.source, 'briefing');
  assert.equal(
    res.text,
    'Good morning, sir. It is 2:05 pm on Friday 25 December 2026. In Mumbai, it is 28 degrees Celsius and partly cloudy.',
  );

  // Offline: the briefing still gives the time and the date.
  const offline = new Knowledge(
    { brain: { enabled: true, ai: false, location: 'Mumbai', timeoutMs: 50 } },
    { fetchFn: async () => { throw new Error('offline'); }, now: () => fixed, random: () => 0 },
  );
  res = await offline.answer('brief me');
  assert.equal(res.ok, true);
  assert.equal(res.source, 'briefing');
  assert.equal(res.text, 'Good afternoon, sir. It is 2:05 pm on Friday 25 December 2026.');
});

test('daily briefing includes today\'s calendar events', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-cal-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fixed = new Date(2026, 11, 25, 14, 5, 0); // Friday 25 December 2026
  const calendar = new Calendar({ file: path.join(dir, 'calendar.json') });
  calendar.add({ text: 'my birthday', month: 12, day: 25, now: fixed });
  calendar.add({ text: 'a party', month: 12, day: 25, now: fixed });

  const knowledge = new Knowledge(
    { brain: { enabled: true, ai: false, location: 'Mumbai', timeoutMs: 1000 } },
    { fetchFn: async () => jsonResponse(WTTR), now: () => fixed, random: () => 0, calendar },
  );
  let res = await knowledge.answer('good morning');
  assert.equal(res.ok, true);
  assert.equal(
    res.text,
    'Good morning, sir. It is 2:05 pm on Friday 25 December 2026. On your calendar today: your birthday and party. In Mumbai, it is 28 degrees Celsius and partly cloudy.',
  );

  const clear = new Knowledge(
    { brain: { enabled: true, ai: false, location: 'Mumbai', timeoutMs: 50 } },
    { fetchFn: async () => { throw new Error('offline'); }, now: () => fixed, calendar: new Calendar({ file: path.join(dir, 'empty.json') }) },
  );
  res = await clear.answer('good morning');
  assert.equal(res.text, 'Good morning, sir. It is 2:05 pm on Friday 25 December 2026. Your calendar is clear today.');
});

test('cleanSpoken removes markdown and keeps two short sentences', () => {
  const out = cleanSpoken('**Paris** is the capital of France. It is on the Seine. It is very old. More text here.');
  assert.equal(out, 'Paris is the capital of France. It is on the Seine.');
  assert.ok(cleanSpoken('word '.repeat(200)).length <= 331);
});
