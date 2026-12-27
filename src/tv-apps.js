// Known Google TV / Android TV apps and their package names.
// Package names can differ by region or firmware. If one is missing, add it in
// config.json under "apps", or run: ./bin/jarvis tv find <keyword>
import { bestMatch, normalize, scoreName } from './fuzzy.js';

export const APPS = [
  { name: 'YouTube', aliases: ['youtube', 'you tube', 'yt'], packages: ['com.google.android.youtube.tv'] },
  { name: 'YouTube TV', aliases: ['youtube tv', 'yt tv', 'youtube live'], packages: ['com.google.android.youtube.tvunplugged'] },
  { name: 'YouTube Music', aliases: ['youtube music', 'yt music'], packages: ['com.google.android.youtube.tvmusic'] },
  { name: 'YouTube Kids', aliases: ['youtube kids', 'yt kids'], packages: ['com.google.android.youtube.tvkids'] },
  { name: 'Netflix', aliases: ['netflix', 'netflicks', 'net flicks'], packages: ['com.netflix.ninja', 'com.netflix.mediaclient'] },
  { name: 'Prime Video', aliases: ['prime video', 'prime', 'amazon prime', 'amazon video', 'amazon prime video'], packages: ['com.amazon.amazonvideo.livingroom'] },
  { name: 'Disney Plus', aliases: ['disney plus', 'disney', 'disney+'], packages: ['com.disney.disneyplus'] },
  { name: 'Max', aliases: ['max', 'hbo max', 'hbo'], packages: ['com.wbd.stream'] },
  { name: 'Hulu', aliases: ['hulu', 'who loo'], packages: ['com.hulu.livingroomplus'] },
  { name: 'Spotify', aliases: ['spotify', 'spotfy', 'spot if i', 'spotifi'], packages: ['com.spotify.tv.android'] },
  { name: 'Sonos', aliases: ['sonos', 'so nos', 'sonos app'], packages: ['com.sonos.acr', 'com.sonos.acr.tv', 'com.sonos'] },
  { name: 'Plex', aliases: ['plex', 'plex app'], packages: ['com.plexapp.android'] },
  { name: 'Kodi', aliases: ['kodi', 'cody', 'xbmc'], packages: ['org.xbmc.kodi'] },
  { name: 'Jellyfin', aliases: ['jellyfin', 'jelly fin'], packages: ['org.jellyfin.androidtv'] },
  { name: 'VLC', aliases: ['vlc', 'v l c'], packages: ['org.videolan.vlc'] },
  { name: 'Twitch', aliases: ['twitch'], packages: ['tv.twitch.android.app'] },
  { name: 'Tubi', aliases: ['tubi', 'toobie'], packages: ['com.tubitv'] },
  { name: 'Pluto TV', aliases: ['pluto tv', 'pluto'], packages: ['tv.pluto.android'] },
  { name: 'Peacock', aliases: ['peacock'], packages: ['com.peacocktv.peacockandroid'] },
  { name: 'Paramount Plus', aliases: ['paramount plus', 'paramount', 'paramount+'], packages: ['com.cbs.ott'] },
  { name: 'Apple TV', aliases: ['apple tv', 'apple tv plus', 'apple tv+'], packages: ['com.apple.atve.androidtv.appletv'] },
  { name: 'Crunchyroll', aliases: ['crunchyroll', 'crunchy roll'], packages: ['com.crunchyroll.crunchyroid'] },
  { name: 'Stremio', aliases: ['stremio', 'streamio'], packages: ['com.stremio.one'] },
  { name: 'SmartTube', aliases: ['smarttube', 'smart tube', 'smarttube next'], packages: ['org.smarttube.stable'] },
  { name: 'Steam Link', aliases: ['steam link', 'steam'], packages: ['com.valvesoftware.steamlink'] },
  { name: 'Moonlight', aliases: ['moonlight', 'moon light'], packages: ['com.limelight'] },
  { name: 'Google Play Store', aliases: ['play store', 'google play', 'playstore'], packages: ['com.android.vending'] },
  { name: 'Google TV', aliases: ['google tv', 'movies', 'play movies'], packages: ['com.google.android.videos'] },
  { name: 'NetMirror', aliases: ['netmirror', 'net mirror', 'netmiror', 'let me runner', 'letmirror'], packages: ['app.netmirror.newtv'] },
  { name: 'Files', aliases: ['files', 'file manager'], packages: ['com.android.documentsui', 'com.google.android.documentsui'] },
  { name: 'Settings', aliases: ['settings', 'tv settings', 'android settings'], packages: ['com.android.tv.settings', 'com.android.settings'] },
];

// Package-name parts that do not help identify an app.
const GENERIC_TOKENS = new Set([
  'com', 'org', 'net', 'io', 'tv', 'app', 'apps', 'android', 'androidtv', 'androidtvapp',
  'google', 'stable', 'beta', 'mobile', 'livingroom', 'release', 'client', 'lighthouse',
  'unofficial', 'pro', 'plus', 'the', 'intl',
]);

function packageTokens(pkg) {
  const tokens = pkg.split('.').filter((t) => t.length >= 3 && !GENERIC_TOKENS.has(t));
  const expanded = [];
  for (const token of tokens) {
    expanded.push(token);
    // split camelCase-ish or fused words like "smarttube" is kept whole
  }
  return expanded;
}

// query: spoken app name ("sonos", "you tube")
// options.installed: Set of package names on the TV (from ADB), or null if unknown
// options.customApps: map from config.json "apps": { "Name": "package" }
export function findApp(query, { installed = null, customApps = {} } = {}) {
  const q = String(query || '').trim();
  if (!q) return null;
  const installedSet = installed instanceof Set ? installed : null;

  const claimed = new Set();
  const known = [];

  for (const app of APPS) {
    let pkg = app.packages[0];
    let isInstalled = null;
    if (installedSet) {
      const found = app.packages.find((p) => installedSet.has(p));
      if (found) {
        pkg = found;
        isInstalled = true;
      } else {
        isInstalled = false;
      }
    }
    known.push({ name: app.name, aliases: app.aliases, package: pkg, packages: app.packages, installed: isInstalled });
    for (const p of app.packages) claimed.add(p);
  }

  for (const [name, value] of Object.entries(customApps || {})) {
    const pkg = typeof value === 'string' ? value : value && value.package;
    if (!pkg) continue;
    const label = value && typeof value === 'object' && value.name ? value.name : name;
    known.push({
      name: label,
      aliases: [name],
      package: pkg,
      packages: [pkg],
      installed: installedSet ? installedSet.has(pkg) : null,
    });
    claimed.add(pkg);
  }

  const primary = bestMatch(q, known, { threshold: 0.6 });
  if (primary) {
    return {
      name: primary.item.name,
      package: primary.item.package,
      score: primary.score,
      matched: primary.matched,
      installed: primary.item.installed,
      derived: false,
    };
  }

  // Unknown installed packages: try to match the spoken name to words in the
  // package name (for example "com.spotube.app" -> spotube).
  if (installedSet) {
    const derived = [];
    for (const pkg of installedSet) {
      if (claimed.has(pkg)) continue;
      const tokens = packageTokens(pkg);
      if (!tokens.length) continue;
      derived.push({
        name: tokens.join(' '),
        aliases: [...new Set([tokens.join(' '), tokens.join(''), ...tokens])],
        package: pkg,
        installed: true,
        derived: true,
      });
    }
    // Require a stronger match for guessed package names.
    const guess = bestMatch(q, derived, { threshold: 0.72 });
    if (guess) {
      return {
        name: guess.item.name,
        package: guess.item.package,
        score: guess.score,
        matched: guess.matched,
        installed: true,
        derived: true,
      };
    }
  }

  return null;
}

export function describeApps(installedSet) {
  return APPS.map((app) => {
    const found = installedSet ? app.packages.find((p) => installedSet.has(p)) : null;
    const pkg = found || app.packages[0];
    const state = installedSet ? (found ? 'installed' : 'not installed') : 'unknown';
    return { name: app.name, package: pkg, packages: app.packages, installed: installedSet ? !!found : null, state };
  });
}

// exported for tests
export { scoreName, normalize };
