// Find the first YouTube video for a query, without API keys or accounts.
// The search results page contains the first video id in its page data.
const BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

export function firstVideoId(html) {
  const page = String(html ?? '');
  const renderer = page.match(/"videoRenderer":\{"videoId":"([A-Za-z0-9_-]{11})"/);
  if (renderer) return renderer[1];
  const any = page.match(/"videoId":"([A-Za-z0-9_-]{11})"/);
  return any ? any[1] : null;
}

// Returns { id, url } for the first result, or null when nothing was found.
// url is a normal watch link that the TV YouTube app opens and plays.
export async function findFirstVideo(query, { fetchFn = globalThis.fetch, timeoutMs = 6000 } = {}) {
  const q = String(query ?? '').replace(/\s+/g, ' ').trim();
  if (!q || typeof fetchFn !== 'function') return null;
  const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=en&gl=US`;
  try {
    const res = await fetchFn(searchUrl, {
      headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res || !res.ok) return null;
    const html = await res.text();
    const id = firstVideoId(html);
    if (!id) return null;
    return { id, url: `https://www.youtube.com/watch?v=${id}`, searchUrl };
  } catch {
    return null;
  }
}
