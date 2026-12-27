// Adds a "J.A.R.V.I.S." launcher to the desktop app menu.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './config.js';

export function installDesktopEntry({ root = ROOT } = {}) {
  const dir = path.join(os.homedir(), '.local', 'share', 'applications');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'jarvis.desktop');
  const launcher = path.join(root, 'bin', 'jarvis');
  const icon = path.join(root, 'assets', 'jarvis.svg');
  const content = [
    '[Desktop Entry]',
    'Type=Application',
    'Version=1.0',
    'Name=J.A.R.V.I.S.',
    'Comment=Voice assistant for your TV',
    `Exec="${launcher}" ui`,
    `Icon=${icon}`,
    'Terminal=false',
    'Categories=Utility;AudioVideo;',
    'StartupNotify=true',
    'StartupWMClass=Jarvis',
    '',
  ].join('\n');
  fs.writeFileSync(file, content);
  try {
    execFileSync('update-desktop-database', [dir], { stdio: 'ignore' });
  } catch {
    // optional tool
  }
  return file;
}
