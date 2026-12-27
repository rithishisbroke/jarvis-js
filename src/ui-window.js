// Opens the Jarvis page as its own app window with a Chromium-based browser
// (--app mode). Falls back to Firefox when Chromium is not found or fails to start.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findBinary } from './audio.js';

const CHROMIUM_NAMES = [
  'chromium',
  'chromium-browser',
  'google-chrome-stable',
  'google-chrome',
  'brave',
  'brave-browser',
  'microsoft-edge-stable',
  'vivaldi-stable',
];

function chromiumBrowsers() {
  const found = [];
  for (const name of CHROMIUM_NAMES) {
    const bin = findBinary(name);
    if (bin) found.push(bin);
  }
  // AppImage browsers, for example ~/AppImages/chromium_web_browser.appimage
  try {
    const dir = path.join(os.homedir(), 'AppImages');
    for (const file of fs.readdirSync(dir)) {
      if (!/\.appimage$/i.test(file) || !/chrom|brave|edge|vivaldi/i.test(file)) continue;
      const bin = path.join(dir, file);
      try {
        fs.accessSync(bin, fs.constants.X_OK);
        found.push(bin);
      } catch {
        // not executable
      }
    }
  } catch {
    // no AppImages folder
  }
  return found;
}

// Quick probe: does this browser binary actually run? Broken AppImages fail immediately.
function probe(bin) {
  return new Promise((resolve) => {
    let settled = false;
    const child = spawn(bin, ['--version'], { stdio: 'ignore' });
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      try {
        child.kill();
      } catch {
        // ignore
      }
      resolve(ok);
    };
    child.on('error', () => finish(false));
    child.on('exit', (code) => finish(code === 0));
    // If nothing happens within 2s, assume it works and proceed.
    setTimeout(() => finish(true), 2000);
  });
}

// Launches a browser and resolves true only if the process actually starts.
function tryLaunch(bin, args) {
  return new Promise((resolve) => {
    let settled = false;
    const child = spawn(bin, args, { stdio: 'ignore' });
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      if (ok) {
        try {
          child.unref();
        } catch {
          // ignore
        }
      } else {
        try {
          child.kill();
        } catch {
          // ignore
        }
      }
      resolve(ok);
    };
    child.on('spawn', () => finish(true));
    child.on('error', () => finish(false));
    // Some binaries report neither event quickly; treat no error after a short
    // delay as success so the window can open.
    setTimeout(() => finish(true), 700);
  });
}

// Returns true when a browser window was started.
export async function openJarvisWindow(url, { log = () => {} } = {}) {
  const profileDir = path.join(os.tmpdir(), 'jarvis-ui-chromium');
  fs.mkdirSync(profileDir, { recursive: true });

  for (const bin of chromiumBrowsers()) {
    if (!(await probe(bin))) {
      log(`Skipping ${path.basename(bin)} (it does not run).`);
      continue;
    }
    const ok = await tryLaunch(bin, [
      `--app=${url}`,
      '--window-size=1040,780',
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=Translate',
      '--class=Jarvis',
      '--name=Jarvis',
    ]);
    if (ok) {
      log(`Opening the Jarvis window (${path.basename(bin)}).`);
      return true;
    }
    log(`Could not start ${path.basename(bin)}; trying the next browser.`);
  }

  const firefox = findBinary('firefox');
  if (firefox) {
    if (!(await probe(firefox))) {
      log('Firefox does not run; cannot open a window.');
    } else {
      const ffProfile = path.join(os.tmpdir(), 'jarvis-ui-firefox');
      fs.mkdirSync(ffProfile, { recursive: true });
      const ok = await tryLaunch(firefox, [
        '--new-instance',
        '--no-remote',
        '--profile',
        ffProfile,
        '--width=1040',
        '--height=780',
        url,
      ]);
      if (ok) {
        log('Opening the Jarvis window (firefox).');
        return true;
      }
    }
  }

  return false;
}
