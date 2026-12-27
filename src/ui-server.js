// Small local web server for the Jarvis UI. It serves the page and sends
// state updates to the page with Server-Sent Events (no extra packages).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PAGE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui.html');

// Resolves to { port, url, broadcast, lastState, close }.
export function startUiServer({ host = '127.0.0.1', port = 0, graceMs = 5000, onClientGone } = {}) {
  const clients = new Set();
  const page = fs.readFileSync(PAGE);
  let lastState = { state: 'loading' };
  let everConnected = false;
  let goneTimer = null;
  let closed = false;

  function broadcast(event) {
    lastState = event;
    const data = `event: state\ndata: ${JSON.stringify(event)}\n\n`;
    for (const res of clients) {
      try {
        res.write(data);
      } catch {
        // disconnected; the close handler removes it
      }
    }
  }

  function send(res, chunk) {
    try {
      res.write(chunk);
    } catch {
      // disconnected
    }
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': page.length,
        'Cache-Control': 'no-store',
      });
      res.end(page);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write('retry: 1000\n\n');
      send(res, `event: state\ndata: ${JSON.stringify(lastState)}\n\n`);
      clients.add(res);
      everConnected = true;
      if (goneTimer) {
        clearTimeout(goneTimer);
        goneTimer = null;
      }
      const ping = setInterval(() => send(res, ': ping\n\n'), 15000);
      let dropped = false;
      const drop = () => {
        if (dropped) return;
        dropped = true;
        clearInterval(ping);
        clients.delete(res);
        if (!closed && everConnected && clients.size === 0 && onClientGone) {
          if (goneTimer) clearTimeout(goneTimer);
          goneTimer = setTimeout(() => {
            goneTimer = null;
            if (clients.size === 0 && !closed) onClientGone();
          }, graceMs);
        }
      };
      req.on('close', drop);
      req.on('error', drop);
      res.on('close', drop);
      res.on('error', drop);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      resolve({
        port: addr.port,
        url: `http://${host}:${addr.port}/`,
        broadcast,
        get lastState() {
          return lastState;
        },
        close() {
          if (closed) return;
          closed = true;
          if (goneTimer) clearTimeout(goneTimer);
          for (const res of clients) {
            try {
              res.end();
            } catch {
              // already gone
            }
          }
          clients.clear();
          server.close();
          server.closeAllConnections?.();
        },
      });
    });
  });
}
