import test from 'node:test';
import assert from 'node:assert/strict';

import {
  detectJustWatch,
  detectPlatform,
  lookupJustWatch,
  parseDdgHtml,
  platformFromText,
} from '../src/streaming.js';

function edgesFor(title, packages) {
  return [
    {
      node: {
        content: { title, originalReleaseYear: 2010 },
        offers: packages.map((name) => ({ package: { clearName: name } })),
      },
    },
  ];
}

test('JustWatch offers pick the right NetMirror platform', () => {
  const packages = ['Netflix', 'Amazon Prime Video', 'JioHotstar', 'Apple TV Store'];
  assert.equal(detectJustWatch(edgesFor('Inception', packages), 'Inception').platform, 'netflix');
  assert.equal(detectJustWatch(edgesFor('Inception', ['Amazon Prime Video with Ads']), 'Inception').platform, 'prime');
  assert.equal(detectJustWatch(edgesFor('Inception', ['JioHotstar']), 'Inception').platform, 'hotstar');
  assert.equal(detectJustWatch(edgesFor('Inception', ['ZEE5']), 'Inception').other, 'ZEE5');
  assert.equal(detectJustWatch(edgesFor('Inception', ['Apple TV Store']), 'Inception').platform, null);
  assert.equal(detectJustWatch([], 'Inception').platform, null);
});

test('JustWatch lookup posts the title and reads the result', async () => {
  let seen = null;
  const fetchFn = async (url, opts) => {
    seen = { url, opts };
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          data: {
            popularTitles: {
              edges: [
                {
                  node: {
                    content: { title: 'Stranger Things' },
                    offers: [{ package: { clearName: 'Netflix' } }],
                  },
                },
              ],
            },
          },
        }),
    };
  };
  const res = await lookupJustWatch('Stranger Things', { fetchFn, timeoutMs: 1000 });
  assert.equal(res.ok, true);
  assert.equal(res.platform, 'netflix');
  assert.equal(seen.url, 'https://apis.justwatch.com/graphql');
  assert.equal(seen.opts.method, 'POST');
  const body = JSON.parse(seen.opts.body);
  assert.equal(body.variables.country, 'IN');
  assert.equal(body.variables.filter.searchQuery, 'Stranger Things');
});

test('platform names and DuckDuckGo backup results are parsed', () => {
  assert.equal(platformFromText('Disney+ Hotstar'), 'hotstar');
  assert.equal(platformFromText('prime video'), 'prime');
  assert.equal(platformFromText('youtube'), null);

  const html =
    '<div class="result results_links">' +
    '<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.netflix.com%2Fin%2Ftitle%2F1&amp;rut=x">Watch Inception | Netflix</a>' +
    '<a class="result__snippet" href="https://example.com">A thief enters dreams.</a>' +
    '</div>';
  const parsed = parseDdgHtml(html);
  assert.equal(parsed.blocked, false);
  assert.equal(parsed.results.length, 1);
  assert.equal(detectPlatform(parsed.results).platform, 'netflix');
  assert.equal(parseDdgHtml('Unfortunately, bots use DuckDuckGo too.').blocked, true);
  const other = detectPlatform([{ url: 'https://www.zee5.com/movies/x', title: 'X', snippet: '' }]);
  assert.equal(other.platform, null);
  assert.equal(other.other, 'ZEE5');
});
