// TV control over ADB (Android Debug Bridge).
// Google TV / TCL: enable "USB debugging" (and "Network debugging" if shown),
// then adb connect <TV-IP>:5555 and accept the prompt on the TV.
import { execFile } from 'node:child_process';
import { CONFIG_PATH } from './config.js';
import { findFirstVideo } from './youtube.js';
import { parseUiXml } from './tv-screen.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class TvError extends Error {
  constructor(message, code = 'tv') {
    super(message);
    this.name = 'TvError';
    this.code = code;
  }
}

const PKG_RE = /^[A-Za-z0-9_.]+$/;
const KEY_RE = /^KEYCODE_[A-Z0-9_]+$/;

// YouTube app sections. Each section tries a few deep links, then falls back
// to opening the app. Some TV builds only support a subset of these links.
export const YOUTUBE_SECTIONS = {
  shorts: { label: 'Shorts', urls: ['https://www.youtube.com/shorts'] },
  subscriptions: {
    label: 'Subscriptions',
    urls: ['https://www.youtube.com/feed/subscriptions', 'vnd.youtube://feed/subscriptions'],
  },
  trending: { label: 'Trending', urls: ['https://www.youtube.com/feed/trending', 'vnd.youtube://feed/trending'] },
  library: { label: 'Library', urls: ['https://www.youtube.com/feed/library', 'vnd.youtube://feed/library'] },
  saved: {
    label: 'Saved videos',
    urls: ['https://www.youtube.com/playlist?list=WL', 'https://www.youtube.com/feed/library'],
  },
  liked: { label: 'Liked videos', urls: ['https://www.youtube.com/playlist?list=LL'] },
  history: { label: 'History', urls: ['https://www.youtube.com/feed/history', 'vnd.youtube://feed/history'] },
  gaming: { label: 'Gaming', urls: ['https://www.youtube.com/gaming'] },
  music: {
    label: 'YouTube Music',
    app: 'music',
    urls: ['https://music.youtube.com', 'vnd.youtube://music'],
  },
};

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

export class TvController {
  constructor(config, { log = () => {}, fetchFn = globalThis.fetch } = {}) {
    this.tv = config.tv || {};
    this.adbPath = this.tv.adb || 'adb';
    this.log = log;
    this.fetchFn = fetchFn;
    this._packages = null;
    this._packagesAt = 0;
  }

  get host() {
    return String(this.tv.host || '').trim();
  }

  get port() {
    return Number(this.tv.port) || 5555;
  }

  get serial() {
    return `${this.host}:${this.port}`;
  }

  get configured() {
    return !!this.host;
  }

  adb(args, { timeoutMs = 8000 } = {}) {
    return new Promise((resolve) => {
      execFile(this.adbPath, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
        let error = null;
        if (err) error = err.killed ? `timed out after ${timeoutMs} ms` : err.message;
        resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || ''), error });
      });
    });
  }

  requireHost() {
    if (!this.host) {
      throw new TvError(`No TV address is set in ${CONFIG_PATH}. Run: ./bin/jarvis tv setup <tv-ip>`, 'no-host');
    }
  }

  async getState({ timeoutMs = 5000 } = {}) {
    if (!this.host) return 'no-host';
    const r = await this.adb(['-s', this.serial, 'get-state'], { timeoutMs });
    const out = `${r.stdout} ${r.stderr}`.toLowerCase();
    if (r.ok && out.includes('device')) return 'device';
    if (out.includes('unauthorized')) return 'unauthorized';
    if (out.includes('offline')) return 'offline';
    return 'disconnected';
  }

  async connect() {
    this.requireHost();
    const r = await this.adb(['connect', this.serial], { timeoutMs: 8000 });
    const state = await this.getState();
    if (state === 'device') return true;
    if (state === 'unauthorized') {
      throw new TvError(
        'The TV is waiting for permission. On the TV, tick "Always allow from this computer" and press Allow on the "Allow USB debugging?" dialog.',
        'unauthorized',
      );
    }
    const detail = `${r.stdout} ${r.stderr} ${r.error || ''}`.trim().replace(/\s+/g, ' ');
    throw new TvError(
      `Could not connect to the TV at ${this.serial}. Make sure the TV is on, network debugging is on, and the IP is right. adb: ${detail || 'no details'}`,
      'disconnected',
    );
  }

  async ensureConnected() {
    this.requireHost();
    if ((await this.getState()) === 'device') return true;
    return this.connect();
  }

  async shell(command, { timeoutMs = 10000 } = {}) {
    await this.ensureConnected();
    const r = await this.adb(['-s', this.serial, 'shell', command], { timeoutMs });
    if (!r.ok) {
      throw new TvError(`TV command failed: ${command}. ${(r.stderr || r.error || '').trim()}`, 'command');
    }
    return r.stdout.trim();
  }

  async installedPackages({ force = false, maxAgeMs = 120000 } = {}) {
    if (!force && this._packages && Date.now() - this._packagesAt < maxAgeMs) return this._packages;
    const out = await this.shell('pm list packages');
    const set = new Set();
    for (const line of out.split(/\r?\n/)) {
      const m = line.trim().match(/^package:(.+)$/);
      if (m) set.add(m[1].trim());
    }
    this._packages = set;
    this._packagesAt = Date.now();
    return set;
  }

  async launch(pkg) {
    if (!PKG_RE.test(pkg)) throw new TvError(`Bad package name: ${pkg}`, 'command');
    const out = await this.shell(`monkey -p ${pkg} -c android.intent.category.LAUNCHER 1`);
    if (/Events injected:\s*[1-9]/.test(out)) return true;

    // Fallback for apps that monkey cannot start.
    this.log(`monkey did not start ${pkg}; trying am start.`);
    const act = await this.adb(['-s', this.serial, 'shell', `cmd package resolve-activity --brief ${pkg}`], { timeoutMs: 8000 });
    const line =
      act.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .pop() || '';
    if (line.includes('/') && !/\s/.test(line)) {
      const started = await this.adb(['-s', this.serial, 'shell', `am start -n ${line}`], { timeoutMs: 8000 });
      if (started.ok && !/Error/i.test(`${started.stdout} ${started.stderr}`)) return true;
    }
    return false;
  }

  // Start a known activity and wait for it to show on screen (-W).
  async startActivity(component, { timeoutMs = 12000 } = {}) {
    if (!/^[A-Za-z0-9_.]+\/[A-Za-z0-9_.$]+$/.test(String(component || ''))) {
      throw new TvError(`Bad activity name: ${component}`, 'command');
    }
    const out = await this.shell(`am start -W -n ${component}`, { timeoutMs });
    if (/Error/i.test(out) && !/Status:\s*ok/i.test(out)) {
      throw new TvError(`Could not start ${component}: ${out}`, 'command');
    }
    return true;
  }

  async forceStop(pkg) {
    if (!PKG_RE.test(pkg)) throw new TvError(`Bad package name: ${pkg}`, 'command');
    await this.shell(`am force-stop ${pkg}`);
    return true;
  }

  // Read the current TV screen as a list of nodes (text, description, bounds).
  async dumpScreen({ timeoutMs = 20000 } = {}) {
    const command =
      'uiautomator dump /sdcard/jarvis_ui.xml >/dev/null 2>&1; cat /sdcard/jarvis_ui.xml 2>/dev/null; rm -f /sdcard/jarvis_ui.xml';
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const out = await this.shell(command, { timeoutMs });
        const nodes = parseUiXml(out);
        if (nodes.length) return nodes;
        lastError = new Error('empty screen dump');
      } catch (err) {
        lastError = err;
      }
      await sleep(400);
    }
    throw new TvError(`Could not read the TV screen (${lastError?.message || 'no response'}).`, 'screen');
  }

  async tap(x, y) {
    const px = Math.max(0, Math.round(Number(x) || 0));
    const py = Math.max(0, Math.round(Number(y) || 0));
    await this.shell(`input tap ${px} ${py}`, { timeoutMs: 5000 });
    return true;
  }

  // Type text on the TV (spaces become %s, other unsafe characters are dropped).
  async inputText(text) {
    const encoded = String(text ?? '')
      .trim()
      .replace(/\s+/g, '%s')
      .replace(/[^A-Za-z0-9%._-]/g, '');
    if (!encoded) return false;
    await this.shell(`input text '${encoded}'`, { timeoutMs: 5000 });
    return true;
  }

  async press(code, { times = 1 } = {}) {
    if (!KEY_RE.test(code)) throw new TvError(`Bad key code: ${code}`, 'command');
    const count = Math.min(30, Math.max(1, Math.round(Number(times) || 1)));
    if (count === 1) {
      await this.shell(`input keyevent ${code}`);
      return true;
    }
    // Volume keys drop presses when they are sent too close together.
    if (code === 'KEYCODE_VOLUME_UP' || code === 'KEYCODE_VOLUME_DOWN') {
      await this.ensureConnected();
      for (let i = 0; i < count; i++) {
        await this.pressFast(code);
        if (i < count - 1) await sleep(80);
      }
      return true;
    }
    // One shell call with the key repeated is much faster than many ADB calls.
    try {
      await this.shell(`input keyevent ${Array(count).fill(code).join(' ')}`);
      return true;
    } catch {
      for (let i = 0; i < count; i++) await this.shell(`input keyevent ${code}`);
      return true;
    }
  }

  // Send one key press without the extra connection check (used in loops).
  // A long press repeats the key (the volume rocker moves about four steps).
  async pressFast(code, { longpress = false } = {}) {
    if (!KEY_RE.test(code)) throw new TvError(`Bad key code: ${code}`, 'command');
    const keys = `${longpress ? '--longpress ' : ''}${code}`;
    const r = await this.adb(['-s', this.serial, 'shell', `input keyevent ${keys}`], { timeoutMs: 4000 });
    if (!r.ok) {
      throw new TvError(`TV key ${code} failed. ${(r.stderr || r.error || '').trim()}`, 'command');
    }
    return true;
  }

  // Try to open a URL in a TV app. Tries the app package first, then a plain
  // VIEW intent. Returns true when one of the intents was accepted.
  async openUrl(url, { pkg = null } = {}) {
    await this.ensureConnected();
    const quoted = shellQuote(url);
    const attempts = [];
    if (pkg) {
      if (!PKG_RE.test(pkg)) throw new TvError(`Bad package name: ${pkg}`, 'command');
      attempts.push(`am start -a android.intent.action.VIEW -d ${quoted} -p ${pkg}`);
    }
    attempts.push(`am start -a android.intent.action.VIEW -d ${quoted}`);
    for (const command of attempts) {
      const r = await this.adb(['-s', this.serial, 'shell', command], { timeoutMs: 12000 });
      const out = `${r.stdout} ${r.stderr}`.trim();
      const failed = !r.ok || /error|unable to resolve|does not exist|no activities found|permission denial/i.test(out);
      if (!failed) return { ok: true, url };
      this.log(`Link did not open (${out || r.error || 'no output'}); trying another way.`);
    }
    return { ok: false, url };
  }

  // Open YouTube on the search results page for a query.
  // Returns { ok, method, url }.
  async openYouTubeSearch(query, { pkg = 'com.google.android.youtube.tv' } = {}) {
    const q = String(query ?? '').replace(/\s+/g, ' ').trim();
    const url = q
      ? `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`
      : 'https://www.youtube.com';
    const opened = await this.openUrl(url, { pkg });
    if (opened.ok) return { ok: true, method: 'intent', url };
    const launched = await this.launch(pkg);
    return { ok: launched, method: launched ? 'launch' : 'none', url };
  }

  // Play the first YouTube video that matches the query. Falls back to the
  // search results page when the video id cannot be found or the link fails.
  async openYouTubeVideo(query, { pkg = 'com.google.android.youtube.tv', fetchFn = this.fetchFn } = {}) {
    const hit = await findFirstVideo(query, { fetchFn });
    if (hit) {
      const opened = await this.openUrl(hit.url, { pkg });
      if (opened.ok) return { ok: true, method: 'intent', url: hit.url, videoId: hit.id, query };
    }
    return this.openYouTubeSearch(query, { pkg });
  }

  // Open a YouTube section such as Shorts, Subscriptions or Library.
  // Tries section deep links, then the YouTube Music app for "music", then
  // opens YouTube itself so the user can pick the section with the remote.
  async openYouTubeSection(section, { pkg = 'com.google.android.youtube.tv', musicPkg = 'com.google.android.youtube.tvmusic' } = {}) {
    const entry = YOUTUBE_SECTIONS[section];
    if (!entry) throw new TvError(`Unknown YouTube section: ${section}`, 'command');
    for (const url of entry.urls) {
      const opened = await this.openUrl(url, { pkg });
      if (opened.ok) return { ok: true, method: 'intent', url, section, label: entry.label };
    }
    if (entry.app === 'music') {
      try {
        const installed = await this.installedPackages();
        if (installed.has(musicPkg) && (await this.launch(musicPkg))) {
          return { ok: true, method: 'launch', url: entry.urls[0], section, label: entry.label, launched: musicPkg };
        }
      } catch (err) {
        this.log(`Could not open YouTube Music: ${err.message}`);
      }
    }
    const launched = await this.launch(pkg);
    return {
      ok: launched,
      method: launched ? 'launch' : 'none',
      url: entry.urls[0],
      section,
      label: entry.label,
      launched: launched ? pkg : null,
    };
  }
}
