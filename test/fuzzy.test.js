import test from 'node:test';
import assert from 'node:assert/strict';
import { findApp } from '../src/tv-apps.js';

test('findApp matches exact and fuzzy spoken app names', () => {
  const cases = [
    ['youtube', 'com.google.android.youtube.tv', 'YouTube'],
    ['you tube', 'com.google.android.youtube.tv', 'YouTube'],
    ['when you tube', 'com.google.android.youtube.tv', 'YouTube'],
    ['yt', 'com.google.android.youtube.tv', 'YouTube'],
    ['youtube tv', 'com.google.android.youtube.tvunplugged', 'YouTube TV'],
    ['youtube music', 'com.google.android.youtube.tvmusic', 'YouTube Music'],
    ['netflix', 'com.netflix.ninja', 'Netflix'],
    ['netflicks', 'com.netflix.ninja', 'Netflix'],
    ['net flicks', 'com.netflix.ninja', 'Netflix'],
    ['sonos', 'com.sonos.acr', 'Sonos'],
    ['so nos', 'com.sonos.acr', 'Sonos'],
    ['spotify', 'com.spotify.tv.android', 'Spotify'],
    ['spotfy', 'com.spotify.tv.android', 'Spotify'],
    ['disney plus', 'com.disney.disneyplus', 'Disney Plus'],
    ['prime', 'com.amazon.amazonvideo.livingroom', 'Prime Video'],
    ['prime video', 'com.amazon.amazonvideo.livingroom', 'Prime Video'],
    ['play store', 'com.android.vending', 'Google Play Store'],
    ['plex', 'com.plexapp.android', 'Plex'],
    ['hbo max', 'com.wbd.stream', 'Max'],
  ];
  for (const [query, pkg, name] of cases) {
    const match = findApp(query);
    assert.ok(match, `expected a match for "${query}"`);
    assert.equal(match.package, pkg, `package for "${query}"`);
    assert.equal(match.name, name, `name for "${query}"`);
  }
});

test('findApp returns null for unknown names', () => {
  assert.equal(findApp('browser'), null);
  assert.equal(findApp('home'), null);
  assert.equal(findApp(''), null);
});

test('installed list picks the right package and marks missing apps', () => {
  const installed = new Set(['com.google.android.youtube.tv', 'com.sonos.acr.tv']);
  const yt = findApp('youtube', { installed });
  assert.equal(yt.installed, true);
  assert.equal(yt.package, 'com.google.android.youtube.tv');

  const sonos = findApp('sonos', { installed });
  assert.equal(sonos.installed, true);
  assert.equal(sonos.package, 'com.sonos.acr.tv');

  const netflix = findApp('netflix', { installed });
  assert.equal(netflix.installed, false);
});

test('custom apps from config are matched', () => {
  const match = findApp('my iptv', { customApps: { 'My IPTV': 'com.example.iptv' } });
  assert.equal(match.package, 'com.example.iptv');
  assert.equal(match.name, 'My IPTV');
});

test('unknown installed packages are matched by words in the package name', () => {
  const installed = new Set(['com.google.android.youtube.tv', 'com.spotube.app']);
  const match = findApp('spotube', { installed });
  assert.ok(match);
  assert.equal(match.package, 'com.spotube.app');
  assert.equal(match.derived, true);
});
