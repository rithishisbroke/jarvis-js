import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Assistant } from '../src/assistant.js';
import {
  parseUiXml,
  findScreenNode,
  pickMediaCards,
  readMediaTitle,
  screenLabels,
  isLoginScreen,
} from '../src/tv-screen.js';

function nodeTag({ text = '', desc = '', cls = 'android.view.View', bounds, click = false, focused = false }) {
  return (
    `<node index="0" text="${text}" resource-id="" class="${cls}" package="app.netmirror.newtv" ` +
    `content-desc="${desc}" clickable="${click}" enabled="true" focusable="false" ` +
    `focused="${focused}" bounds="${bounds}" />`
  );
}

function xml(...nodes) {
  return `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">${nodes.join('')}</hierarchy>`;
}

const HOME_XML = xml(
  nodeTag({ desc: 'Home', bounds: '[25,233][81,294]', click: true, focused: true }),
  nodeTag({ text: 'Home', cls: 'android.widget.TextView', bounds: '[93,252][81,274]' }),
  nodeTag({ desc: 'All OTT', bounds: '[25,315][81,377]', click: true }),
  nodeTag({ desc: 'Search', bounds: '[25,398][81,459]', click: true }),
  nodeTag({ text: 'Originals', cls: 'android.widget.TextView', bounds: '[117,661][1280,702]' }),
);

const SEARCH_XML = xml(
  nodeTag({ desc: 'Search', bounds: '[25,398][81,459]', click: true }),
  nodeTag({
    text: 'Enter movie and series title..',
    cls: 'android.widget.EditText',
    bounds: '[139,32][1249,101]',
    click: true,
  }),
  nodeTag({ text: 'No Result Found!..................', cls: 'android.widget.TextView', bounds: '[133,245][1253,291]' }),
);

const RESULTS_XML = xml(
  nodeTag({ desc: 'Search', bounds: '[25,398][81,459]', click: true }),
  nodeTag({ text: 'avatar', cls: 'android.widget.EditText', bounds: '[139,32][1249,101]', click: true, focused: true }),
  nodeTag({ text: 'Movies &amp; TV', cls: 'android.widget.TextView', bounds: '[144,133][1253,179]' }),
  nodeTag({ bounds: '[147,203][378,525]', click: true }),
  nodeTag({ bounds: '[399,203][630,525]', click: true }),
  nodeTag({ bounds: '[651,203][881,525]', click: true }),
);

const DETAILS_XML = xml(
  nodeTag({ text: 'Avatar', cls: 'android.widget.TextView', bounds: '[33,348][735,421]' }),
  nodeTag({ text: '2009', cls: 'android.widget.TextView', bounds: '[33,437][93,473]' }),
  nodeTag({ text: 'U/A 13+', cls: 'android.widget.TextView', bounds: '[129,441][199,468]' }),
  nodeTag({ desc: 'English', bounds: '[221,486][297,524]', click: true }),
  nodeTag({ text: 'Former Marine Jake Sully is deployed as an Avatar.', cls: 'android.widget.TextView', bounds: '[33,538][735,593]' }),
  nodeTag({ desc: '▶, Play', bounds: '[33,614][268,686]', click: true, focused: true }),
);

const LOGIN_XML = xml(
  nodeTag({ text: 'Enter Access Code', cls: 'android.widget.TextView', bounds: '[440,200][840,250]' }),
  nodeTag({ text: 'Enter code', cls: 'android.widget.EditText', bounds: '[400,300][880,380]', click: true }),
  nodeTag({ text: 'Login', cls: 'android.widget.Button', bounds: '[540,420][740,480]', click: true }),
);

test('screen dump parsing finds labels, buttons and movie cards', () => {
  const home = parseUiXml(HOME_XML);
  assert.ok(home.length >= 4);
  const search = findScreenNode(home, 'search');
  assert.ok(search);
  assert.deepEqual(search.center, { x: 53, y: 429 });
  assert.ok(screenLabels(home).includes('Home'));
  assert.ok(screenLabels(home).includes('Search'));

  const searchScreen = parseUiXml(SEARCH_XML);
  const field = searchScreen.find((n) => /EditText/.test(n.cls));
  assert.ok(field);
  assert.deepEqual(field.center, { x: 694, y: 67 });

  const results = parseUiXml(RESULTS_XML);
  const cards = pickMediaCards(results);
  assert.equal(cards.length, 3);
  assert.deepEqual(cards[0].center, { x: 263, y: 364 });
  assert.ok(searchScreen.some((n) => /No Result/.test(n.text)));

  const details = parseUiXml(DETAILS_XML);
  assert.equal(readMediaTitle(details), 'Avatar');
  const play = findScreenNode(details, 'play');
  assert.ok(play);
  assert.deepEqual(play.center, { x: 151, y: 650 });

  const login = parseUiXml(LOGIN_XML);
  assert.equal(isLoginScreen(login), true);
  assert.equal(isLoginScreen(parseUiXml(RESULTS_XML)), false);
  assert.equal(isLoginScreen(parseUiXml(SEARCH_XML)), false);
});

function fakeTv({ screens = [], installed = ['app.netmirror.newtv'] } = {}) {
  const calls = { taps: [], texts: [], launched: [], stopped: [], keys: [] };
  let dumpIndex = 0;
  return {
    calls,
    configured: true,
    getState: async () => 'device',
    installedPackages: async () => new Set(installed),
    forceStop: async (pkg) => {
      calls.stopped.push(pkg);
      return true;
    },
    launch: async (pkg) => {
      calls.launched.push(pkg);
      return true;
    },
    dumpScreen: async () => {
      const next = screens[Math.min(dumpIndex, screens.length - 1)];
      dumpIndex++;
      if (next instanceof Error) throw next;
      return next;
    },
    tap: async (x, y) => {
      calls.taps.push({ x, y });
      return true;
    },
    inputText: async (text) => {
      calls.texts.push(text);
      return true;
    },
    press: async (code, { times = 1 } = {}) => {
      for (let i = 0; i < times; i++) calls.keys.push(code);
      return true;
    },
    shell: async () => '',
  };
}

function justwatchResponse(edges) {
  return async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ data: { popularTitles: { edges } } }),
  });
}

function assistantWith(tv, dir, { fetchFn } = {}) {
  const said = [];
  const config = {
    tv: { host: '192.168.1.50', port: 5555, duck: false },
    tts: { enabled: false },
    brain: { enabled: false },
    apps: {},
    memory: { file: path.join(dir, 'memory.json') },
    calendar: { file: path.join(dir, 'calendar.json') },
    reminders: { file: path.join(dir, 'reminders.json') },
    netmirror: { otp: '111111' },
  };
  const assistant = new Assistant(config, {
    log: () => {},
    speakFn: async (text) => {
      said.push(text);
      return false;
    },
    beepFn: async () => true,
    fetchFn:
      fetchFn ||
      (async () => {
        throw new Error('offline');
      }),
    tv,
    sleepFn: async () => {},
  });
  return { assistant, said };
}

test('Assistant opens NetMirror, reads the screen, and searches movies on Netflix', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-screen-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = parseUiXml(HOME_XML);
  const results = parseUiXml(RESULTS_XML);
  const tv = fakeTv({ screens: [home, home, home, home, results] });
  const { assistant } = assistantWith(tv, dir);

  let res = await assistant.handleText('read the TV screen');
  assert.equal(res.ok, true);
  assert.match(res.spoken, /^On the TV screen: Home,/);
  assert.match(res.spoken, /Search/);

  res = await assistant.handleText('click Search');
  assert.equal(res.ok, true);
  assert.equal(res.spoken, 'Tapping Search, sir.');
  assert.deepEqual(tv.calls.taps.at(-1), { x: 53, y: 429 });

  res = await assistant.handleText('suggest some movies');
  assert.equal(res.ok, true);
  assert.equal(res.spoken, 'Opening NetMirror, sir. Here are some movies for you.');
  assert.deepEqual(tv.calls.stopped, ['app.netmirror.newtv']);
  assert.deepEqual(tv.calls.launched, ['app.netmirror.newtv']);

  res = await assistant.handleText('search avatar on netflix');
  assert.equal(res.ok, true);
  assert.equal(res.spoken, 'I found 3 results for avatar on Netflix, sir.');
  assert.equal(res.platform, 'netflix');
  const taps = tv.calls.taps;
  assert.ok(taps.some((p) => p.x === 53 && p.y === 346), 'opens All OTT');
  assert.ok(taps.some((p) => p.x === 391 && p.y === 117), 'chooses Netflix');
  assert.ok(taps.some((p) => p.x === 53 && p.y === 512), 'opens the Search tab');
  assert.ok(taps.some((p) => p.x === 694 && p.y === 67), 'taps the search box');
  assert.deepEqual(tv.calls.texts, ['avatar']);
});

test('Assistant plays the first result on the chosen OTT platform', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-screen-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const screens = [parseUiXml(HOME_XML), parseUiXml(RESULTS_XML), parseUiXml(DETAILS_XML)];
  const tv = fakeTv({ screens });
  const { assistant } = assistantWith(tv, dir);

  const res = await assistant.handleText('play avatar on netflix');
  assert.equal(res.ok, true);
  assert.equal(res.spoken, 'Playing Avatar on Netflix, sir.');
  assert.equal(res.title, 'Avatar');
  assert.ok(tv.calls.taps.some((p) => p.x === 263 && p.y === 364), 'opens the first result');
  assert.ok(tv.calls.taps.some((p) => p.x === 151 && p.y === 650), 'presses Play');
});

test('Assistant reports when NetMirror is missing or has no results', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-screen-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tv = fakeTv({ screens: [parseUiXml(HOME_XML)], installed: [] });
  const { assistant } = assistantWith(tv, dir);

  let res = await assistant.handleText('suggest some movies');
  assert.equal(res.ok, false);
  assert.equal(res.spoken, 'NetMirror is not installed on the TV, sir.');

  const tv2 = fakeTv({ screens: [parseUiXml(HOME_XML), parseUiXml(SEARCH_XML)] });
  const second = assistantWith(tv2, dir).assistant;
  res = await second.handleText('search avatar on netflix');
  assert.equal(res.ok, false);
  assert.equal(res.spoken, 'I could not find avatar on Netflix in NetMirror, sir.');
});

test('Assistant enters the NetMirror login code when the login screen appears', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-screen-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const screens = [parseUiXml(LOGIN_XML), parseUiXml(HOME_XML), parseUiXml(RESULTS_XML)];
  const tv = fakeTv({ screens });
  const { assistant } = assistantWith(tv, dir);

  const res = await assistant.handleText('search avatar on netflix');
  assert.equal(res.ok, true);
  assert.equal(res.spoken, 'I found 3 results for avatar on Netflix, sir.');
  assert.deepEqual(tv.calls.texts, ['111111', 'avatar']);
  assert.ok(tv.calls.keys.includes('KEYCODE_ENTER'));
  assert.ok(
    tv.calls.taps.some((p) => p.x === 640 && p.y === 340),
    'taps the login code box',
  );
});

test('Assistant uses an online lookup to choose the OTT platform', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-screen-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const avatarEdges = [
    {
      node: {
        content: { title: 'Avatar', originalReleaseYear: 2009 },
        offers: [{ package: { clearName: 'JioHotstar' } }],
      },
    },
  ];
  const tv = fakeTv({ screens: [parseUiXml(HOME_XML), parseUiXml(RESULTS_XML)] });
  const { assistant } = assistantWith(tv, dir, { fetchFn: justwatchResponse(avatarEdges) });

  let res = await assistant.handleText('search avatar in netmirror');
  assert.equal(res.ok, true);
  assert.equal(res.spoken, 'I found 3 results for avatar on Hotstar, sir.');
  assert.equal(res.platform, 'hotstar');
  assert.ok(tv.calls.taps.some((p) => p.x === 998 && p.y === 117), 'chooses Hotstar');

  const otherTv = fakeTv({ screens: [parseUiXml(HOME_XML)] });
  const other = assistantWith(otherTv, dir, {
    fetchFn: justwatchResponse([
      { node: { content: { title: 'Dune' }, offers: [{ package: { clearName: 'ZEE5' } }] } },
    ]),
  }).assistant;
  res = await other.handleText('play dune in netmirror');
  assert.equal(res.ok, false);
  assert.equal(res.spoken, 'Sorry sir, your app does not have dune. It is on ZEE5.');
  assert.equal(otherTv.calls.stopped.length, 0);

  const none = assistantWith(fakeTv({ screens: [parseUiXml(HOME_XML)] }), dir, {
    fetchFn: justwatchResponse([{ node: { content: { title: 'Dune' }, offers: [] } }]),
  }).assistant;
  res = await none.handleText('play dune in netmirror');
  assert.equal(res.ok, false);
  assert.equal(res.spoken, 'Sorry sir, dune is not on OTT yet.');
});

test('duckTv lowers the TV volume and restoreTv puts it back', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-duck-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let volume = 14;
  let dropNext = 0;
  const keys = [];
  const tv = {
    configured: true,
    getState: async () => 'device',
    shell: async (cmd) => {
      if (cmd.includes('--get')) return `[V] volume is ${volume} in range [0..100]`;
      throw new Error(`unexpected command ${cmd}`);
    },
    pressFast: async (code, { longpress = false } = {}) => {
      keys.push(code);
      // Simulate a dropped key press from the TV.
      if (dropNext > 0) {
        dropNext--;
        return true;
      }
      const step = longpress ? 4 : 1;
      if (code === 'KEYCODE_VOLUME_UP') volume = Math.min(100, volume + step);
      else if (code === 'KEYCODE_VOLUME_DOWN') volume = Math.max(0, volume - step);
      return true;
    },
  };
  const config = {
    tv: { duck: true, duckRatio: 0.2 },
    tts: { enabled: false },
    brain: { enabled: false },
    apps: {},
    memory: { file: path.join(dir, 'memory.json') },
    calendar: { file: path.join(dir, 'calendar.json') },
    reminders: { file: path.join(dir, 'reminders.json') },
  };
  const assistant = new Assistant(config, {
    log: () => {},
    speakFn: async () => false,
    beepFn: async () => true,
    fetchFn: async () => {
      throw new Error('offline');
    },
    tv,
    sleepFn: async () => {},
  });

  const duck = await assistant.duckTv();
  assert.deepEqual(duck, { original: 14, target: 3, max: 100 });
  assert.equal(volume, 3);
  await assistant.restoreTv();
  assert.equal(volume, 14);

  // A dropped key press is corrected by reading the level again.
  dropNext = 1;
  await assistant.duckTv();
  assert.equal(volume, 3);
  dropNext = 1;
  await assistant.restoreTv();
  assert.equal(volume, 14);

  // If the user changed the volume while the TV was quiet, keep that change.
  await assistant.duckTv();
  assert.equal(volume, 3);
  volume = 13;
  await assistant.restoreTv({ volumeChanged: true });
  assert.equal(volume, 24);

  // Mute: skip the restore and forget the saved level.
  volume = 14;
  await assistant.duckTv();
  await assistant.restoreTv({ skip: true });
  assert.equal(volume, 3);
  assert.equal(await assistant.restoreTv(), false);
  assert.ok(keys.length > 0);
  assert.ok(keys.includes('KEYCODE_VOLUME_DOWN'));
  assert.ok(keys.includes('KEYCODE_VOLUME_UP'));
});
