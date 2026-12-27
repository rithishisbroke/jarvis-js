import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCommand } from '../src/intents.js';

test('parseCommand maps spoken sentences to actions', () => {
  const cases = [
    ['Control my TV', { type: 'connect' }],
    ['Jarvis, control my TV', { type: 'connect' }],
    ['connect to the tv', { type: 'connect' }],
    ['control my t v', { type: 'connect' }],
    ['open YouTube', { type: 'open_app', query: 'youtube' }],
    ['please open YouTube', { type: 'open_app', query: 'youtube' }],
    ['hoping youtube', { type: 'open_app', query: 'youtube' }],
    ['open Sonos', { type: 'open_app', query: 'sonos' }],
    ['launch the Spotify app on the TV', { type: 'open_app', query: 'spotify' }],
    ['put on Netflix please', { type: 'open_app', query: 'netflix' }],
    ['when you tube', { type: 'open_app', query: 'when you tube' }],
    ['play YouTube', { type: 'open_app', query: 'youtube' }],
    ['play', { type: 'key', key: 'PLAY_PAUSE' }],
    ['pause', { type: 'key', key: 'PLAY_PAUSE' }],
    ['resume', { type: 'key', key: 'PLAY_PAUSE' }],
    ['go home', { type: 'key', key: 'HOME' }],
    ['go back', { type: 'key', key: 'BACK' }],
    ['volume up', { type: 'key', key: 'VOLUME_UP' }],
    ['turn it down', { type: 'key', key: 'VOLUME_DOWN' }],
    ['louder', { type: 'key', key: 'VOLUME_UP' }],
    ['mute', { type: 'key', key: 'MUTE' }],
    ['next track', { type: 'key', key: 'NEXT' }],
    ['skip', { type: 'key', key: 'NEXT' }],
    ['previous', { type: 'key', key: 'PREVIOUS' }],
    ['select', { type: 'key', key: 'SELECT' }],
    ['turn off the TV', { type: 'power_off' }],
    ['tv off', { type: 'power_off' }],
    ['turn on the TV', { type: 'power_on' }],
    ['close Netflix', { type: 'close_app', query: 'netflix' }],
    ['quit the youtube app', { type: 'close_app', query: 'youtube' }],
    ['exit YouTube', { type: 'close_app', query: 'youtube' }],
    ['turn off YouTube', { type: 'close_app', query: 'youtube' }],
    ['help', { type: 'help' }],
    ['Help me', { type: 'help' }],
    ['can you help me', { type: 'help' }],
    ['please help me', { type: 'help' }],
    ['show commands', { type: 'help' }],
    ['what can you do for me', { type: 'help' }],
    ['what can I say', { type: 'help' }],
    ['cancel', { type: 'cancel' }],
    ['never mind', { type: 'cancel' }],
    ['blah', { type: 'unknown' }],
    ['Jarvis', { type: 'presence' }],
    ['hey Jarvis', { type: 'presence' }],
    ['', { type: 'empty' }],
  ];
  for (const [text, expected] of cases) {
    const got = parseCommand(text);
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(got[key], value, `"${text}" -> ${JSON.stringify(got)}`);
    }
  }
});

test('short mis-hearings of "help" still give help, other short words do not', () => {
  for (const text of ['Help!', 'kelp', 'yelp', 'hell', 'how do I use you', 'list commands']) {
    assert.equal(parseCommand(text).type, 'help', text);
  }
  assert.equal(parseCommand('hello').type, 'question');
  assert.equal(parseCommand('help me understand photosynthesis').type, 'question');
  assert.equal(parseCommand('blah').type, 'unknown');
});

test('power and connect commands are not confused with app names', () => {
  assert.equal(parseCommand('turn on the tv').type, 'power_on');
  assert.equal(parseCommand('turn off my tv').type, 'power_off');
  assert.equal(parseCommand('control my tv').type, 'connect');
});

test('play requests play the first YouTube match, search requests open the search page', () => {
  const plays = [
    ['play funny cat videos on youtube', 'funny cat videos'],
    ['watch mr bean on youtube', 'mr bean'],
    ['open youtube and play lofi music', 'lofi music'],
    ['i want to watch funny cat videos', 'funny cat videos'],
    ['i want to see something good', 'trending videos'],
    ['i feel like watching something funny', 'funny videos compilation'],
    ['play something funny', 'funny videos compilation'],
    ['play something random', 'random videos'],
    ['put on funny cat videos', 'funny cat videos'],
    ['play the song kesariya', 'song kesariya'],
  ];
  for (const [text, query] of plays) {
    const got = parseCommand(text);
    assert.equal(got.type, 'youtube_play', `"${text}" -> ${JSON.stringify(got)}`);
    assert.equal(got.query, query, `"${text}" query`);
  }
  const searches = [
    ['search youtube for lofi music', 'lofi music'],
    ['search for lofi music on youtube', 'lofi music'],
    ['find lofi music on youtube', 'lofi music'],
    ['youtube search lofi music', 'lofi music'],
    ['open youtube and search for funny cats', 'funny cats'],
    ['search for space documentaries', 'space documentaries'],
  ];
  for (const [text, query] of searches) {
    const got = parseCommand(text);
    assert.equal(got.type, 'youtube_search', `"${text}" -> ${JSON.stringify(got)}`);
    assert.equal(got.query, query, `"${text}" query`);
  }
});

test('mood phrases play a matching song, and video moods search', () => {
  for (const [text, mood] of [
    ["I'm feeling happy", 'happy'],
    ['feeling sleepy', 'sleep'],
    ['I am feeling stressed', 'relaxing'],
    ['play rock music', 'rock'],
    ['play jazz', 'jazz'],
    ['put on some relaxing music', 'relaxing'],
    ['i want to hear some bollywood music', 'bollywood'],
  ]) {
    const got = parseCommand(text);
    assert.equal(got.type, 'mood_play', `"${text}" -> ${JSON.stringify(got)}`);
    assert.equal(got.mood, mood, `"${text}" mood`);
  }
  const bored = parseCommand('i feel bored');
  assert.equal(bored.type, 'youtube_play');
  assert.equal(bored.query, 'funny videos compilation');
});

test('music requests without a mood ask for the mood', () => {
  for (const text of [
    'play something cool',
    'play some music',
    'play music',
    'play something',
    'i want to hear some music',
    'i want to listen to some music',
    'put on some music',
  ]) {
    assert.equal(parseCommand(text).type, 'mood_prompt', text);
  }
});

test('pending mood turns the next sentence into a mood answer', () => {
  let got = parseCommand('rock', { pending: 'mood' });
  assert.equal(got.type, 'mood_answer');
  assert.equal(got.text, 'rock');
  got = parseCommand('I want rock music', { pending: 'mood' });
  assert.equal(got.type, 'mood_answer');
  assert.equal(parseCommand('never mind', { pending: 'mood' }).type, 'cancel');
});

test('YouTube sections and combined sentences become youtube_section intents', () => {
  const cases = [
    ['go to Shorts', 'shorts'],
    ['open YouTube and go to Shorts', 'shorts'],
    ['open youtube then go to shorts', 'shorts'],
    ['going to shorts', 'shorts'],
    ['show me shorts on youtube', 'shorts'],
    ['open YouTube and play Shorts', 'shorts'],
    ['go to subscriptions', 'subscriptions'],
    ['open my subscriptions', 'subscriptions'],
    ['go to trending', 'trending'],
    ['go to watch later', 'saved'],
    ['open saved videos', 'saved'],
    ['go to library', 'library'],
    ['go to history', 'history'],
    ['go to liked videos', 'liked'],
    ['open youtube music', 'music'],
    ['go to gaming on youtube', 'gaming'],
  ];
  for (const [text, section] of cases) {
    const got = parseCommand(text);
    assert.equal(got.type, 'youtube_section', `"${text}" -> ${JSON.stringify(got)}`);
    assert.equal(got.section, section, `"${text}" section`);
  }
});

test('weather questions become weather intents', () => {
  assert.deepEqual(parseCommand("what's the weather today"), { type: 'weather', city: null, when: 'today', rain: false });
  assert.deepEqual(parseCommand('what is the weather in New Delhi'), {
    type: 'weather',
    city: 'new delhi',
    when: 'today',
    rain: false,
  });
  assert.equal(parseCommand("how's the weather like in London").city, 'london');
  assert.equal(parseCommand('what is the temperature in Mumbai tomorrow').when, 'tomorrow');
  assert.equal(parseCommand("what's the weather in Mumbai tomorrow").when, 'tomorrow');
  const rain = parseCommand('will it rain tomorrow in mumbai');
  assert.equal(rain.type, 'weather');
  assert.equal(rain.rain, true);
  assert.equal(rain.when, 'tomorrow');
  assert.equal(rain.city, 'mumbai');
  assert.equal(parseCommand('is it going to rain').type, 'weather');
  assert.equal(parseCommand('how hot is it in Chennai').city, 'chennai');
});

test('general questions and chat become question intents', () => {
  for (const text of [
    'how are you',
    'what are you doing',
    'what time is it',
    'thanks',
    'tell me a joke',
    'who is Albert Einstein',
    'what is the capital of France',
    'what is 5 plus 7',
    'can you speak Hindi',
    'are you here',
    'Jarvis, are you here?',
    'are you awake',
  ]) {
    const got = parseCommand(text);
    assert.equal(got.type, 'question', `"${text}" -> ${JSON.stringify(got)}`);
  }
});

test('known app names still open the app, not a search', () => {
  assert.equal(parseCommand('open Netflix').type, 'open_app');
  assert.equal(parseCommand('put on netflix').type, 'open_app');
  assert.equal(parseCommand('launch YouTube').type, 'open_app');
  assert.equal(parseCommand('play youtube').type, 'open_app');
  assert.equal(parseCommand('play netflix').type, 'open_app');
  assert.equal(parseCommand('search youtube for netflix').type, 'youtube_search');
  assert.equal(parseCommand('open weather app').type, 'open_app');
});

test('volume by a number of steps maps to repeated volume keys', () => {
  const cases = [
    ['increase volume by 10', 'VOLUME_UP', 10],
    ['increase the volume by 10 points', 'VOLUME_UP', 10],
    ['turn it up by ten', 'VOLUME_UP', 10],
    ['volume up by 5', 'VOLUME_UP', 5],
    ['decrease volume by 10', 'VOLUME_DOWN', 10],
    ['lower the volume by five points', 'VOLUME_DOWN', 5],
    ['turn it down by 3', 'VOLUME_DOWN', 3],
  ];
  for (const [text, key, times] of cases) {
    const got = parseCommand(text);
    assert.equal(got.type, 'key', `"${text}" -> ${JSON.stringify(got)}`);
    assert.equal(got.key, key, text);
    assert.equal(got.times, times, text);
  }
  assert.deepEqual(parseCommand('volume up'), { type: 'key', key: 'VOLUME_UP' });
});

test('"play my music" and "drop my needle" play the favourite song', () => {
  for (const text of ['play my music', 'Jarvis, play my music', 'drop my needle', 'drop the needle', 'play my favourite song']) {
    assert.equal(parseCommand(text).type, 'my_music', text);
  }
  assert.equal(parseCommand('play music').type, 'mood_prompt');
});

test('accent and mis-hearing variants still map to the right action', () => {
  assert.equal(parseCommand('Javis, play my music').type, 'my_music');
  assert.equal(parseCommand('open utube').type, 'open_app');
  assert.equal(parseCommand("what's the whether today").type, 'weather');
  assert.equal(parseCommand('open youtube na').type, 'open_app');
  assert.equal(parseCommand('kindly open netflix').type, 'open_app');
  assert.equal(parseCommand('paws').key, 'PLAY_PAUSE');
  assert.deepEqual(parseCommand('wolume up by 10'), { type: 'key', key: 'VOLUME_UP', times: 10 });
});
