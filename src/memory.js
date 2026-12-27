// Small local memory for things the user asks Jarvis to remember.
// Notes are saved as JSON in memory.json (or the file set by memory.file).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.js';
import { normalize, similarity } from './fuzzy.js';

const DEFAULT_FILE = process.env.JARVIS_MEMORY || path.join(ROOT, 'memory.json');
const MAX_FACTS = 50;

function cap(text) {
  const s = String(text ?? '').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

// "my wifi password is blue" -> "your wifi password is blue"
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

export class Memory {
  constructor({ file, log = () => {} } = {}) {
    this.file = file ? (path.isAbsolute(file) ? file : path.join(ROOT, file)) : DEFAULT_FILE;
    this.log = log;
    this.data = this.read();
  }

  read() {
    const empty = { name: '', facts: [] };
    try {
      if (!fs.existsSync(this.file)) return empty;
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!parsed || typeof parsed !== 'object') return empty;
      return {
        name: typeof parsed.name === 'string' ? parsed.name : '',
        facts: Array.isArray(parsed.facts)
          ? parsed.facts.filter((f) => f && typeof f.key === 'string' && typeof f.text === 'string')
          : [],
      };
    } catch (err) {
      this.log(`Could not read memory (${err.message}).`);
      return empty;
    }
  }

  save() {
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2) + '\n');
      return true;
    } catch (err) {
      this.log(`Could not save memory (${err.message}).`);
      return false;
    }
  }

  setName(name) {
    const clean = normalize(name)
      .replace(/ (?:sir|please|na)$/, '')
      .trim();
    if (!clean) return '';
    this.data.name = clean;
    this.save();
    return clean;
  }

  remember(text) {
    const raw = normalize(text)
      .replace(/^(?:that )/, '')
      .replace(/ (?:sir|please|na)$/, '')
      .trim();
    if (!raw) return null;
    const match = raw.match(/^my (.+?) is (.+)$/);
    const key = match ? match[1].trim() : '';
    const statement = toSecondPerson(raw);
    if (key) {
      const existing = this.data.facts.find((f) => f.key === key);
      if (existing) existing.text = statement;
      else this.data.facts.push({ key, text: statement });
    } else if (!this.data.facts.some((f) => f.text === statement)) {
      this.data.facts.push({ key: '', text: statement });
    }
    if (this.data.facts.length > MAX_FACTS) this.data.facts = this.data.facts.slice(-MAX_FACTS);
    this.save();
    return { key, text: statement };
  }

  forget(what) {
    if (what === 'all') {
      const count = this.data.facts.length + (this.data.name ? 1 : 0);
      this.data = { name: '', facts: [] };
      this.save();
      return { count, mode: 'all' };
    }
    if (what === 'name') {
      const had = !!this.data.name;
      this.data.name = '';
      this.save();
      return { count: had ? 1 : 0, mode: 'name' };
    }
    const q = normalize(what)
      .replace(/^(?:that |about )/, '')
      .replace(/ (?:sir|please|na)$/, '')
      .trim();
    if (!q) return { count: 0, mode: 'fact' };
    const before = this.data.facts.length;
    this.data.facts = this.data.facts.filter((f) => {
      const keyHit = f.key && (f.key === q || f.key.includes(q) || q.includes(f.key) || similarity(f.key, q) >= 0.8);
      const textHit = f.text.includes(q);
      return !(keyHit || textHit);
    });
    let count = before - this.data.facts.length;
    if (this.data.name && (q === 'my name' || q === 'name' || this.data.name.includes(q) || q.includes(this.data.name))) {
      this.data.name = '';
      count++;
    }
    this.save();
    return { count, mode: 'fact' };
  }

  recallTopic(topic) {
    const t = normalize(topic)
      .replace(/ (?:sir|please|na)$/, '')
      .trim();
    if (!t) return null;
    for (const fact of this.data.facts) {
      if (!fact.key) continue;
      if (fact.key === t || fact.key.includes(t) || t.includes(fact.key) || similarity(fact.key, t) >= 0.8) {
        return fact.text;
      }
    }
    return null;
  }

  list() {
    const items = [];
    if (this.data.name) items.push(`your name is ${this.data.name}`);
    for (const fact of this.data.facts) items.push(fact.text);
    return items;
  }

  // Answer a memory question, or return null when the question is not about memory.
  answer(text) {
    const t = normalize(text);
    if (!t) return null;
    if (
      /^(?:what is my name|what s my name|whats my name|do you know my name|do you remember my name|remember my name|what am i called|what are you calling me|who am i)$/.test(
        t,
      )
    ) {
      if (this.data.name) return `Your name is ${cap(this.data.name)}, sir.`;
      return 'I do not know your name yet, sir. Say: remember my name is, and then your name.';
    }
    if (
      /^(?:what do you remember|what do you remember about me|what do you know about me|what have i told you|do you remember anything|tell me what you remember)$/.test(
        t,
      )
    ) {
      const items = this.list();
      if (!items.length) return 'I do not remember anything yet, sir.';
      if (items.length === 1) return `I remember that ${items[0]}, sir.`;
      return `I remember ${items.length} things: ${items.join('; ')}, sir.`;
    }
    const match = t.match(/^(?:what is|what s|whats|what was|do you remember|do you know) my (.+)$/);
    if (match) {
      const topic = match[1]
        .replace(/ (?:sir|please|na)$/, '')
        .trim();
      const hit = this.recallTopic(topic);
      if (hit) return `${cap(hit)}, sir.`;
    }
    return null;
  }
}
