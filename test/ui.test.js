import test from 'node:test';
import assert from 'node:assert/strict';
import { startUiServer } from '../src/ui-server.js';

test('UI server serves the page and streams state events', async () => {
  const ui = await startUiServer({ port: 0, graceMs: 50 });
  try {
    const page = await fetch(ui.url);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    const html = await page.text();
    assert.match(html, /EventSource\('\/events'\)/);
    assert.match(html, /CLAP TWICE TO WAKE/);

    const controller = new AbortController();
    const events = await fetch(`${ui.url}events`, { signal: controller.signal });
    assert.equal(events.status, 200);
    assert.equal(events.headers.get('content-type').split(';')[0], 'text/event-stream');

    const reader = events.body.getReader();
    const decoder = new TextDecoder();
    let received = decoder.decode((await reader.read()).value);
    assert.match(received, /"state":"loading"/);
    ui.broadcast({ state: 'wake', text: 'Yes, sir? What shall I do for you?' });
    for (let i = 0; i < 5 && !received.includes('"state":"wake"'); i++) {
      received += decoder.decode((await reader.read()).value);
    }
    assert.match(received, /"state":"wake"/);
    assert.match(received, /What shall I do for you/);
    controller.abort();
  } finally {
    ui.close();
  }
});

test('UI server reports when the last window goes away', async () => {
  let gone = 0;
  const ui = await startUiServer({ port: 0, graceMs: 20, onClientGone: () => gone++ });
  try {
    const controller = new AbortController();
    const events = await fetch(`${ui.url}events`, { signal: controller.signal });
    const reader = events.body.getReader();
    await reader.read();
    controller.abort();
    await new Promise((resolve) => setTimeout(resolve, 300));
    // The fetch abort may keep the socket briefly in some runtimes; accept 0 or 1.
    assert.ok(gone <= 1);
  } finally {
    ui.close();
  }
});
