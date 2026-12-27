// Timed reminders, saved in reminders.json so they survive restarts.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.js';
import { normalize, similarity } from './fuzzy.js';

const DEFAULT_FILE = process.env.JARVIS_REMINDERS || path.join(ROOT, 'reminders.json');
const MAX_REMINDERS = 100;

function newId() {
  return `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function cleanText(text) {
  return normalize(text)
    .replace(/^(?:that|to)\s+/, '')
    .replace(/\s+(?:sir|please|na)$/, '')
    .trim();
}

export class ReminderStore {
  constructor({ file, log = () => {} } = {}) {
    this.file = file ? (path.isAbsolute(file) ? file : path.join(ROOT, file)) : DEFAULT_FILE;
    this.log = log;
    this.data = this.read();
  }

  read() {
    const empty = { reminders: [] };
    try {
      if (!fs.existsSync(this.file)) return empty;
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const list = Array.isArray(parsed?.reminders) ? parsed.reminders : [];
      const reminders = list
        .filter((r) => r && typeof r.text === 'string' && r.text.trim() && Number.isFinite(Number(r.dueAt)))
        .map((r) => ({
          id: typeof r.id === 'string' && r.id ? r.id : newId(),
          text: r.text.trim(),
          dueAt: Number(r.dueAt),
          label: typeof r.label === 'string' ? r.label : '',
          createdAt: Number(r.createdAt) || Date.now(),
          status: r.status === 'fired' ? 'fired' : 'pending',
          firedAt: r.firedAt ? Number(r.firedAt) : null,
          dismissed: !!r.dismissed,
        }));
      return { reminders };
    } catch (err) {
      this.log(`Could not read reminders (${err.message}).`);
      return empty;
    }
  }

  save() {
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2) + '\n');
      return true;
    } catch (err) {
      this.log(`Could not save reminders (${err.message}).`);
      return false;
    }
  }

  add({ text, dueAt, label = '' }) {
    const entry = {
      id: newId(),
      text: cleanText(text) || 'your reminder',
      dueAt: Number(dueAt),
      label: typeof label === 'string' ? label : '',
      createdAt: Date.now(),
      status: 'pending',
      firedAt: null,
      dismissed: false,
    };
    this.data.reminders.push(entry);
    if (this.data.reminders.length > MAX_REMINDERS) {
      const active = this.data.reminders.filter((r) => !r.dismissed);
      this.data.reminders = active.slice(-MAX_REMINDERS);
    }
    this.save();
    return entry;
  }

  get(id) {
    return this.data.reminders.find((r) => r.id === id) || null;
  }

  list() {
    return this.data.reminders
      .filter((r) => !r.dismissed)
      .sort((a, b) => a.dueAt - b.dueAt || a.createdAt - b.createdAt);
  }

  remove(id) {
    const before = this.data.reminders.length;
    this.data.reminders = this.data.reminders.filter((r) => r.id !== id);
    if (this.data.reminders.length === before) return false;
    this.save();
    return true;
  }

  clear() {
    const count = this.data.reminders.filter((r) => !r.dismissed).length;
    this.data.reminders = [];
    this.save();
    return count;
  }

  cancelMatching(query) {
    const q = normalize(query)
      .replace(/^(?:about|for|to|that says|saying|the|my)\s+/, '')
      .replace(/\s+(?:sir|please|na)$/, '')
      .trim();
    if (!q) return [];
    const removed = [];
    this.data.reminders = this.data.reminders.filter((r) => {
      if (r.dismissed) return true;
      const text = normalize(r.text);
      const hit = text.includes(q) || (text.length >= 3 && q.includes(text)) || similarity(text, q) >= 0.8;
      if (hit) removed.push(r);
      return !hit;
    });
    if (removed.length) this.save();
    return removed;
  }

  upcomingPending(now = Date.now()) {
    return this.data.reminders
      .filter((r) => !r.dismissed && r.status === 'pending' && r.dueAt > now)
      .sort((a, b) => a.dueAt - b.dueAt);
  }

  markFired(id, now = Date.now()) {
    const entry = this.get(id);
    if (!entry) return false;
    entry.status = 'fired';
    entry.firedAt = now;
    this.save();
    return true;
  }

  dismiss(id) {
    const entry = this.get(id);
    if (!entry) return false;
    entry.dismissed = true;
    this.save();
    return true;
  }

  // Reminders that are done or overdue and still need an answer.
  forPrompt(now = Date.now()) {
    return this.data.reminders
      .filter((r) => !r.dismissed && (r.status === 'fired' || r.dueAt <= now))
      .sort((a, b) => a.dueAt - b.dueAt);
  }
}
