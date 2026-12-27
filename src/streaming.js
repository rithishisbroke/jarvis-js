// Finds which OTT platform has a movie or show in India.
// Primary source: JustWatch's public search (free, no key, about half a second).
// Backup source: a DuckDuckGo HTML search.
// The TV's NetMirror app carries Netflix, Prime Video and Disney+ Hotstar.
import { normalize, similarity } from './fuzzy.js';

export const NETMIRROR_PLATFORMS = {
  netflix: {
    key: 'netflix',
    name: 'Netflix',
    aliases: ['netflix', 'net flix'],
    // Box centres on the NetMirror All OTT screen (1280x720 TV layout).
    box: { x: 391, y: 117 },
  },
  prime: {
    key: 'prime',
    name: 'Prime Video',
    aliases: ['prime', 'prime video', 'primevideo', 'amazon prime', 'amazon prime video'],
    box: { x: 693, y: 117 },
  },
  hotstar: {
    key: 'hotstar',
    name: 'Hotstar',
    aliases: ['hotstar', 'disney hotstar', 'disney plus hotstar', 'jio hotstar', 'jiohotstar'],
    box: { x: 998, y: 117 },
  },
};

const ORDER = ['netflix', 'prime', 'hotstar'];

// "Netflix", "prime video", "disney+ hotstar" -> netflix / prime / hotstar
export function platformFromText(text) {
  const t = normalize(text);
  if (!t) return null;
  for (const key of ORDER) {
    if (NETMIRROR_PLATFORMS[key].aliases.some((a) => t === a || t.includes(a))) return key;
  }
  return null;
}

// --- JustWatch (primary) ---------------------------------------------------

const JUSTWATCH_QUERY =
  'query GetSearchResults($country: Country!, $language: Language!, $first: Int!, $filter: TitleFilter!) { ' +
  'popularTitles(country: $country, first: $first, filter: $filter) { edges { node { objectType ' +
  'content(country: $country, language: $language) { title originalReleaseYear } ' +
  'offers(country: $country, platform: WEB) { package { clearName } } } } } }';

function packagePlatform(name) {
  const p = String(name || '').trim();
  if (/^netflix$/i.test(p)) return 'netflix';
  if (/^(?:amazon\s+)?prime\s+video(?:\s+with\s+ads)?$/i.test(p)) return 'prime';
  if (/^(?:jio\s*hotstar|disney\+?\s*hotstar|hotstar)$/i.test(p)) return 'hotstar';
  return null;
}

const OTHER_PACKAGES = [
  ['JioCinema', /jio\s*cinema/i],
  ['ZEE5', /zee\s*5/i],
  ['SonyLIV', /sony\s*liv/i],
  ['Aha', /\baha\b/i],
  ['Apple TV+', /^apple tv\+$/i],
  ['MX Player', /mx\s*player/i],
  ['Sun NXT', /sun\s*nxt/i],
  ['ETV Win', /etv\s*win/i],
  ['Lionsgate Play', /lionsgate\s*play/i],
  ['Discovery+', /discovery\+?/i],
  ['Hoichoi', /hoichoi/i],
  ['Chaupal', /chaupal/i],
  ['Manorama Max', /manorama\s*max/i],
  ['Planet Marathi', /planet\s*marathi/i],
];

// Pick the matching title from JustWatch search edges and read its offers.
export function detectJustWatch(edges, query) {
  const q = normalize(query);
  let best = null;
  let bestScore = 0;
  for (const edge of Array.isArray(edges) ? edges : []) {
    const node = edge?.node;
    const title = normalize(node?.content?.title || '');
    if (!title) continue;
    let score = similarity(title, q);
    if (title === q) score = 1;
    else if (title.includes(q) || (title.length >= 4 && q.includes(title))) score = Math.max(score, 0.85);
    if (score > bestScore) {
      bestScore = score;
      best = node;
    }
  }
  if (!best || bestScore < 0.75) return { platform: null, other: null, title: null };

  const packages = [];
  for (const offer of Array.isArray(best.offers) ? best.offers : []) {
    const name = String(offer?.package?.clearName || '').trim();
    if (name && !packages.includes(name)) packages.push(name);
  }
  const found = new Set(packages.map(packagePlatform).filter(Boolean));
  for (const key of ORDER) {
    if (found.has(key)) return { platform: key, other: null, title: best.content?.title || query };
  }
  for (const name of packages) {
    for (const [otherName, re] of OTHER_PACKAGES) {
      if (re.test(name)) return { platform: null, other: otherName, title: best.content?.title || query };
    }
  }
  return { platform: null, other: null, title: best.content?.title || query };
}

export async function lookupJustWatch(title, { fetchFn = globalThis.fetch, timeoutMs = 9000 } = {}) {
  const q = String(title || '').trim();
  if (!q) return { ok: false, reason: 'empty' };
  if (typeof fetchFn !== 'function') return { ok: false, reason: 'offline' };
  let res;
  try {
    res = await fetchFn('https://apis.justwatch.com/graphql', {
      method: 'POST',
      headers: {
        'User-Agent': 'jarvis-js/1.0 (personal voice assistant)',
        'Accept-Language': 'en-IN,en;q=0.9',
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: JUSTWATCH_QUERY,
        variables: { country: 'IN', language: 'en', first: 5, filter: { searchQuery: q } },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { ok: false, reason: 'offline' };
  }
  if (!res) return { ok: false, reason: 'offline' };
  let data;
  try {
    data = JSON.parse(await res.text());
  } catch {
    return { ok: false, reason: 'bad-answer' };
  }
  if (!res.ok || !data || data.errors) return { ok: false, reason: 'bad-answer' };
  const edges = data.data?.popularTitles?.edges;
  if (!Array.isArray(edges)) return { ok: false, reason: 'bad-answer' };
  const found = detectJustWatch(edges, q);
  return { ok: true, platform: found.platform, other: found.other, title: found.title };
}

// --- DuckDuckGo HTML (backup) ----------------------------------------------

const STREAM_ON = {
  netflix:
    /(?:streaming|available|watch|stream)\s+(?:it\s+)?(?:now\s+)?(?:on|exclusively on|only on)\s+(?:[^.]{0,20}\s)?netflix\b/i,
  prime:
    /(?:streaming|available|watch|stream)\s+(?:it\s+)?(?:now\s+)?(?:on|exclusively on|only on)\s+(?:[^.]{0,20}\s)?(?:prime video|primevideo|amazon prime(?: video)?)\b/i,
  hotstar:
    /(?:streaming|available|watch|stream)\s+(?:it\s+)?(?:now\s+)?(?:on|exclusively on|only on)\s+(?:[^.]{0,20}\s)?(?:disney\+?\s*hotstar|jio\s*hotstar|jiohotstar|hotstar)\b/i,
};

const OTHER_NAMES = [
  ['JioCinema', /jio\s*cinema/i],
  ['ZEE5', /zee\s*5/i],
  ['SonyLIV', /sony\s*liv/i],
  ['Aha', /\baha\b/i],
  ['Apple TV+', /apple\s*tv\+?/i],
  ['MX Player', /\bmx\s*player\b/i],
  ['Sun NXT', /sun\s*nxt/i],
  ['ETV Win', /etv\s*win/i],
  ['Lionsgate Play', /lionsgate\s*play/i],
  ['Discovery+', /discovery\s*\+?/i],
  ['Hoichoi', /hoichoi/i],
  ['Chaupal', /chaupal/i],
];

const OTHER_DOMAINS = [
  ['JioCinema', /jiocinema\.com/i],
  ['ZEE5', /zee5\.com/i],
  ['SonyLIV', /sonyliv\.com/i],
  ['Aha', /aha\.video/i],
  ['Apple TV+', /tv\.apple\.com/i],
  ['MX Player', /mxplayer\.(?:in|com)/i],
  ['Sun NXT', /sunnxt\.com/i],
  ['ETV Win', /etvwin\.com/i],
  ['Lionsgate Play', /lionsgateplay\.com/i],
  ['Discovery+', /discoveryplus\.(?:in|com)/i],
  ['Hoichoi', /hoichoi\.tv/i],
  ['Chaupal', /chaupal\.tv/i],
];

const OFFICIAL = [
  ['netflix', /(?:^|\.)netflix\.com\//i],
  ['prime', /(?:^|\.)primevideo\.com\//i],
  ['hotstar', /(?:^|\.)hotstar\.com\//i],
];

function decodeHtml(value) {
  return String(value ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&#x2F;/g, '/')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeUrl(href) {
  const raw = String(href || '');
  const m = raw.match(/[?&]uddg=([^&]+)/);
  if (!m) return raw;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return raw;
  }
}

// Parse DuckDuckGo HTML result blocks into { url, title, snippet }.
export function parseDdgHtml(html) {
  const text = String(html ?? '');
  if (/bots use DuckDuckGo too|challenge to confirm/i.test(text)) return { blocked: true, results: [] };
  const results = [];
  for (const block of text.split(/class="result results_links/).slice(1)) {
    const link = block.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    const snip = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/);
    results.push({
      url: decodeUrl(link[1]),
      title: decodeHtml(link[2]),
      snippet: snip ? decodeHtml(snip[1]) : '',
    });
    if (results.length >= 8) break;
  }
  return { blocked: false, results };
}

function officialKey(url) {
  for (const [key, re] of OFFICIAL) if (re.test(url || '')) return key;
  return null;
}

function otherByName(text) {
  for (const [name, re] of OTHER_NAMES) {
    const p = new RegExp(
      `(?:streaming|available|watch|stream)\\s+(?:it\\s+)?(?:now\\s+)?(?:on|exclusively on|only on)\\s+[^.]{0,25}${re.source}`,
      'i',
    );
    if (p.test(text)) return name;
  }
  return null;
}

export function detectPlatform(results) {
  for (const r of results) {
    const key = officialKey(r.url);
    if (key) return { platform: key, other: null };
  }
  for (const r of results) {
    const text = `${r.title} ${r.snippet}`;
    for (const key of ORDER) {
      if (STREAM_ON[key].test(text)) return { platform: key, other: null };
    }
  }
  for (const r of results) {
    const other = otherByName(`${r.title} ${r.snippet}`);
    if (other) return { platform: null, other };
  }
  for (const r of results) {
    for (const [name, re] of OTHER_DOMAINS) {
      if (re.test(r.url || '')) return { platform: null, other: name };
    }
  }
  return { platform: null, other: null };
}

async function lookupDuckDuckGo(title, { fetchFn = globalThis.fetch, timeoutMs = 9000, sleepFn } = {}) {
  const q = String(title || '').trim();
  if (!q) return { ok: false, reason: 'empty' };
  if (typeof fetchFn !== 'function') return { ok: false, reason: 'offline' };
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(`where to watch ${q} streaming india`)}`;
  const wait = sleepFn || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  let blocked = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    let res;
    try {
      res = await fetchFn(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
          'Accept-Language': 'en-IN,en;q=0.9',
          Accept: 'text/html',
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return { ok: false, reason: 'offline' };
    }
    if (!res) return { ok: false, reason: 'offline' };
    let html = '';
    try {
      html = await res.text();
    } catch {
      return { ok: false, reason: 'offline' };
    }
    const parsed = parseDdgHtml(html);
    if (parsed.blocked || res.status === 202 || !res.ok) {
      blocked = true;
      await wait(900);
      continue;
    }
    const detected = detectPlatform(parsed.results);
    if (detected.platform || detected.other) {
      return { ok: true, platform: detected.platform, other: detected.other };
    }
    if (parsed.results.length) return { ok: true, platform: null, other: null };
    blocked = true;
    await wait(900);
  }
  return { ok: false, reason: blocked ? 'no-answer' : 'offline' };
}

// Ask online where a title streams in India.
// Returns { ok: true, platform, other } or { ok: false, reason }.
export async function lookupStreamingPlatform(title, options = {}) {
  const justwatch = await lookupJustWatch(title, options);
  if (justwatch.ok) return justwatch;
  return lookupDuckDuckGo(title, options);
}
