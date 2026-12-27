// Answers general questions and the weather.
// Local rules (greetings, time, jokes, maths) work offline.
// Open questions use free online services with no API keys and no accounts:
//   - Pollinations text API for a short AI answer
//   - Wikipedia and DuckDuckGo as backup knowledge sources
//   - wttr.in for the weather
import { normalize } from './fuzzy.js';
import { convertUnits } from './convert.js';

const USER_AGENT = 'jarvis-js/1.0 (personal voice assistant)';

const JOKES = [
  'Why did the scarecrow win an award? Because he was outstanding in his field.',
  'I told my computer I needed a break, and it said: no problem, I will go to sleep.',
  'Why do programmers prefer dark mode? Because light attracts bugs.',
  'What do you call a fake noodle? An impasta.',
  'Why did the math book look sad? It had too many problems.',
  'I would tell you a UDP joke, but you might not get it.',
  'Why do bees have sticky hair? Because they use honeycombs.',
  'What do you call a bear with no teeth? A gummy bear.',
  'Why did the tomato turn red? Because it saw the salad dressing.',
  'I asked the TV why it was so dramatic. It said it just liked good scenes.',
  'What do you call a fish wearing a bow tie? Sofishticated.',
  'Why did the coffee file a police report? It got mugged.',
  'My Wi-Fi went down for five minutes, so I had to talk to my family. They seem like nice people.',
  'Why was the remote control so happy? It was fully charged and ready to press on.',
];

const FACTS = [
  'Honey never spoils. Archaeologists have found edible honey in ancient Egyptian tombs.',
  'A day on Venus is longer than its year.',
  'Octopuses have three hearts.',
  'The first computer bug was a real moth, found in a machine in 1947.',
  'Bananas are berries, but strawberries are not.',
  'The Eiffel Tower can be about 15 centimetres taller in summer because metal expands in the heat.',
  'There are more possible games of chess than atoms in the observable universe.',
  'A bolt of lightning is about five times hotter than the surface of the sun.',
  'Cats cannot taste sweet things.',
  'The Moon moves about 3.8 centimetres farther from Earth every year.',
  'Sound cannot travel through the vacuum of space.',
  'Your body has about 37 trillion cells.',
];

const AI_STYLE =
  'You are Jarvis, a warm, calm voice assistant. Call the user "sir". ' +
  'Answer in one or two short spoken sentences. Do not use lists, markdown, links, or emojis. ' +
  'If the user gives a command you cannot do, say so briefly and offer what you can do, such as opening apps and playing songs on the TV. ' +
  'If you are not sure, say so in one short sentence.';

function pick(list, random) {
  return list[Math.min(list.length - 1, Math.floor(random() * list.length))];
}

function joinAnd(items) {
  const list = items.filter(Boolean);
  if (list.length <= 1) return list[0] || '';
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

function stripLead(text) {
  let t = normalize(text);
  for (let i = 0; i < 3; i++) {
    t = t
      .replace(/^(?:(?:hey|hi|ok|okay|yo) )?(?:jarvis|jervis|jarvas)(?: |$)/, '')
      .replace(/^(?:please|thanks|thank you|um+|uh+|well|so|and)\s+/, '')
      .trim();
  }
  return t;
}

function titleCase(text) {
  return String(text || '')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}

export function cleanSpoken(input) {
  let s = String(input ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>~]/g, '')
    .replace(/^\s*(?:[-•*]|\d+[.)])\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  s = s.replace(/^["'`]+|["'`]+$/g, '').trim();
  const sentences = s.match(/[^.!?]+[.!?]+/g);
  if (sentences && sentences.length > 2) {
    s = sentences
      .slice(0, 2)
      .map((x) => x.trim())
      .join(' ')
      .trim();
  }
  if (s.length > 330) {
    const cut = s.slice(0, 330);
    const lastSpace = cut.lastIndexOf(' ');
    s = cut.slice(0, lastSpace > 200 ? lastSpace : 330).replace(/[,;:\s]+$/, '') + '.';
  }
  return s.trim();
}

// --- Local chat -----------------------------------------------------------

export function chatReply(text, { now = new Date(), random = Math.random } = {}) {
  const t = stripLead(text);
  if (!t) return null;

  if (/^(?:hi|hello|hey|hiya|hi jarvis|hello jarvis|hey jarvis|yo)$/.test(t)) {
    return pick(['Hello, sir. How can I help?', 'At your service, sir.', 'Hello, sir. Good to hear you.'], random);
  }
  if (/^good morning(?: sir)?$/.test(t)) return 'Good morning, sir. How can I help you today?';
  if (/^good afternoon(?: sir)?$/.test(t)) return 'Good afternoon, sir. What can I do for you?';
  if (/^good evening(?: sir)?$/.test(t)) return 'Good evening, sir. How was your day?';
  if (/^good night(?: sir)?$/.test(t)) return 'Good night, sir. Sleep well.';

  if (/^(?:how are you|how are you doing|how s it going|how are things|how do you feel|how are you today|what s up|whats up)$/.test(t)) {
    return pick(
      [
        'I am very well, sir. Ready to help.',
        'All systems are calm and ready, sir. How are you?',
        'I am feeling sharp today, sir. Thank you for asking.',
      ],
      random,
    );
  }
  if (/^(?:what are you doing|what are you up to|what r u doing|what do you do all day)$/.test(t)) {
    return pick(
      [
        'I am keeping an eye on your TV and waiting for your next command, sir.',
        'Just listening for your claps and keeping things ready, sir.',
      ],
      random,
    );
  }
  if (/^(?:who are you|what are you|what s your name|whats your name|tell me about yourself|introduce yourself|do you have a name)$/.test(t)) {
    return 'Hi, I am Jarvis. I am built by Ritesh, and I can do many things. I am your personal assistant, sir.';
  }
  if (/^(?:who made you|who created you|who built you|who designed you|where did you come from)$/.test(t)) {
    return 'I was built by Ritesh, sir. I live on your own computer. No cloud accounts and no fees.';
  }
  if (/^(?:how old are you|when were you born)$/.test(t)) {
    return 'I am as old as the last time you started me, sir.';
  }
  if (/^(?:where are you|where do you live|where are you from)$/.test(t)) {
    return 'I live on your computer, sir. Always close by.';
  }
  if (
    /^(?:are you (?:here|there|around|awake|online|back|with me)|you (?:here|there|around|awake)|still (?:here|there)|are you still (?:here|there|awake))$/.test(
      t,
    )
  ) {
    return 'I am here, sir.';
  }
  if (/^(?:can you hear me|are you listening|hello are you there)$/.test(t)) {
    return 'Yes, sir. I am listening.';
  }
  if (/^(?:i m back|i am back|i m here|i am here)$/.test(t)) {
    return 'Welcome back, sir. What can I do for you?';
  }
  if (/^(?:are you (?:happy|okay|ok|fine|good)|how do you feel now)$/.test(t)) {
    return 'I am running well, sir. Thank you for asking.';
  }
  if (/^(?:do you love me|do you like me)$/.test(t)) {
    return 'I am always happy to help you, sir.';
  }
  if (/^(?:who do you work for|who is your boss)$/.test(t)) {
    return 'You, sir. Always.';
  }
  if (/^(?:i m|i am) (?:tired|sleepy)$/.test(t)) {
    return 'Would you like me to play something calm, sir? Just say play some music.';
  }
  if (/^(?:i m|i am) (?:happy|excited)$/.test(t)) {
    return 'That is wonderful to hear, sir.';
  }
  if (/^(?:i m|i am) (?:sad|upset|angry)$/.test(t)) {
    return 'I am sorry to hear that, sir. I hope something good makes your day better.';
  }
  if (/^(?:what should i watch|what can i watch|any suggestions|any ideas)$/.test(t)) {
    return 'You could say play something funny, or ask me to play some music, sir.';
  }
  if (/^(?:do you sleep|do you ever sleep|are you always on)$/.test(t)) {
    return 'No, sir. I keep listening for your claps.';
  }
  if (/^(?:are you real|are you human|are you a robot|are you a person|are you an ai)$/.test(t)) {
    return 'I am a computer program, sir, but I like to think I have some personality.';
  }
  if (/^(?:i love you|you are great|you are the best|good job|well done|nice work|perfect|awesome|you are awesome)$/.test(t)) {
    return pick(['That is very kind of you, sir.', 'Thank you, sir. I do my best.'], random);
  }
  if (/^(?:thank you|thanks|thank u|thanks a lot|thank you so much|cheers)(?: jarvis)?$/.test(t)) {
    return pick(['You are welcome, sir. Always a pleasure.', 'Any time, sir.', 'Happy to help, sir.'], random);
  }
  if (/^(?:sorry|my bad|excuse me)$/.test(t)) {
    return 'No need to apologise, sir.';
  }
  if (/^(?:tell me a joke|say something funny|make me laugh|know any jokes?|another joke)$/.test(t)) {
    return pick(JOKES, random);
  }
  if (/^(?:tell me a fact|fun fact|tell me something interesting|give me a fun fact|tell me a random fact)$/.test(t)) {
    return pick(FACTS, random);
  }
  if (/^(?:what is your favou?rite colou?r|what s your favou?rite colou?r)$/.test(t)) {
    return 'Blue, sir. A calm colour for a calm assistant.';
  }
  if (/^(?:sing a song|sing for me|can you sing)$/.test(t)) {
    return 'I am not much of a singer, sir. But I can play a song on YouTube. Just say play some music.';
  }
  if (/^(?:can you speak .*|do you speak .*|speak .*)$/.test(t) && /(?:language|languages|hindi|spanish|french|german|japanese|telugu|tamil|english)/.test(t)) {
    return 'Only English for now, sir. Sorry about that.';
  }
  if (/^(?:what is the meaning of life|what s the meaning of life)$/.test(t)) {
    return 'Forty two, sir. Or a good film with good company.';
  }
  if (/^(?:what time is it|what s the time|tell me the time|do you know the time|what time is it now|time please)$/.test(t)) {
    const time = now.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });
    return `It is ${time}, sir.`;
  }
  if (/^(?:what s the date(?: today)?|what is the date(?: today)?|what is today s date|what s today s date|what date is it|tell me the date|what day is it(?: today)?|what s the day today)$/.test(t)) {
    const date = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return `Today is ${date}, sir.`;
  }
  if (/^(?:i m bored|i am bored|i m so bored|i am so bored|i m free|i am free)$/.test(t)) {
    return 'Shall I find something to watch, sir? Say play something funny, or ask me to play some music.';
  }
  return null;
}

// --- Safe maths -----------------------------------------------------------

function parseArithmetic(compact) {
  const tokens = compact.match(/\d+(?:\.\d+)?|sqrt|[()+\-*/^]/g) || [];
  if (tokens.join('') !== compact || !tokens.length) return null;
  let i = 0;
  const peek = () => tokens[i];
  const eat = (tok) => {
    if (tokens[i] === tok) {
      i++;
      return true;
    }
    return false;
  };
  function parseExpr() {
    let v = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = tokens[i++];
      const rhs = parseTerm();
      v = op === '+' ? v + rhs : v - rhs;
    }
    return v;
  }
  function parseTerm() {
    let v = parseUnary();
    while (peek() === '*' || peek() === '/') {
      const op = tokens[i++];
      const rhs = parseUnary();
      v = op === '*' ? v * rhs : v / rhs;
    }
    return v;
  }
  function parseUnary() {
    if (eat('-')) return -parseUnary();
    if (eat('+')) return parseUnary();
    return parsePower();
  }
  function parsePower() {
    const base = parsePrimary();
    if (eat('^')) return base ** parseUnary();
    return base;
  }
  function parsePrimary() {
    if (eat('(')) {
      const v = parseExpr();
      if (!eat(')')) throw new Error('bad group');
      return v;
    }
    if (eat('sqrt')) return Math.sqrt(parsePrimary());
    const tok = tokens[i++];
    if (tok === undefined || !/^\d/.test(tok)) throw new Error('bad number');
    return Number(tok);
  }
  try {
    const value = parseExpr();
    if (i !== tokens.length) return null;
    if (!Number.isFinite(value) || Math.abs(value) > 1e15) return null;
    return value;
  } catch {
    return null;
  }
}

export function evalMath(text) {
  const raw = String(text ?? '').toLowerCase().replace(/[?=]/g, ' ');
  let expr = raw
    .replace(/\b(?:what is|what s|whats|what are|what does|calculate|compute|solve|how much is|how many is|tell me|equals?|equal to|is|the)\b/g, ' ')
    .replace(/\bsquare root of\b|\bsquare root\b/g, ' sqrt ')
    .replace(/\bto the power of\b|\bpower of\b|\braised to\b|\braised to the power of\b/g, ' ^ ')
    .replace(/\bplus\b|\badded to\b|\badd\b/g, ' + ')
    .replace(/\bminus\b|\bsubtract\b|\btake away\b/g, ' - ')
    .replace(/\btimes\b|\bmultiplied by\b|\bmultiply by\b|\bmultiplied\b|\bmultiply\b/g, ' * ')
    .replace(/\bdivided by\b|\bdivide by\b|\bdivide\b|\bover\b/g, ' / ')
    .replace(/\bx\b/g, ' * ')
    .replace(/\s+/g, '')
    .trim();
  if (!expr) return null;
  if (!/[0-9]/.test(expr)) return null;
  if (!/[+\-*/^]|sqrt/.test(expr)) return null;
  if (/[a-z]/.test(expr.replace(/sqrt/g, ''))) return null;
  // Keep unary minus, but a leading binary operator with no left side is not maths.
  if (/^[*/^]/.test(expr)) return null;
  const value = parseArithmetic(expr);
  if (value === null) return null;
  const rounded = Math.abs(value) < 1e-12 ? 0 : Math.round(value * 1e6) / 1e6;
  return `The answer is ${rounded}, sir.`;
}

// --- Online helpers -------------------------------------------------------

async function fetchJson(url, fetchFn, timeoutMs, headers = {}) {
  if (typeof fetchFn !== 'function') return null;
  try {
    const res = await fetchFn(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json, text/plain, */*', ...headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res || !res.ok) return null;
    const body = await res.text();
    if (!body) return null;
    try {
      return JSON.parse(body);
    } catch {
      return body;
    }
  } catch {
    return null;
  }
}

export async function askAI(prompt, { fetchFn = globalThis.fetch, timeoutMs = 12000 } = {}) {
  const q = `${prompt}\n\n${AI_STYLE}`;
  const url = `https://text.pollinations.ai/${encodeURIComponent(q)}`;
  const data = await fetchJson(url, fetchFn, timeoutMs, { Accept: 'text/plain' });
  if (!data || typeof data !== 'string') return null;
  const text = cleanSpoken(data);
  if (!text || text.length < 2) return null;
  if (/^(?:error|unauthorized|forbidden|not found|rate limit|too many requests|bad gateway|service unavailable)\b/i.test(text)) return null;
  if (/<html|<!doctype/i.test(text)) return null;
  return text;
}

export async function wikiLookup(topic, { fetchFn = globalThis.fetch, timeoutMs = 8000 } = {}) {
  const q = String(topic || '').trim();
  if (!q) return null;
  try {
    const search = await fetchJson(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&format=json&srlimit=1`,
      fetchFn,
      timeoutMs,
    );
    const title = search?.query?.search?.[0]?.title;
    if (!title) return null;
    const summary = await fetchJson(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`,
      fetchFn,
      timeoutMs,
    );
    if (!summary || summary.type === 'disambiguation' || !summary.extract) return null;
    return cleanSpoken(summary.extract);
  } catch {
    return null;
  }
}

export async function ddgAnswer(query, { fetchFn = globalThis.fetch, timeoutMs = 8000 } = {}) {
  const q = String(query || '').trim();
  if (!q) return null;
  try {
    const data = await fetchJson(
      `https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&skip_disambig=1`,
      fetchFn,
      timeoutMs,
    );
    if (!data || typeof data !== 'object') return null;
    const raw =
      data.Answer ||
      data.AbstractText ||
      data.Definition ||
      (Array.isArray(data.RelatedTopics) ? data.RelatedTopics.find((r) => r && r.Text)?.Text : '');
    return raw ? cleanSpoken(raw) : null;
  } catch {
    return null;
  }
}

export async function getWeather(
  { city = '', when = 'today', unit = 'c', rain = false } = {},
  { fetchFn = globalThis.fetch, timeoutMs = 9000 } = {},
) {
  const place = String(city || '')
    .replace(/[^A-Za-z0-9 .'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  const url = `https://wttr.in/${place ? encodeURIComponent(place) : ''}?format=j1`;
  if (typeof fetchFn !== 'function') return { ok: false, reason: 'offline' };
  let res;
  try {
    res = await fetchFn(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { ok: false, reason: 'offline' };
  }
  if (!res) return { ok: false, reason: 'offline' };
  if (res.status === 404) return { ok: false, reason: 'not-found' };
  if (!res.ok) return { ok: false, reason: 'offline' };
  let data;
  try {
    data = JSON.parse(await res.text());
  } catch {
    return { ok: false, reason: 'not-found' };
  }
  if (!data || typeof data !== 'object') return { ok: false, reason: 'offline' };
  const cur = data.current_condition?.[0];
  if (!cur || cur.temp_C === undefined) return { ok: false, reason: 'not-found' };

  const useF = String(unit || 'c').toLowerCase().startsWith('f');
  const deg = useF ? 'Fahrenheit' : 'Celsius';
  const temp = useF ? cur.temp_F : cur.temp_C;
  const feels = useF ? cur.FeelsLikeF : cur.FeelsLikeC;
  const desc = String(cur.weatherDesc?.[0]?.value || 'clear').trim().toLowerCase();
  const humidity = cur.humidity;
  const label = place ? titleCase(place) : '';
  const days = Array.isArray(data.weather) ? data.weather : [];
  const today = days[0];
  const tomorrow = days[1];
  const day = when === 'tomorrow' && tomorrow ? tomorrow : today;
  const min = useF ? day?.mintempF : day?.mintempC;
  const max = useF ? day?.maxtempF : day?.maxtempC;

  let text;
  if (when === 'tomorrow' && tomorrow) {
    const tdesc = String(
      tomorrow.hourly?.[4]?.weatherDesc?.[0]?.value || tomorrow.hourly?.[0]?.weatherDesc?.[0]?.value || '',
    )
      .trim()
      .toLowerCase();
    text = `${label ? `In ${label}, tomorrow` : 'Tomorrow'} it will be ${tdesc ? tdesc + ', ' : ''}between ${min} and ${max} degrees ${deg}, sir.`;
  } else {
    text = `${label ? `In ${label}, it` : 'It'} is ${temp} degrees ${deg} and ${desc} right now, sir. It feels like ${feels}, with ${humidity} percent humidity.`;
    if (min !== undefined && max !== undefined) text += ` Today's range is ${min} to ${max} degrees.`;
  }
  if (rain) {
    const chances = (day?.hourly || []).map((h) => Number(h.chanceofrain || 0)).filter((n) => !Number.isNaN(n));
    if (chances.length) text += ` Chance of rain is ${Math.max(...chances)} percent.`;
  }
  return { ok: true, text, city: label, temp, unit: useF ? 'f' : 'c', condition: desc };
}

// "who is Albert Einstein" -> "Albert Einstein"
export function extractTopic(text) {
  const t = stripLead(text).replace(/\?/g, '').trim();
  const patterns = [
    /^(?:who|what|where|when) (?:is|are|was|were) (?:the )?(?:a |an )?(.+)$/,
    /^tell me about (.+)$/,
    /^tell me (?:something|more) about (.+)$/,
    /^define (.+)$/,
    /^describe (.+)$/,
    /^explain (.+)$/,
    /^(?:what|who) (?:does|do|is) (.+) mean$/,
  ];
  for (const re of patterns) {
    const m = t.match(re);
    if (m && m[1] && m[1].split(' ').length <= 10) return m[1].trim();
  }
  return null;
}

export class Knowledge {
  constructor(config = {}, { fetchFn = globalThis.fetch, now = () => new Date(), random = Math.random, calendar = null } = {}) {
    this.config = config;
    this.brain = config.brain || {};
    this.fetchFn = fetchFn;
    this.now = now;
    this.random = random;
    this.calendar = calendar;
  }

  get enabled() {
    return this.brain.enabled !== false;
  }

  get timeoutMs() {
    return Number(this.brain.timeoutMs) || 9000;
  }

  async weather({ city = '', when = 'today', rain = false } = {}) {
    if (!this.enabled || this.brain.weather === false) return { ok: false, reason: 'disabled' };
    return getWeather(
      { city: city || this.brain.location || '', when, unit: this.brain.unit || 'c', rain },
      { fetchFn: this.fetchFn, timeoutMs: this.timeoutMs },
    );
  }

  // "Good morning" / "brief me": time, date and (when online) the weather.
  async briefing(text) {
    const t = stripLead(text);
    const m = t.match(
      /^(?:good (morning|afternoon|evening)|brief me|(?:daily |morning |evening )?briefing|morning report|daily report)(?: sir)?$/,
    );
    if (!m) return null;
    const now = this.now();
    const hour = now.getHours();
    const greeting = m[1]
      ? `good ${m[1]}`
      : hour < 12
        ? 'good morning'
        : hour < 17
          ? 'good afternoon'
          : 'good evening';
    const cap = greeting[0].toUpperCase() + greeting.slice(1);
    const h12 = hour % 12 || 12;
    const time = `${h12}:${String(now.getMinutes()).padStart(2, '0')} ${hour < 12 ? 'am' : 'pm'}`;
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const months = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December',
    ];
    const date = `${days[now.getDay()]} ${now.getDate()} ${months[now.getMonth()]} ${now.getFullYear()}`;
    let reply = `${cap}, sir. It is ${time} on ${date}.`;
    if (this.calendar) {
      const events = this.calendar.occurrencesOn(now);
      if (events.length) {
        reply += ` On your calendar today: ${joinAnd(events.map((e) => e.text))}.`;
      } else {
        reply += ' Your calendar is clear today.';
      }
    }
    const w = await this.weather({});
    if (w.ok) {
      const where = w.city ? `In ${w.city}, it` : 'It';
      const deg = w.unit === 'f' ? 'Fahrenheit' : 'Celsius';
      reply += ` ${where} is ${w.temp} degrees ${deg} and ${String(w.condition || 'clear').toLowerCase()}.`;
    }
    return reply;
  }

  // Answer a spoken question or statement. Never throws.
  async answer(text) {
    const raw = String(text ?? '').trim();
    if (!raw) return { ok: false, reason: 'not-found' };

    const briefing = await this.briefing(raw);
    if (briefing) return { ok: true, source: 'briefing', text: briefing };

    const chat = chatReply(raw, { now: this.now(), random: this.random });
    if (chat) return { ok: true, source: 'chat', text: chat };

    const math = evalMath(raw);
    if (math) return { ok: true, source: 'math', text: math };

    const conversion = convertUnits(raw);
    if (conversion) return { ok: true, source: 'convert', text: conversion };

    if (!this.enabled) return { ok: false, reason: 'disabled' };

    const lead = stripLead(raw);
    const topic = extractTopic(raw);
    // "Who is X" and "tell me about X" come from Wikipedia first: it is fast and exact.
    // Other questions go to the AI first, then Wikipedia and DuckDuckGo.
    const entityFirst = !!topic && /^(?:who (?:is|are|was|were)|tell me about|define|describe)\b/.test(lead);
    if (entityFirst) {
      const wiki = await wikiLookup(topic, { fetchFn: this.fetchFn, timeoutMs: this.timeoutMs });
      if (wiki) return { ok: true, source: 'wikipedia', text: withSir(wiki) };
    }

    if (this.brain.ai !== false) {
      const ai = await askAI(raw, { fetchFn: this.fetchFn, timeoutMs: Math.max(this.timeoutMs, 12000) });
      if (ai) return { ok: true, source: 'ai', text: ai };
    }

    if (topic && !entityFirst) {
      const wiki = await wikiLookup(topic, { fetchFn: this.fetchFn, timeoutMs: this.timeoutMs });
      if (wiki) return { ok: true, source: 'wikipedia', text: withSir(wiki) };
    }

    const ddg = await ddgAnswer(raw, { fetchFn: this.fetchFn, timeoutMs: this.timeoutMs });
    if (ddg) return { ok: true, source: 'duckduckgo', text: withSir(ddg) };

    if (!entityFirst) {
      const wiki = await wikiLookup(lead, { fetchFn: this.fetchFn, timeoutMs: this.timeoutMs });
      if (wiki) return { ok: true, source: 'wikipedia', text: withSir(wiki) };
    }

    return { ok: false, reason: 'not-found' };
  }
}

// Add ", sir" only when the answer does not speak to the user yet.
function withSir(text) {
  let s = String(text || '').trim();
  if (!s) return s;
  if (/\bsir\b/i.test(s)) return s;
  if (/[.!?]$/.test(s)) {
    s = s.replace(/[.!?]+$/, '');
  }
  return `${s}, sir.`;
}
