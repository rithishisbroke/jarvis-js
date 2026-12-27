// Runs commands: turns parsed intent into TV actions and spoken replies.
import { findApp } from './tv-apps.js';
import { parseCommand, KEY_CODES } from './intents.js';
import { TvController, TvError } from './tv.js';
import { speak, playBeep } from './tts.js';
import { Knowledge } from './knowledge.js';
import { Memory } from './memory.js';
import { Calendar, formatDayMonth, formatDateLong } from './calendar.js';
import { ReminderStore } from './reminders.js';
import { findScreenNode, pickMediaCards, readMediaTitle, screenLabels, isLoginScreen, findOtpSubmit } from './tv-screen.js';
import { NETMIRROR_PLATFORMS, lookupStreamingPlatform } from './streaming.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
import { detectMood, pickSong, randomMood } from './moods.js';
import { normalize } from './fuzzy.js';

// "Drop my needle" / "play my music": picks from config.myMusic (or this default).
const DEFAULT_MY_MUSIC = { title: 'Thunderstruck', artist: 'AC/DC', query: 'Thunderstruck AC/DC' };

function myMusicList(config) {
  const raw = Array.isArray(config.myMusic) ? config.myMusic : [];
  const list = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      const title = item.trim();
      list.push({ title, artist: '', query: title });
    } else if (item && typeof item === 'object' && typeof item.title === 'string' && item.title.trim()) {
      const title = item.title.trim();
      const artist = typeof item.artist === 'string' ? item.artist.trim() : '';
      list.push({ title, artist, query: `${title} ${artist}`.trim() });
    }
  }
  return list.length ? list : [DEFAULT_MY_MUSIC];
}

const HELP_TEXT =
  'You can say: open YouTube, go to Shorts, play some music, play a song by name, close YouTube, go home, volume up, pause, or turn off the TV. ' +
  'You can also ask: what is the weather, what time is it, convert 10 km to miles, good morning, what is coming up this week, or tell me a joke. ' +
  'Say "remind me in 10 minutes to call mom", "what are my reminders", "my birthday is on May 7", "what is on May 7", "go to NetMirror", "play avatar on Netflix", or "suggest some movies". ' +
  'Say "remember my name is" and your name, then ask "what is my name", sir.';

const KEY_SPEECH = {
  HOME: 'Going home, sir.',
  BACK: 'Going back, sir.',
  UP: 'Up, sir.',
  DOWN: 'Down, sir.',
  LEFT: 'Left, sir.',
  RIGHT: 'Right, sir.',
  SELECT: 'Okay, sir.',
  VOLUME_UP: 'Volume up, sir.',
  VOLUME_DOWN: 'Volume down, sir.',
  MUTE: 'Muted, sir.',
  PLAY_PAUSE: 'Okay, sir.',
  NEXT: 'Next, sir.',
  PREVIOUS: 'Previous, sir.',
  POWER: 'Power, sir.',
};

const TV_ERROR_SPEECH = {
  'no-host': 'The TV address is not set yet, sir. Run the TV setup command first.',
  unauthorized: 'Please allow USB debugging on the TV screen, sir, then ask me again.',
  offline: 'The TV is offline, sir.',
  disconnected: 'I can not reach the TV, sir. Check that it is on and on the same Wi-Fi.',
  default: 'The TV did not answer, sir.',
};

function speakable(text) {
  return String(text ?? '')
    .replace(/&/g, ' and ')
    .replace(/[/+]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wordCount(text) {
  return String(text ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

function cap(text) {
  const s = String(text ?? '').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

function joinList(items) {
  const list = items.filter(Boolean);
  if (list.length <= 1) return list[0] || '';
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

function formatClock(date) {
  const h = date.getHours() % 12 || 12;
  const m = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${m} ${date.getHours() < 12 ? 'am' : 'pm'}`;
}

function formatReminderWhen(dueAt, now) {
  const d = new Date(dueAt);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const clock = formatClock(d);
  if (day < today) return `passed (${formatDayMonth(d.getMonth() + 1, d.getDate())} at ${clock})`;
  const diffDays = Math.round((day - today) / 86400000);
  if (diffDays === 0) return `today at ${clock}`;
  if (diffDays === 1) return `tomorrow at ${clock}`;
  return `on ${formatDayMonth(d.getMonth() + 1, d.getDate())} at ${clock}`;
}

export class Assistant {
  constructor(
    config,
    {
      log = console.log,
      speakFn = speak,
      fetchFn,
      now,
      random,
      knowledge,
      memory,
      calendar,
      reminders,
      beepFn = playBeep,
      onReminderDone,
      tv,
      sleepFn = sleep,
    } = {},
  ) {
    this.config = config;
    this.log = log;
    this.speakFn = speakFn;
    this.beepFn = beepFn;
    this.onReminderDone = onReminderDone;
    this.sleepFn = sleepFn;
    this.timers = new Set();
    this.nowFn = typeof now === 'function' ? now : () => (now ? new Date(now?.getTime ? now.getTime() : now) : new Date());
    this.tv = tv || new TvController(config, { log, fetchFn });
    this.random = random || Math.random;
    this.calendar = calendar || new Calendar({ file: config.calendar?.file || undefined, log });
    this.reminders = reminders || new ReminderStore({ file: config.reminders?.file || undefined, log });
    this.knowledge =
      knowledge || new Knowledge(config, { fetchFn, now: this.nowFn, random: this.random, calendar: this.calendar });
    this.fetchFn = fetchFn || this.knowledge.fetchFn || globalThis.fetch;
    this.memory = memory || new Memory({ file: config.memory?.file || undefined, log });
    // Set when the assistant asks a follow-up question (for example the mood).
    this.pending = null;
    this.lastMyMusicQuery = '';
    this.tvDuck = null;
    this.askedPrompts = new Set();
    for (const entry of this.reminders.upcomingPending(this.nowFn().getTime())) this.scheduleReminder(entry);
  }

  async say(text) {
    if (!text) return;
    this.log(`Jarvis: ${text}`);
    await this.speakFn(text, this.config, { log: this.log });
  }

  async handleText(text) {
    const intent = parseCommand(text, { pending: this.pending, now: this.nowFn() });
    if (this.pending && intent.type !== 'mood_prompt') this.pending = null;
    try {
      const result = await this.dispatch(intent);
      if (result.spoken) await this.say(result.spoken);
      return { ok: result.ok !== false, intent, ...result };
    } catch (err) {
      this.log(err.message);
      const spoken =
        err instanceof TvError ? TV_ERROR_SPEECH[err.code] || TV_ERROR_SPEECH.default : 'Something went wrong, sir.';
      await this.say(spoken);
      return { ok: false, intent, spoken, error: err.message };
    }
  }

  async resolveApp(query, { requireInstalledList = true } = {}) {
    if (!requireInstalledList) {
      return findApp(query, { customApps: this.config.apps });
    }
    const installed = await this.tv.installedPackages();
    return findApp(query, { installed, customApps: this.config.apps });
  }

  async searchYouTube(query) {
    const yt = await this.resolveApp('youtube');
    if (!yt || yt.installed === false) {
      return { ok: false, spoken: 'YouTube is not installed on the TV, sir.' };
    }
    const res = await this.tv.openYouTubeSearch(query, { pkg: yt.package });
    if (!res.ok) {
      return { ok: false, spoken: 'I could not search on YouTube, sir.' };
    }
    return { ok: true, query, url: res.url, method: res.method };
  }

  async playYouTube(query) {
    const yt = await this.resolveApp('youtube');
    if (!yt || yt.installed === false) {
      return { ok: false, spoken: 'YouTube is not installed on the TV, sir.' };
    }
    const res = await this.tv.openYouTubeVideo(query, { pkg: yt.package });
    if (!res.ok) {
      return { ok: false, spoken: 'I could not play that on YouTube, sir.' };
    }
    return { ok: true, query, url: res.url, videoId: res.videoId, method: res.method };
  }

  async playSong(mood) {
    const pick = pickSong(mood, { random: this.random });
    if (!pick) return { ok: false, spoken: 'I do not know that mood, sir.' };
    const res = await this.playYouTube(pick.query);
    if (!res.ok) return res;
    return {
      ...res,
      mood,
      song: pick,
      spoken: `Playing ${speakable(pick.title)} by ${speakable(pick.artist)}, sir.`,
    };
  }

  async moodAnswer(text) {
    let mood = detectMood(text);
    if (!mood) {
      const t = normalize(text);
      if (
        /^(?:anything|whatever|random|any|surprise me|i (?:don t|do not) (?:know|care)|you (?:choose|pick|decide|select)|your choice|up to you|anything is fine)$/.test(
          t,
        )
      ) {
        mood = randomMood({ random: this.random });
      }
    }
    if (mood) return this.playSong(mood);
    const query = normalize(text)
      .replace(/^(?:play|put on|i (?:want|wanna|would like|d like) (?:to )?(?:hear|listen to|play))\s+/, '')
      .trim();
    if (!query) {
      this.pending = 'mood';
      return { spoken: 'What mood would you like, sir?', awaitFollowUp: true };
    }
    const res = await this.playYouTube(query);
    if (!res.ok) return res;
    return { ...res, spoken: `Playing ${query} on YouTube, sir.` };
  }

  async answerQuestion(text) {
    const remembered = this.memory.answer(text);
    if (remembered) return { ok: true, source: 'memory', spoken: remembered };
    const res = await this.knowledge.answer(text);
    if (res.ok) return { ok: true, source: res.source, spoken: res.text };
    let spoken = 'I could not find an answer for that, sir.';
    if (res.reason === 'disabled') spoken = 'I do not know that one, sir.';
    return { ok: false, spoken, error: res.reason };
  }

  async handleWeather(intent) {
    const res = await this.knowledge.weather({ city: intent.city, when: intent.when, rain: intent.rain });
    if (res.ok) return { ok: true, spoken: res.text, weather: res };
    let spoken = 'I could not find that place, sir.';
    if (res.reason === 'offline') spoken = 'I could not reach the weather service, sir.';
    if (res.reason === 'disabled') spoken = 'Weather lookups are turned off, sir.';
    return { ok: false, spoken, error: res.reason };
  }

  // --- Reminders -----------------------------------------------------------

  scheduleReminder(entry) {
    const delay = Number(entry.dueAt) - this.nowFn().getTime();
    if (!(delay > 0)) return null;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.fireReminder(entry.id);
    }, delay);
    // Do not keep a one-shot CLI command alive for a long reminder.
    if (typeof timer.unref === 'function') timer.unref();
    this.timers.add(timer);
    return timer;
  }

  async fireReminder(id) {
    const entry = this.reminders.get(id);
    if (!entry || entry.status !== 'pending' || entry.dismissed) return;
    this.reminders.markFired(id, this.nowFn().getTime());
    try {
      await this.beepFn({ log: this.log });
    } catch {
      // The beep is optional.
    }
    const line = `Reminder, sir. ${cap(entry.text)}.`;
    await this.say(line);
    try {
      this.onReminderDone?.({ id, text: line });
    } catch {
      // A display callback must never stop the assistant.
    }
  }

  remindersListAnswer() {
    const now = this.nowFn();
    const entries = this.reminders.list();
    if (!entries.length) return { ok: true, reminders: [], spoken: 'You have no reminders, sir.' };
    const parts = entries.slice(0, 6).map((r) => `${r.text} ${formatReminderWhen(r.dueAt, now)}`);
    const extra = entries.length > 6 ? `, and ${entries.length - 6} more` : '';
    const count = `${entries.length} ${entries.length === 1 ? 'reminder' : 'reminders'}`;
    return {
      ok: true,
      reminders: entries,
      spoken: `You have ${count}, sir: ${parts.join('; ')}${extra}.`,
    };
  }

  remindersClearAnswer() {
    const count = this.reminders.clear();
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    return { ok: true, count, spoken: count ? 'I cancelled all your reminders, sir.' : 'You have no reminders, sir.' };
  }

  remindersCancelAnswer(intent) {
    const active = this.reminders.list();
    if (!active.length) return { ok: true, spoken: 'You have no reminders, sir.' };
    if (!intent.query) {
      if (active.length === 1) {
        this.reminders.remove(active[0].id);
        return { ok: true, removed: [active[0]], spoken: `I cancelled the reminder ${active[0].text}, sir.` };
      }
      return {
        ok: false,
        spoken: `You have ${active.length} reminders, sir. Say cancel reminder about, and the name.`,
      };
    }
    const removed = this.reminders.cancelMatching(intent.query);
    if (!removed.length) return { ok: false, spoken: 'I could not find that reminder, sir.' };
    return { ok: true, removed, spoken: `I cancelled ${joinList(removed.map((r) => r.text))}, sir.` };
  }

  // Ask about one past event or reminder while idle, or return null.
  nextIdlePrompt() {
    const now = this.nowFn();
    const past = this.calendar.pastEvents(now).find((e) => !this.askedPrompts.has(`cal:${e.id}`));
    if (past) {
      this.askedPrompts.add(`cal:${past.id}`);
      return {
        kind: 'calendar',
        id: past.id,
        spoken: `Sir, the event ${past.text} on ${formatDayMonth(past.month, past.day)} has already passed. Shall I strike it out?`,
      };
    }
    const reminder = this.reminders.forPrompt(now.getTime()).find((r) => !this.askedPrompts.has(`rem:${r.id}`));
    if (reminder) {
      this.askedPrompts.add(`rem:${reminder.id}`);
      return {
        kind: 'reminder',
        id: reminder.id,
        spoken: `Sir, the reminder ${reminder.text} has passed. Shall I strike it out?`,
      };
    }
    return null;
  }

  // --- Calendar ------------------------------------------------------------

  calendarDayAnswer(intent) {
    const events = this.calendar.eventsOn(intent.month, intent.day);
    const dateLabel = formatDayMonth(intent.month, intent.day);
    if (intent.relative === 'today') {
      if (!events.length) return { ok: true, events: [], spoken: 'Nothing is on your calendar today, sir.' };
      return { ok: true, events, spoken: `Today, ${dateLabel}: ${joinList(events.map((e) => e.text))}, sir.` };
    }
    if (intent.relative === 'tomorrow') {
      if (!events.length) return { ok: true, events: [], spoken: 'Nothing is on your calendar tomorrow, sir.' };
      return { ok: true, events, spoken: `Tomorrow, ${dateLabel}: ${joinList(events.map((e) => e.text))}, sir.` };
    }
    if (!events.length) return { ok: true, events: [], spoken: `Nothing is on your calendar for ${dateLabel}, sir.` };
    return { ok: true, events, spoken: `On ${dateLabel}: ${joinList(events.map((e) => e.text))}, sir.` };
  }

  calendarWeekAnswer() {
    const items = this.calendar.upcoming(this.nowFn(), { days: 7 });
    if (!items.length) return { ok: true, events: [], spoken: 'Nothing is coming up in the next seven days, sir.' };
    const parts = items.slice(0, 6).map(({ event, date }) => `${formatDateLong(date)}: ${event.text}`);
    const extra = items.length > 6 ? `, and ${items.length - 6} more` : '';
    return {
      ok: true,
      events: items.map((i) => i.event),
      spoken: `Coming up: ${parts.join('; ')}${extra}, sir.`,
    };
  }

  calendarListAnswer() {
    const items = this.calendar.upcomingList(this.nowFn(), { limit: 8 });
    if (!items.length) return { ok: true, events: [], spoken: 'Your calendar is clear, sir.' };
    const parts = items.map(({ event, date }) => `${formatDateLong(date)}: ${event.text}`);
    return {
      ok: true,
      events: items.map((i) => i.event),
      spoken: `On your calendar: ${parts.join('; ')}, sir.`,
    };
  }

  calendarAddAnswer(intent) {
    const res = this.calendar.add({
      text: intent.text,
      month: intent.month,
      day: intent.day,
      year: intent.year,
      yearly: intent.yearly,
      now: this.nowFn(),
    });
    if (!res) return { ok: false, spoken: 'I did not catch that event, sir.' };
    const dateLabel = formatDayMonth(res.event.month, res.event.day);
    const spoken = res.updated
      ? `I updated ${res.event.text} on ${dateLabel}, sir.`
      : `Added ${res.event.text} on ${dateLabel}, sir.`;
    return { ok: true, event: res.event, updated: res.updated, spoken };
  }

  // --- TV screen and NetMirror ---------------------------------------------

  async readScreenAnswer() {
    const nodes = await this.tv.dumpScreen();
    const labels = screenLabels(nodes);
    if (!labels.length) return { ok: false, spoken: 'I could not read the TV screen, sir.' };
    return { ok: true, labels, spoken: `On the TV screen: ${labels.join(', ')}, sir.` };
  }

  async tapScreenAnswer(intent) {
    const nodes = await this.tv.dumpScreen();
    let node = findScreenNode(nodes, intent.query);
    if (!node) node = findScreenNode(nodes, intent.query, { clickable: false });
    if (!node) return { ok: false, spoken: `I could not find ${intent.query} on the TV screen, sir.` };
    await this.tv.tap(node.center.x, node.center.y);
    const label = node.text || node.desc || intent.query;
    return { ok: true, target: label, spoken: `Tapping ${label}, sir.` };
  }

  async launchNetMirror({ ready = true } = {}) {
    const app = await this.resolveApp('netmirror');
    if (!app || app.installed === false) return { ok: false, missing: true };
    await this.tv.forceStop(app.package);
    let launched = false;
    if (typeof this.tv.startActivity === 'function') {
      try {
        // am start -W returns when the first screen draws.
        launched = await this.tv.startActivity('app.netmirror.newtv/.MainActivity');
      } catch (err) {
        this.log(`Direct start of NetMirror failed (${err.message}); trying the launcher.`);
      }
    }
    if (!launched) {
      launched = await this.tv.launch(app.package);
      if (!launched) return { ok: false, missing: false };
      await this.sleepFn(2800);
      return { ok: true, app };
    }
    // NetMirror shows its Home screen about 6 seconds before taps register.
    // "Suggest some movies" only shows the screen, so it can return sooner.
    await this.sleepFn(ready ? 6500 : 1200);
    return { ok: true, app };
  }

  netMirrorFail(res) {
    return res?.missing
      ? { ok: false, spoken: 'NetMirror is not installed on the TV, sir.' }
      : { ok: false, spoken: 'I could not open NetMirror, sir.' };
  }

  // Type the NetMirror login code (111111 by default) on a login screen.
  async solveNetMirrorOtp(nodes) {
    const raw = String(this.config.netmirror?.otp ?? '111111').replace(/\D/g, '');
    const otp = raw || '111111';
    const field = nodes.find((n) => /EditText/i.test(n.cls));
    if (field) {
      await this.tv.tap(field.center.x, field.center.y);
      await this.sleepFn(350);
      if (field.text && !/enter|code|otp|pin|password/i.test(field.text) && typeof this.tv.press === 'function') {
        // Clear text left by a missed tap before the login screen appeared.
        await this.tv.press('KEYCODE_DEL', { times: 20 });
      }
      await this.tv.inputText(otp);
      await this.sleepFn(350);
      if (typeof this.tv.press === 'function') await this.tv.press('KEYCODE_ENTER');
      await this.sleepFn(800);
      return { ok: true };
    }
    const digits = nodes.filter((n) => n.clickable && /^\d$/.test(String(n.text || n.desc || '').trim()));
    if (!digits.length) return { ok: false };
    for (const ch of otp) {
      const btn = digits.find((n) => String(n.text || n.desc || '').trim() === ch);
      if (!btn) continue;
      await this.tv.tap(btn.center.x, btn.center.y);
      await this.sleepFn(150);
    }
    return { ok: true };
  }

  // Enter the NetMirror login code if a login screen is visible.
  async checkNetMirrorLogin(nodes) {
    if (!isLoginScreen(nodes)) return { ok: true, nodes, loggedIn: false };
    const solved = await this.solveNetMirrorOtp(nodes);
    if (!solved.ok) {
      return { ok: false, nodes, spoken: 'NetMirror is asking for a login code, sir, and I could not enter it.' };
    }
    await this.sleepFn(1200);
    let after = await this.tv.dumpScreen();
    if (isLoginScreen(after)) {
      const submit = findOtpSubmit(after);
      if (submit) {
        await this.tv.tap(submit.center.x, submit.center.y);
        await this.sleepFn(1500);
        after = await this.tv.dumpScreen();
      }
    }
    if (isLoginScreen(after)) return { ok: false, nodes: after, spoken: 'I could not log in to NetMirror, sir.' };
    return { ok: true, nodes: after, loggedIn: true };
  }

  // Launch NetMirror, wait for Home, and handle a login code screen.
  async openNetMirrorScreen() {
    const res = await this.launchNetMirror();
    if (!res.ok) return res;
    let nodes = await this.tv.dumpScreen();
    const login = await this.checkNetMirrorLogin(nodes);
    if (!login.ok) return { ok: false, app: res.app, spoken: login.spoken };
    if (login.loggedIn) await this.sleepFn(3000);
    return { ok: true, app: res.app, nodes: login.nodes };
  }

  // Search inside one OTT platform in NetMirror (Netflix, Prime Video or Hotstar).
  // The taps use the verified 1280x720 TV layout. The final screen dump checks the
  // result; if a tap missed, it retries once with the on-screen search box.
  async netMirrorSearchOnTv(query, platformKey) {
    const platform = NETMIRROR_PLATFORMS[platformKey];
    const typed = (nodes) =>
      nodes.some((n) => /EditText/i.test(n.cls) && String(n.text || '').toLowerCase().includes(query.toLowerCase()));
    await this.tv.tap(53, 346); // All OTT in the sidebar
    await this.sleepFn(2000);
    await this.tv.tap(platform.box.x, platform.box.y);
    await this.sleepFn(4000); // Hotstar/Netflix home needs time to load
    await this.tv.tap(53, 512); // Search tab (one row lower when a platform is selected)
    await this.sleepFn(2000);
    await this.tv.tap(694, 67); // Search box at the top
    await this.sleepFn(500);
    await this.tv.inputText(query);
    await this.sleepFn(4000); // Give the TV more time to show results after typing
    let nodes = await this.tv.dumpScreen();
    if (isLoginScreen(nodes)) return { ok: false, login: true, nodes };
    if (typed(nodes)) return { ok: true, nodes };
    // If no cards yet, tap the search box again and type the query a second time.
    if (!typed(nodes)) {
      await this.tv.tap(694, 67);
      await this.sleepFn(400);
      await this.tv.inputText(query);
      await this.sleepFn(4000);
      nodes = await this.tv.dumpScreen();
    }
    if (isLoginScreen(nodes)) return { ok: false, login: true, nodes };
    if (typed(nodes)) return { ok: true, nodes };
    // Final retry: find the EditText node and type once more.
    const field = nodes.find((n) => /EditText/i.test(n.cls));
    if (field) {
      await this.tv.tap(field.center.x, field.center.y);
      await this.sleepFn(400);
      await this.tv.inputText(query);
      await this.sleepFn(4000);
      nodes = await this.tv.dumpScreen();
    }
    return { ok: true, nodes };
  }

  async openNetMirrorSearch(query, platformKey) {
    const res = await this.openNetMirrorScreen();
    if (!res.ok) return res;
    let result = await this.netMirrorSearchOnTv(query, platformKey);
    if (result.login) {
      const login = await this.checkNetMirrorLogin(result.nodes);
      if (!login.ok) return { ok: false, app: res.app, spoken: login.spoken };
      await this.sleepFn(3000);
      result = await this.netMirrorSearchOnTv(query, platformKey);
      if (result.login) return { ok: false, app: res.app, spoken: 'I could not log in to NetMirror, sir.' };
    }
    return { ok: true, app: res.app, nodes: result.nodes, platform: platformKey };
  }

  // Use an online search to pick the OTT platform when the user did not name one.
  async resolveMoviePlatform(query) {
    const lookup = await lookupStreamingPlatform(query, {
      fetchFn: this.fetchFn,
      timeoutMs: this.config.brain?.timeoutMs || 9000,
      sleepFn: this.sleepFn,
    });
    if (lookup.ok && lookup.platform) return { ok: true, platform: lookup.platform };
    if (lookup.ok && lookup.other) {
      return {
        ok: false,
        other: lookup.other,
        spoken: `Sorry sir, your app does not have ${query}. It is on ${lookup.other}.`,
      };
    }
    if (lookup.ok) return { ok: false, notOnOtt: true, spoken: `Sorry sir, ${query} is not on OTT yet.` };
    return {
      ok: false,
      lookupFailed: true,
      spoken: `I could not check the internet for ${query}, sir. Tell me Netflix, Prime Video, or Hotstar.`,
    };
  }

  async openNetMirrorAnswer() {
    try {
      const res = await this.openNetMirrorScreen();
      if (!res.ok) return res.spoken ? res : this.netMirrorFail(res);
      return { ok: true, app: res.app, spoken: 'Opening NetMirror, sir.' };
    } catch (err) {
      this.log(`Could not open NetMirror: ${err.message}`);
      return { ok: false, spoken: 'I could not open NetMirror, sir.' };
    }
  }

  async suggestMoviesAnswer() {
    try {
      const res = await this.openNetMirrorScreen();
      if (!res.ok) return res.spoken ? res : this.netMirrorFail(res);
      return { ok: true, app: res.app, spoken: 'Opening NetMirror, sir. Here are some movies for you.' };
    } catch (err) {
      this.log(`Could not open NetMirror: ${err.message}`);
      return { ok: false, spoken: 'I could not open NetMirror, sir.' };
    }
  }

  async searchNetMirrorAnswer(intent) {
    try {
      let platformKey = intent.platform || null;
      if (!platformKey) {
        const found = await this.resolveMoviePlatform(intent.query);
        if (!found.ok) return found;
        platformKey = found.platform;
      }
      const res = await this.openNetMirrorSearch(intent.query, platformKey);
      if (!res.ok) return res.spoken ? res : this.netMirrorFail(res);
      const cards = pickMediaCards(res.nodes);
      const noResult = res.nodes.some((n) => /no result/i.test(`${n.text} ${n.desc}`));
      const platformName = NETMIRROR_PLATFORMS[platformKey]?.name || 'NetMirror';
      if (!cards.length || noResult) {
        return { ok: false, spoken: `I could not find ${intent.query} on ${platformName} in NetMirror, sir.` };
      }
      return {
        ok: true,
        query: intent.query,
        platform: platformKey,
        results: cards.length,
        spoken: `I found ${cards.length} results for ${intent.query} on ${platformName}, sir.`,
      };
    } catch (err) {
      this.log(`NetMirror search failed: ${err.message}`);
      return { ok: false, spoken: 'I could not search on NetMirror, sir.' };
    }
  }

  async playNetMirrorAnswer(intent) {
    try {
      let platformKey = intent.platform || null;
      if (!platformKey) {
        const found = await this.resolveMoviePlatform(intent.query);
        if (!found.ok) return found;
        platformKey = found.platform;
      }
      const res = await this.openNetMirrorSearch(intent.query, platformKey);
      if (!res.ok) return res.spoken ? res : this.netMirrorFail(res);
      const cards = pickMediaCards(res.nodes);
      const noResult = res.nodes.some((n) => /no result/i.test(`${n.text} ${n.desc}`));
      const platformName = NETMIRROR_PLATFORMS[platformKey]?.name || 'NetMirror';
      if (!cards.length || noResult) {
        return { ok: false, spoken: `I could not find ${intent.query} on ${platformName} in NetMirror, sir.` };
      }
      await this.tv.tap(cards[0].center.x, cards[0].center.y);
      await this.sleepFn(2500);
      const details = await this.tv.dumpScreen();
      const title = readMediaTitle(details) || intent.query;
      const playBtn = findScreenNode(details, 'play');
      if (!playBtn) return { ok: false, title, spoken: `I opened ${title}, sir, but I could not find the Play button.` };
      await this.tv.tap(playBtn.center.x, playBtn.center.y);
      await this.sleepFn(1200);
      return { ok: true, title, platform: platformKey, spoken: `Playing ${title} on ${platformName}, sir.` };
    } catch (err) {
      this.log(`NetMirror play failed: ${err.message}`);
      return { ok: false, spoken: 'I could not play that on NetMirror, sir.' };
    }
  }

  // --- TV volume while listening -------------------------------------------

  parseTvVolume(out) {
    const m = String(out || '').match(/volume is (\d+) in range \[(\d+)\.\.(\d+)\]/);
    return m ? { volume: Number(m[1]), max: Number(m[3]) } : null;
  }

  async readTvVolume() {
    const out = await this.tv.shell('cmd media_session volume --stream 3 --get', { timeoutMs: 2500 });
    return this.parseTvVolume(out);
  }

  async pressTvKey(code, options = {}) {
    if (typeof this.tv.pressFast === 'function') return this.tv.pressFast(code, options);
    return this.tv.press(code);
  }

  // Move the volume by about `steps` levels. A long press moves four steps quickly;
  // single presses are slow, so use them only for the rest. The TV drops presses
  // that come too fast. adjustTvVolume reads the real level and fixes any gap.
  async shiftTvVolume(steps, direction) {
    const code = direction === 'up' ? 'KEYCODE_VOLUME_UP' : 'KEYCODE_VOLUME_DOWN';
    let left = steps;
    while (left >= 3) {
      await this.pressTvKey(code, { longpress: true });
      left -= 4;
      await this.sleepFn(150);
    }
    for (let i = 0; i < left; i++) {
      await this.pressTvKey(code);
      if (i < left - 1) await this.sleepFn(80);
    }
    return steps;
  }

  // Press volume keys until the TV reports the wanted level.
  async adjustTvVolume(target) {
    for (let round = 0; round < 5; round++) {
      const info = await this.readTvVolume();
      if (!info) return false;
      const diff = target - info.volume;
      if (diff === 0) return true;
      await this.shiftTvVolume(Math.abs(diff), diff > 0 ? 'up' : 'down');
    }
    return true;
  }

  async duckTv() {
    if (this.config.tv?.duck === false) return null;
    if (!this.tv.configured) return null;
    try {
      const state = await this.tv.getState({ timeoutMs: 1200 });
      if (state !== 'device') return null;
      const info = await this.readTvVolume();
      if (!info || info.volume <= 0) return null;
      const ratio = Number(this.config.tv?.duckRatio);
      const safeRatio = ratio > 0 && ratio < 1 ? ratio : 0.2;
      const target = Math.max(0, Math.min(info.volume, Math.round(info.volume * safeRatio)));
      if (target >= info.volume) return null;
      this.tvDuck = { original: info.volume, target, max: info.max };
      await this.adjustTvVolume(target);
      return this.tvDuck;
    } catch (err) {
      this.log(`TV volume duck skipped (${err.message}).`);
      return null;
    }
  }

  async restoreTv({ volumeChanged = false, skip = false } = {}) {
    const duck = this.tvDuck;
    this.tvDuck = null;
    if (!duck || skip) return false;
    try {
      const state = await this.tv.getState({ timeoutMs: 1200 });
      if (state !== 'device') return false;
      const info = await this.readTvVolume();
      if (!info) return false;
      let finalVolume = duck.original;
      if (volumeChanged) finalVolume = duck.original + (info.volume - duck.target);
      finalVolume = Math.max(0, Math.min(duck.max, finalVolume));
      await this.adjustTvVolume(finalVolume);
      this.log(`TV volume restored to ${finalVolume}.`);
      return true;
    } catch (err) {
      this.log(`Could not restore TV volume (${err.message}).`);
      return false;
    }
  }

  async openYouTubeSection(section) {
    const yt = await this.resolveApp('youtube');
    if (!yt || yt.installed === false) {
      return { ok: false, spoken: 'YouTube is not installed on the TV, sir.' };
    }
    const res = await this.tv.openYouTubeSection(section, { pkg: yt.package });
    if (!res.ok) {
      return { ok: false, spoken: `I could not open ${res.label} on YouTube, sir.` };
    }
    if (res.method === 'launch') {
      const spoken =
        section === 'music'
          ? 'Opening YouTube Music, sir.'
          : `I opened YouTube, sir. I could not jump straight to ${res.label}.`;
      return { ok: true, section, method: res.method, url: res.url, spoken };
    }
    return { ok: true, section, method: res.method, url: res.url, spoken: `Opening ${res.label} on YouTube, sir.` };
  }

  async dispatch(intent) {
    switch (intent.type) {
      case 'empty':
        return { spoken: '' };

      case 'presence':
        return { spoken: 'I am here, sir.' };

      case 'cancel':
        return { spoken: '' };

      case 'help':
        return { spoken: HELP_TEXT };

      case 'remember_name': {
        const name = this.memory.setName(intent.name);
        return {
          ok: !!name,
          spoken: name ? `I will remember that your name is ${name}, sir.` : 'I did not catch the name, sir.',
        };
      }

      case 'remember_fact': {
        const saved = this.memory.remember(intent.text);
        if (!saved) return { ok: false, spoken: 'I did not catch what to remember, sir.' };
        return { ok: true, spoken: `I will remember that ${saved.text}, sir.` };
      }

      case 'forget': {
        const res = this.memory.forget(intent.what);
        if (!res.count) return { ok: false, spoken: 'I could not find that in my memory, sir.' };
        if (res.mode === 'all') return { ok: true, spoken: 'I forgot everything, sir.' };
        if (res.mode === 'name') return { ok: true, spoken: 'I forgot your name, sir.' };
        return { ok: true, spoken: 'I forgot that, sir.' };
      }

      case 'connect': {
        await this.tv.connect();
        return { spoken: 'TV is connected, sir.' };
      }

      case 'key': {
        const code = KEY_CODES[intent.key];
        if (!code) return { ok: false, spoken: 'I do not know that button, sir.' };
        const times = Math.min(30, Math.max(1, Math.round(Number(intent.times) || 1)));
        await this.tv.press(code, { times });
        let spoken = KEY_SPEECH[intent.key] || '';
        if (times > 1 && intent.key === 'VOLUME_UP') spoken = `Volume up by ${times}, sir.`;
        if (times > 1 && intent.key === 'VOLUME_DOWN') spoken = `Volume down by ${times}, sir.`;
        return { spoken };
      }

      case 'power_off': {
        await this.tv.ensureConnected();
        try {
          await this.tv.press(KEY_CODES.SLEEP);
        } catch {
          await this.tv.press(KEY_CODES.POWER);
        }
        return { spoken: 'Turning off the TV, sir.' };
      }

      case 'power_on': {
        await this.tv.ensureConnected();
        try {
          await this.tv.press(KEY_CODES.WAKEUP);
        } catch {
          await this.tv.press(KEY_CODES.POWER);
        }
        return { spoken: 'Trying to turn on the TV, sir.' };
      }

      case 'open_app': {
        const match = await this.resolveApp(intent.query);
        if (!match) {
          return { ok: false, spoken: 'I could not find that app on the TV, sir.' };
        }
        if (match.installed === false) {
          return { ok: false, spoken: `${match.name} is not installed on the TV, sir.` };
        }
        const opened = await this.tv.launch(match.package);
        if (!opened) {
          return { ok: false, spoken: `I could not open ${match.name}, sir.` };
        }
        return { ok: true, app: match, spoken: `Opening ${match.name}, sir.` };
      }

      case 'youtube_search': {
        const query = intent.query || '';
        const res = await this.searchYouTube(query);
        if (!res.ok) return res;
        return { ...res, spoken: query ? `Searching YouTube for ${query}, sir.` : 'Opening YouTube, sir.' };
      }

      case 'youtube_play': {
        const query = intent.query || '';
        const res = await this.playYouTube(query);
        if (!res.ok) return res;
        return { ...res, spoken: query ? `Playing ${query} on YouTube, sir.` : 'Opening YouTube, sir.' };
      }

      case 'youtube_section':
        return this.openYouTubeSection(intent.section);

      case 'close_app': {
        const match = await this.resolveApp(intent.query);
        if (!match || match.installed === false) {
          return { ok: false, spoken: 'I could not find that app on the TV, sir.' };
        }
        await this.tv.forceStop(match.package);
        return { ok: true, app: match, spoken: `Closed ${match.name}, sir.` };
      }

      case 'my_music': {
        const list = myMusicList(this.config);
        let index = Math.min(list.length - 1, Math.floor(this.random() * list.length));
        // Do not play the same song twice in a row.
        if (list.length > 1 && list[index].query === this.lastMyMusicQuery) index = (index + 1) % list.length;
        const pick = list[index];
        this.lastMyMusicQuery = pick.query;
        const res = await this.playYouTube(pick.query);
        if (!res.ok) return res;
        const spoken = pick.artist
          ? `Playing ${speakable(pick.title)} by ${speakable(pick.artist)}, sir.`
          : `Playing ${speakable(pick.title)}, sir.`;
        return { ...res, song: pick, spoken };
      }

      case 'reminder': {
        const ms = Math.max(1000, Math.min(24 * 60 * 60 * 1000, Number(intent.ms) || 0));
        const message = String(intent.text || '').trim() || 'your reminder';
        const entry = this.reminders.add({
          text: message,
          dueAt: this.nowFn().getTime() + ms,
          label: intent.label || '',
        });
        this.scheduleReminder(entry);
        return {
          ok: true,
          reminder: { id: entry.id, ms, text: entry.text, dueAt: entry.dueAt },
          spoken: `Okay, sir. I will remind you ${intent.label || 'soon'}.`,
        };
      }

      case 'reminders_list':
        return this.remindersListAnswer();

      case 'reminders_clear':
        return this.remindersClearAnswer();

      case 'reminders_cancel':
        return this.remindersCancelAnswer(intent);

      case 'calendar_add':
        return this.calendarAddAnswer(intent);

      case 'calendar_day':
        return this.calendarDayAnswer(intent);

      case 'calendar_week':
        return this.calendarWeekAnswer();

      case 'calendar_list':
        return this.calendarListAnswer();

      case 'strike_yes': {
        if (intent.kind === 'reminder') {
          const rem = this.reminders.get(intent.id);
          if (!rem) return { ok: true, spoken: 'It is already gone, sir.' };
          this.reminders.remove(intent.id);
          return { ok: true, spoken: 'I struck it out, sir.' };
        }
        const ev = this.calendar.get(intent.id);
        if (!ev) return { ok: true, spoken: 'It is already gone, sir.' };
        this.calendar.remove(intent.id);
        return { ok: true, spoken: `I struck out ${ev.text}, sir.` };
      }

      case 'strike_no': {
        if (intent.kind === 'reminder') this.reminders.dismiss(intent.id);
        else this.calendar.keep(intent.id);
        return { ok: true, spoken: 'Okay, sir. I will keep it.' };
      }

      case 'read_screen':
        return this.readScreenAnswer();

      case 'screen_tap':
        return this.tapScreenAnswer(intent);

      case 'movie_suggest':
        return this.suggestMoviesAnswer();

      case 'netmirror_open':
        return this.openNetMirrorAnswer();

      case 'netmirror_search':
        return this.searchNetMirrorAnswer(intent);

      case 'netmirror_play':
        return this.playNetMirrorAnswer(intent);

      case 'mood_prompt':
        this.pending = 'mood';
        return { spoken: 'What mood would you like, sir?', awaitFollowUp: true };

      case 'mood_play':
        return this.playSong(intent.mood);

      case 'mood_answer':
        return this.moodAnswer(intent.text);

      case 'weather':
        return this.handleWeather(intent);

      case 'question':
        return this.answerQuestion(intent.text);

      case 'unknown': {
        if (wordCount(intent.raw) >= 3) {
          const res = await this.answerQuestion(intent.raw);
          if (res.ok) return res;
        }
        this.log('Hint: say "help" to list commands.');
        return { ok: false, spoken: 'Sorry, sir. I did not understand that.' };
      }

      default:
        return { ok: false, spoken: 'Sorry, sir. I did not understand that.' };
    }
  }
}
