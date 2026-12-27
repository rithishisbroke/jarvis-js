// Personal calendar events added by voice, saved in calendar.json.
// Dates are month/day pairs. Birthdays and anniversaries repeat every year.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.js';
import { normalize } from './fuzzy.js';

const DEFAULT_FILE = process.env.JARVIS_CALENDAR || path.join(ROOT, 'calendar.json');
const MAX_EVENTS = 200;

const MONTHS = {
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12,
};

export const MONTH_NAMES = [
  '', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function cap(text) {
  const s = String(text ?? '').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

// "my birthday" -> "your birthday"
function toSecondPerson(text) {
  return String(text ?? '')
    .replace(/\bi am\b/g, 'you are')
    .replace(/\bi m\b/g, 'you are')
    .replace(/\bi ve\b/g, 'you have')
    .replace(/\bi ll\b/g, 'you will')
    .replace(/\bmy\b/g, 'your')
    .replace(/\bmine\b/g, 'yours')
    .replace(/\bme\b/g, 'you')
    .replace(/\bi\b/g, 'you')
    .replace(/\s+/g, ' ')
    .trim();
}

const UNITS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const TEENS = ['ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty'];

function cardinalWord(n) {
  if (n < 10) return UNITS[n];
  if (n < 20) return TEENS[n - 10];
  const ten = Math.floor(n / 10);
  const unit = n % 10;
  return TENS[ten] + (unit ? ` ${UNITS[unit]}` : '');
}

function ordinalWord(n) {
  const units = {
    1: 'first', 2: 'second', 3: 'third', 4: 'fourth', 5: 'fifth',
    6: 'sixth', 7: 'seventh', 8: 'eighth', 9: 'ninth',
  };
  const teens = {
    10: 'tenth', 11: 'eleventh', 12: 'twelfth', 13: 'thirteenth', 14: 'fourteenth',
    15: 'fifteenth', 16: 'sixteenth', 17: 'seventeenth', 18: 'eighteenth', 19: 'nineteenth',
  };
  if (units[n]) return units[n];
  if (teens[n]) return teens[n];
  if (n === 20) return 'twentieth';
  if (n === 30) return 'thirtieth';
  if (n > 20 && n < 30) return `twenty ${units[n - 20]}`;
  if (n === 31) return 'thirty first';
  return '';
}

const DAY_WORDS = new Map();
for (let n = 1; n <= 31; n++) {
  DAY_WORDS.set(cardinalWord(n), n);
  const ord = ordinalWord(n);
  if (ord) DAY_WORDS.set(ord, n);
}

function parseDay(text) {
  const s = normalize(text)
    .replace(/\b(?:the|of)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return null;
  const m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?$/);
  if (m) {
    const n = Number(m[1]);
    return n >= 1 && n <= 31 ? n : null;
  }
  return DAY_WORDS.get(s) || null;
}

// Parse "february 14", "14th of february", "may 7", "today", "tomorrow".
// Returns { month, day, relative?, year? } or null.
export function parseDatePhrase(text, now = new Date()) {
  const raw = normalize(text)
    .replace(/\b(?:every year|yearly|each year)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return null;
  const strip = raw.replace(/^(?:on|for|the)\s+/, '').trim();
  if (/^(?:today|tonight)$/.test(strip)) {
    return { month: now.getMonth() + 1, day: now.getDate(), relative: 'today' };
  }
  if (/^tomorrow$/.test(strip)) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    return { month: d.getMonth() + 1, day: d.getDate(), relative: 'tomorrow' };
  }
  if (/^yesterday$/.test(strip)) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    return { month: d.getMonth() + 1, day: d.getDate(), relative: 'yesterday' };
  }

  const tokens = strip.split(' ').filter((t) => !['on', 'the', 'of'].includes(t));
  let year = null;
  const yearIndex = tokens.findIndex((t) => /^\d{4}$/.test(t));
  if (yearIndex >= 0) {
    year = Number(tokens[yearIndex]);
    tokens.splice(yearIndex, 1);
  }
  const monthIndex = tokens.findIndex((t) => MONTHS[t]);
  if (monthIndex < 0) return null;
  const month = MONTHS[tokens[monthIndex]];
  tokens.splice(monthIndex, 1);
  const day = parseDay(tokens.join(' '));
  if (!day) return null;
  const maxDay = new Date(year || now.getFullYear(), month, 0).getDate();
  if (day > maxDay) return null;
  const out = { month, day };
  if (year) out.year = year;
  return out;
}

export function formatDayMonth(month, day) {
  return `${day} ${MONTH_NAMES[month]}`;
}

export function formatDateLong(date) {
  return `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTH_NAMES[date.getMonth() + 1]}`;
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export class Calendar {
  constructor({ file, log = () => {} } = {}) {
    this.file = file ? (path.isAbsolute(file) ? file : path.join(ROOT, file)) : DEFAULT_FILE;
    this.log = log;
    this.data = this.read();
  }

  read() {
    const empty = { events: [] };
    try {
      if (!fs.existsSync(this.file)) return empty;
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const list = Array.isArray(parsed?.events) ? parsed.events : [];
      const events = list
        .filter((e) => e && typeof e.id === 'string' && typeof e.text === 'string' && e.text.trim())
        .filter((e) => Number.isInteger(e.month) && e.month >= 1 && e.month <= 12 && Number.isInteger(e.day) && e.day >= 1 && e.day <= 31)
        .map((e) => ({
          id: e.id,
          text: e.text.trim(),
          month: e.month,
          day: e.day,
          year: Number.isInteger(e.year) ? e.year : null,
          yearly: !!e.yearly,
          kept: !!e.kept,
          createdAt: Number(e.createdAt) || 0,
        }));
      return { events };
    } catch (err) {
      this.log(`Could not read calendar (${err.message}).`);
      return empty;
    }
  }

  save() {
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2) + '\n');
      return true;
    } catch (err) {
      this.log(`Could not save calendar (${err.message}).`);
      return false;
    }
  }

  get(id) {
    return this.data.events.find((e) => e.id === id) || null;
  }

  add({ text, month, day, year = null, yearly = false, now = new Date() }) {
    let clean = normalize(text)
      .replace(/^(?:the|a|an)\s+/, '')
      .replace(/\s+(?:sir|please|na)$/, '')
      .trim();
    if (!clean) return null;
    clean = toSecondPerson(clean);
    if (/birthday|anniversary/.test(clean)) yearly = true;
    if (!Number.isInteger(month) || month < 1 || month > 12) return null;
    const maxDay = new Date(year || now.getFullYear(), month, 0).getDate();
    if (!Number.isInteger(day) || day < 1 || day > maxDay) return null;

    let occurrenceYear = null;
    if (!yearly) {
      if (Number.isInteger(year)) {
        occurrenceYear = year;
      } else {
        const today = startOfDay(now);
        occurrenceYear = now.getFullYear();
        if (new Date(occurrenceYear, month - 1, day) < today) occurrenceYear += 1;
      }
    }

    const existing = this.data.events.find(
      (e) => e.month === month && e.day === day && normalize(e.text) === clean,
    );
    if (existing) {
      existing.yearly = !!yearly;
      existing.year = occurrenceYear;
      existing.kept = false;
      this.save();
      return { event: existing, updated: true };
    }

    const event = {
      id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      text: clean,
      month,
      day,
      year: occurrenceYear,
      yearly: !!yearly,
      kept: false,
      createdAt: Date.now(),
    };
    this.data.events.push(event);
    if (this.data.events.length > MAX_EVENTS) this.data.events = this.data.events.slice(-MAX_EVENTS);
    this.save();
    return { event, updated: false };
  }

  remove(id) {
    const before = this.data.events.length;
    this.data.events = this.data.events.filter((e) => e.id !== id);
    if (this.data.events.length === before) return false;
    this.save();
    return true;
  }

  keep(id) {
    const event = this.get(id);
    if (!event) return false;
    event.kept = true;
    this.save();
    return true;
  }

  // All events with this month and day, in any year.
  eventsOn(month, day) {
    return this.data.events.filter((e) => e.month === month && e.day === day);
  }

  // Events that fall on this exact date (yearly ones repeat).
  occurrencesOn(date) {
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const day = date.getDate();
    return this.data.events.filter(
      (e) => e.month === month && e.day === day && (e.yearly || e.year === year),
    );
  }

  upcoming(now = new Date(), { days = 7 } = {}) {
    const start = startOfDay(now);
    const items = [];
    for (let i = 0; i < days; i++) {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      for (const event of this.occurrencesOn(date)) items.push({ event, date });
    }
    return items;
  }

  upcomingList(now = new Date(), { limit = 8 } = {}) {
    const today = startOfDay(now);
    const items = [];
    for (const event of this.data.events) {
      if (event.yearly) {
        let date = new Date(today.getFullYear(), event.month - 1, event.day);
        if (date < today) date = new Date(today.getFullYear() + 1, event.month - 1, event.day);
        items.push({ event, date });
      } else if (event.year) {
        const date = new Date(event.year, event.month - 1, event.day);
        if (date >= today) items.push({ event, date });
      }
    }
    items.sort((a, b) => a.date - b.date || a.event.createdAt - b.event.createdAt);
    return items.slice(0, limit);
  }

  // One-time events whose day is over and that the user has not kept.
  pastEvents(now = new Date()) {
    const today = startOfDay(now);
    return this.data.events
      .filter((e) => !e.yearly && !e.kept && e.year && new Date(e.year, e.month - 1, e.day) < today)
      .sort((a, b) => new Date(a.year, a.month - 1, a.day) - new Date(b.year, b.month - 1, b.day));
  }
}

export { cap };
