// Turn a spoken sentence into an action for the assistant.
import { normalize, similarity } from './fuzzy.js';
import { findApp } from './tv-apps.js';
import { detectMood } from './moods.js';
import { parseDatePhrase } from './calendar.js';

export const KEY_CODES = {
  HOME: 'KEYCODE_HOME',
  BACK: 'KEYCODE_BACK',
  UP: 'KEYCODE_DPAD_UP',
  DOWN: 'KEYCODE_DPAD_DOWN',
  LEFT: 'KEYCODE_DPAD_LEFT',
  RIGHT: 'KEYCODE_DPAD_RIGHT',
  SELECT: 'KEYCODE_DPAD_CENTER',
  VOLUME_UP: 'KEYCODE_VOLUME_UP',
  VOLUME_DOWN: 'KEYCODE_VOLUME_DOWN',
  MUTE: 'KEYCODE_MUTE',
  PLAY_PAUSE: 'KEYCODE_MEDIA_PLAY_PAUSE',
  NEXT: 'KEYCODE_MEDIA_NEXT',
  PREVIOUS: 'KEYCODE_MEDIA_PREVIOUS',
  POWER: 'KEYCODE_POWER',
  SLEEP: 'KEYCODE_SLEEP',
  WAKEUP: 'KEYCODE_WAKEUP',
};

function stripWake(text) {
  let out = text;
  for (let i = 0; i < 3; i++) {
    out = out
      .replace(/^(?:(?:hey|hi|ok|okay|yo) )?(?:jarvis|jervis|jarvas|jarvis ai)(?: |$)/, '')
      .replace(/ (?:jarvis|jervis|jarvas|sir|please|na|yaar)$/, '')
      .replace(/^(?:please|kindly|just|actually|can you|could you|would you|will you|i want you to) /, '')
      .replace(/^(?:and|so|then|ok|okay|um+|uh+|well|now) /, '')
      .trim();
    // Accent or mis-hearing: the first word sounds like "Jarvis" (for example "Javis").
    const space = out.indexOf(' ');
    const first = space === -1 ? out : out.slice(0, space);
    if (first.length >= 4 && similarity(first, 'jarvis') >= 0.72) {
      out = space === -1 ? '' : out.slice(space + 1);
    }
  }
  // Speech recognition sometimes drops the first letter(s) of "open".
  return out.replace(/^(?:hoping|hopping|hop in|hop into|hoping in|opening|open in) /, 'open ');
}

// Number words for step counts ("volume up by ten").
const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
};
const STEP_NUM =
  '(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty)';

function stepCount(token) {
  if (/^\d+$/.test(token)) return Number(token);
  return NUMBER_WORDS[token] || null;
}

// Reminders: "remind me in 20 minutes to call mom", "remind me at 6 pm to ...".
const DUR_NUM = `(?:\\d+|a|an|${Object.keys(NUMBER_WORDS).join('|')})`;
const DUR_UNIT = '(?:seconds?|secs?|minutes?|mins?|hours?|hrs?)';
const REMINDER_LEAD = '(?:remind me|set (?:a |the )?reminder|reminder)';
const MAX_REMINDER_MS = 24 * 60 * 60 * 1000;

function durationMs(numToken, unitToken) {
  const n = /^(?:a|an)$/.test(numToken) ? 1 : stepCount(numToken);
  if (!n || n <= 0) return null;
  const u = unitToken.replace(/s$/, '');
  const unitMs = /^sec/.test(u) ? 1000 : /^min/.test(u) ? 60000 : /^h/.test(u) ? 3600000 : 0;
  return unitMs ? n * unitMs : null;
}

function durationLabel(ms) {
  if (ms % 3600000 === 0) {
    const n = ms / 3600000;
    return `${n} ${n === 1 ? 'hour' : 'hours'}`;
  }
  if (ms % 60000 === 0) {
    const n = ms / 60000;
    return `${n} ${n === 1 ? 'minute' : 'minutes'}`;
  }
  const n = Math.round(ms / 1000);
  return `${n} ${n === 1 ? 'second' : 'seconds'}`;
}

function parseReminder(text, now) {
  const t = text.replace(/\bhalf an hour\b|\bhalf hour\b/g, '30 minutes');
  const dur = `(${DUR_NUM}) (${DUR_UNIT})`;
  // "remind me in 20 minutes to call mom" / "remind me in 20 minutes"
  let m = t.match(new RegExp(`^${REMINDER_LEAD} (?:in|after) ${dur}(?: (?:to )?(.+))?$`));
  if (m) {
    const ms = durationMs(m[1], m[2]);
    if (!ms || ms > MAX_REMINDER_MS) return null;
    const what = (m[3] || '').trim();
    return { type: 'reminder', ms, text: what || 'your reminder', label: `in ${durationLabel(ms)}` };
  }
  // "remind me to call mom in 20 minutes"
  m = t.match(new RegExp(`^${REMINDER_LEAD} (?:to )?(.+?) (?:in|after) ${dur}$`));
  if (m) {
    const ms = durationMs(m[2], m[3]);
    if (!ms || ms > MAX_REMINDER_MS) return null;
    const what = m[1].trim();
    return { type: 'reminder', ms, text: what || 'your reminder', label: `in ${durationLabel(ms)}` };
  }
  // "remind me at 6 pm to call mom" / "remind me at 6 30 pm to call mom"
  m = t.match(new RegExp(`^${REMINDER_LEAD} at (\\d{1,2})(?: (\\d{2}))? ?(am|pm)(?: (?:to )?(.+))?$`));
  if (m) {
    const hour12 = Number(m[1]);
    const minute = m[2] ? Number(m[2]) : 0;
    if (hour12 < 1 || hour12 > 12 || minute > 59) return null;
    const hour24 = (hour12 % 12) + (m[3] === 'pm' ? 12 : 0);
    const target = new Date(now.getTime());
    target.setHours(hour24, minute, 0, 0);
    if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1);
    const ms = target.getTime() - now.getTime();
    if (!ms || ms > MAX_REMINDER_MS) return null;
    const what = (m[4] || '').trim();
    const label = `at ${hour12}${minute ? ':' + String(minute).padStart(2, '0') : ''} ${m[3]}`;
    return { type: 'reminder', ms, text: what || 'your reminder', label };
  }
  return null;
}

function cleanAppQuery(input) {
  let s = normalize(input);
  for (let i = 0; i < 2; i++) {
    s = s
      .replace(/\b(?:please|for me)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/ on (?:the )?(?:tv|television)$/, '')
      .replace(/ (?:app|application)$/, '')
      .replace(/^(?:the|my) /, '')
      .trim();
  }
  return s;
}

// Phrases like "something good" are not a real search. Map them to a useful query.
const VAGUE_QUERIES = [
  [/^(?:something|anything|whatever)(?: (?:good|nice|great|fun|decent))?$|^something to watch$|^trending$|^videos?$/, 'trending videos'],
  [/^(?:something|anything) funny$|^make me laugh$|^something to laugh at$/, 'funny videos compilation'],
  [/^(?:something|anything) (?:interesting|awesome|amazing|exciting)$/, 'cool videos'],
  [/^(?:something|anything) random$|^random$/, 'random videos'],
  [/^(?:something|anything) (?:relaxing|calm|chill|peaceful)$|^relax(?:ing)? music$/, 'relaxing music'],
  [/^(?:something|anything) (?:scary|spooky)$/, 'scary stories'],
  [/^something new$/, 'new videos'],
  [/^(?:some )?music$|^something to listen to$|^songs$/, 'music'],
];

// Feeling words that are not music moods still open a useful YouTube search.
const MOOD_QUERIES = {
  bored: 'funny videos compilation',
  lonely: 'feel good videos',
};

function mapSearchQuery(input) {
  const q = normalize(input)
    .replace(/^(?:the|a|an|some) /, '')
    .replace(/ (?:please|for me)$/, '')
    .replace(/^something to (?:watch|see|play|listen to)$/, 'something')
    .replace(/\s+/g, ' ')
    .trim();
  if (!q) return '';
  for (const [re, mapped] of VAGUE_QUERIES) {
    if (re.test(q)) return mapped;
  }
  return q;
}

function cleanSearchQuery(input) {
  return normalize(input)
    .replace(/\b(?:please|for me)\b/g, ' ')
    .replace(/\b(?:on|in) (?:the )?(?:youtube|yt)$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const YT = '(?:youtube|you tube|yt)';

// --- Help ---------------------------------------------------------------

const HELP_CORE =
  '(?:help(?: me)?(?: out)?|halp|show (?:me )?(?:the )?(?:help|commands)|(?:list|give me|tell me) (?:the |your |all )?commands|commands|what (?:can|should) i (?:say|do)|what can you do|what are (?:the|your) commands|how (?:do|can) i (?:use|talk to) (?:you|this|jarvis)|how does (?:this|it) work|what do you do|what can i ask(?: you)?)';
const HELP_RE = new RegExp(
  `^(?:(?:can|could|would|will) you (?:please )?)?${HELP_CORE}(?: (?:please|sir|jarvis|for me|now))*$`,
);

// "help" is a short word, so speech recognition often writes it as "kelp",
// "yelp", "hell" or "helped". Accept small mis-hearings of that word.
export function isHelpRequest(text) {
  const t = text.trim();
  if (!t) return false;
  if (HELP_RE.test(t)) return true;
  let stem = t;
  for (let i = 0; i < 2; i++) {
    stem = stem.replace(/ (?:me|please|sir|jarvis)$/, '').trim();
  }
  if (!stem.includes(' ') && similarity(stem, 'help') >= 0.75) return true;
  return false;
}

// --- YouTube sections -----------------------------------------------------

const SECTION_ALIASES = [
  ['shorts', 'shorts?|short videos?|short clips?|short clips'],
  ['music', 'music|youtube music|songs'],
  ['subscriptions', 'subscriptions?|my subscriptions|subscribed channels'],
  ['trending', 'trending(?: videos)?|explore|trends'],
  ['library', 'library|my library'],
  ['saved', 'saved videos?|saved|watch later|playlists?'],
  ['liked', 'liked videos?|liked'],
  ['history', 'history|watch history'],
  ['gaming', 'gaming'],
];

const SECTION_RES = SECTION_ALIASES.map(([key, alts]) => [key, new RegExp(`^(?:${alts})$`)]);

function matchSection(text) {
  const cleaned = text.trim();
  for (const [key, re] of SECTION_RES) {
    if (re.test(cleaned)) return key;
  }
  return null;
}

// --- Weather --------------------------------------------------------------

const WEATHER_STOP = new Set(['today', 'tomorrow', 'now', 'tonight', 'outside', 'like', 'please', 'right']);

function extractWeatherCity(t) {
  let m = t.match(/^how (?:hot|cold|warm) is it(?: today| now| outside)? in ([a-z][a-z .'-]+)$/);
  if (m) return m[1].trim();
  m = t.match(
    /\b(?:weather|temperature|forecast|raining|rain)\b(?:\s+(?:like|today|tomorrow|now|tonight))*\s+(?:in|at|for)\s+([a-z][a-z .'-]*?)(?:\s+(?:today|tomorrow|now|tonight|right now|this week))?$/,
  );
  if (m) {
    const city = m[1].trim();
    if (city && !WEATHER_STOP.has(city)) return city;
  }
  m = t.match(
    /^(?:what s |what is |how s |how is |tell me )?(?:the )?weather\s+(?:in\s+|for\s+|at\s+)?([a-z][a-z .'-]+?)(?:\s+(?:today|tomorrow|now|tonight))?$/,
  );
  if (m) {
    const city = m[1].trim();
    if (city && !WEATHER_STOP.has(city)) return city;
  }
  m = t.match(/^(?:temperature|forecast)\s+(?:in\s+|for\s+|at\s+)([a-z][a-z .'-]+)$/);
  if (m) return m[1].trim();
  return null;
}

function isWeatherQuestion(text) {
  if (/^(?:open|launch|start|run|close|quit|exit|play|turn on|turn off|switch off|shut)\b/.test(text)) return false;
  if (/\b(?:weather|temperature|forecast)\b/.test(text)) return true;
  if (/\b(?:rain(?:ing)?|umbrella)\b/.test(text) && /\b(?:is it|will it|going to|gonna|do i need|today|tomorrow|now|outside)\b/.test(text)) {
    return true;
  }
  if (/^how (?:hot|cold|warm) is it\b/.test(text)) return true;
  return false;
}

// --- Mood prompts ---------------------------------------------------------

function isMoodPrompt(t) {
  if (
    /^(?:play|put on|listen to) (?:some |a little |a bit of )?(?:music|songs?|something(?: (?:cool|nice|good|great|chill|fun|interesting))?)$/.test(t)
  ) {
    return true;
  }
  if (
    /^(?:i (?:want|wanna|would like|d like|feel like) (?:to )?(?:hear|listen(?:ing)? to|play(?:ing)?|watch(?:ing)?) (?:some |a little |a bit of )?(?:music|songs?)|i (?:want|wanna|need) (?:some )?music)$/.test(
      t,
    )
  ) {
    return true;
  }
  return /^(?:some music|music|something to listen to)$/.test(t);
}

function matchMoodRequest(text) {
  const m = text.match(
    /^(?:play|put on|listen to|hear|i (?:want|wanna|would like|d like|feel like) (?:to )?(?:hear|listen to|play)) (?:some |a little |a bit of )?(.+)$/,
  );
  if (!m) return null;
  const raw = cleanSearchQuery(m[1]);
  if (!raw) return null;
  return detectMood(raw);
}

// --- Questions and chat ---------------------------------------------------

const CHAT_START =
  /^(?:hi|hello|hey|hiya|yo|good (?:morning|afternoon|evening|night)|brief me|(?:daily |morning |evening )?briefing|morning report|daily report|thanks|thank you|thank u|thank you jarvis|thanks jarvis|sorry|my bad|excuse me|how are you|how are you doing|how s it going|how are things|how do you feel|what s up|whats up|what are you doing|what are you up to|what r u doing|who are you|what are you|what s your name|whats your name|tell me about yourself|introduce yourself|who made you|who created you|who built you|who designed you|how old are you|where are you|where do you live|can you hear me|are you there|are you here|are you around|are you awake|are you online|are you with me|are you back|are you still here|are you still there|are you still awake|you here|you there|still here|still there|are you listening|do you sleep|are you real|are you human|are you a robot|are you happy|are you okay|are you ok|are you fine|are you good|do you love me|do you like me|who do you work for|who is your boss|i love you|you are great|you are the best|good job|well done|nice work|perfect|awesome|i m back|i am back|i m here|i am here|i m tired|i am tired|i m sleepy|i am sleepy|i m happy|i am happy|i m excited|i am excited|i m sad|i am sad|i m upset|i am upset|i m angry|i am angry|tell me a joke|make me laugh|say something funny|tell me a fact|fun fact|tell me something interesting|what is your favou?rite colou?r|sing a song|can you sing|can you speak|do you speak|speak|what is the meaning of life|what time is it|what s the time|tell me the time|what s the date|what is the date|what is today s date|what s today s date|what date is it|what day is it|what s the day today|what should i watch|what can i watch|any suggestions|any ideas|i m bored|i am bored)\b/;

const QUESTION_START =
  /^(?:what|what s|whats|how|how s|hows|who|who s|whos|where|wheres|when|why|which|whose|is|are|am|can|could|do|does|did|will|would|should|tell me|explain|define|describe|calculate|compute|convert|give me|teach me|help me understand|speak)\b/;

function looksLikeQuestion(text) {
  return CHAT_START.test(text) || QUESTION_START.test(text);
}

// --- Reminder list/cancel --------------------------------------------------

function parseReminderAdmin(text) {
  if (
    /^(?:(?:what are|what s|whats|show|list|read|tell me|check) (?:me )?(?:my |the )?reminders?|(?:my|do i have any) reminders?|what reminders do i have|any reminders?)$/.test(
      text,
    )
  ) {
    return { type: 'reminders_list' };
  }
  if (
    /^(?:cancel|clear|delete|remove|forget) (?:all |every )?(?:of )?(?:my |the )?reminders$/.test(text) ||
    /^(?:cancel|clear|delete|remove|forget) all (?:of )?(?:my |the )?reminder$/.test(text)
  ) {
    return { type: 'reminders_clear' };
  }
  if (/^(?:cancel|clear|delete|remove|forget) (?:the |my )?reminder$/.test(text)) {
    return { type: 'reminders_cancel', query: '' };
  }
  let match = text.match(
    /^(?:cancel|clear|delete|remove|forget) (?:the |my )?reminder (?:about|for|to|of|that says|saying) (.+)$/,
  );
  if (!match) match = text.match(/^(?:cancel|clear|delete|remove|forget) (?:the |my )?reminder (.+)$/);
  if (match) {
    const query = match[1].trim();
    if (query) return { type: 'reminders_cancel', query };
  }
  return null;
}

// --- Calendar --------------------------------------------------------------

const CAL_WEEK =
  /^(?:(?:what s|what is|whats) coming up(?: this week)?|anything coming up(?: this week)?|(?:what s|what is|whats) (?:on|happening) (?:my |the )?calendar this week|what do i have (?:coming up )?this week|what s happening this week|what s on this week|any events this week|anything this week|what s my week(?: look like)?)$/;

const CAL_LIST =
  /^(?:(?:what s|what is|whats) (?:on|in) my (?:calendar|schedule|agenda)|show (?:me )?my (?:calendar|events|schedule)|my (?:calendar|events|schedule)|list my (?:events|calendar|schedule)|what events do i have|what are my events|what do i have (?:coming up|planned|on my calendar)|(?:what s|what is|whats) my (?:calendar|schedule|agenda)|(?:what s|what is|whats) on (?:the )?calendar)$/;

const CAL_ADD_PATTERNS = [
  /^(?:add|put|schedule|save|note)(?: that)?(?: an?)?(?: (?:event|entry|note))? (.+?) (?:on|for) (.+)$/,
  /^(?:remember|note)(?: that)? (.+?) (?:is|are|s) on (.+)$/,
  /^(?:i|we) have (.+?) on (.+)$/,
  /^(.+?) (?:is|are|s) on (.+)$/,
];

function parseCalendarAdd(text, now) {
  for (const re of CAL_ADD_PATTERNS) {
    const m = text.match(re);
    if (!m) continue;
    const date = parseDatePhrase(m[2], now);
    if (!date) continue;
    const eventText = m[1]
      .replace(/^(?:the|a|an)\s+/, '')
      .replace(/\s+(?:sir|please|na)$/, '')
      .trim();
    if (!eventText) continue;
    const yearly = /\b(?:every year|yearly|each year|birthday|anniversary)\b/.test(text);
    return { type: 'calendar_add', text: eventText, month: date.month, day: date.day, year: date.year || null, yearly };
  }
  return null;
}

function matchCalendarDay(text, now) {
  const patterns = [
    /^(?:what s|what is|whats) (?:happening |going on )?(?:(?:on|for) )?(.+)$/,
    /^(?:what do i have|do i have anything|do i have any events|anything|any plans|any events|is there anything|tell me what s)(?: on| for)? (.+)$/,
    /^(?:what s|what is|whats) my (?:schedule|agenda|plan)(?: on| for)? (.+)$/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (!m) continue;
    const date = parseDatePhrase(m[1], now);
    if (date) return { type: 'calendar_day', ...date };
  }
  return null;
}

// --- NetMirror and TV screen -----------------------------------------------

const NM = '(?:netmirror|net mirror|netmiror|net mira|let me runner|let me run er|letmirror)';
const OTT_PLAT =
  '(netflix|net flix|prime video|primevideo|amazon prime(?: video)?|prime|disney plus hotstar|disney hotstar|hotstar|jio ?hotstar|jiohotstar)';

function ottPlatformKey(name) {
  if (/netflix|net flix/.test(name)) return 'netflix';
  if (/prime/.test(name)) return 'prime';
  if (/hotstar/.test(name)) return 'hotstar';
  return null;
}

function matchNetMirror(text) {
  let m = text.match(new RegExp(`^(?:open|launch|start|go to|take me to|show(?: me)?) (?:the )?${NM}(?: app)?$`));
  if (m) return { type: 'netmirror_open' };
  m = text.match(
    new RegExp(`^(?:open|launch|start) (?:the )?${NM}(?: app)?(?: and| then)? (?:search|find|look up)(?: for)? (.+)$`),
  );
  if (m) return { type: 'netmirror_search', query: cleanSearchQuery(m[1]) };
  m = text.match(
    new RegExp(`^(?:open|launch|start) (?:the )?${NM}(?: app)?(?: and| then)? (?:play|watch) (.+)$`),
  );
  if (m) return { type: 'netmirror_play', query: cleanSearchQuery(m[1]) };
  m = text.match(new RegExp(`^(?:search|find|look up) (?:for )?(.+?) (?:in|on) (?:the )?${NM}$`));
  if (m) return { type: 'netmirror_search', query: cleanSearchQuery(m[1]) };
  m = text.match(new RegExp(`^(?:search|find|look up) (?:on )?${NM} (?:for )?(.+)$`));
  if (m) return { type: 'netmirror_search', query: cleanSearchQuery(m[1]) };
  m = text.match(new RegExp(`^${NM} (?:search|find)(?: for)? (.+)$`));
  if (m) return { type: 'netmirror_search', query: cleanSearchQuery(m[1]) };
  m = text.match(new RegExp(`^(?:play|watch) (.+?) (?:on|in) (?:the )?${NM}$`));
  if (m) return { type: 'netmirror_play', query: cleanSearchQuery(m[1]) };
  m = text.match(
    new RegExp(`^(?:search|find|look up) (?:for )?(.+?) (?:on|in) (?:the )?${OTT_PLAT}(?: (?:app|tv))?$`),
  );
  if (m) {
    const platform = ottPlatformKey(m[2]);
    if (platform) return { type: 'netmirror_search', query: cleanSearchQuery(m[1]), platform };
  }
  m = text.match(new RegExp(`^(?:play|watch) (.+?) (?:on|in) (?:the )?${OTT_PLAT}(?: (?:app|tv))?$`));
  if (m) {
    const platform = ottPlatformKey(m[2]);
    if (platform) return { type: 'netmirror_play', query: cleanSearchQuery(m[1]), platform };
  }
  return null;
}

const SUGGEST_MOVIES =
  /^(?:(?:can|could|would|will) you )?(?:suggest|recommend|give me|show me|find me|pick)(?: me| us)?(?: some| a few| few| any)? (?:good |nice |great |new )?(?:movies?|films?|movie suggestions?|something to watch)(?: to watch| for tonight| for me)?$|^what (?:movies?|films?) (?:should|can|do) i watch$|^movie suggestions?$/;

const READ_SCREEN_RE =
  /^(?:(?:what s|what is|whats) (?:on|showing on) (?:the )?(?:tv |television )?screen|(?:read|show|tell) me (?:the )?(?:tv |television )?screen|read (?:the )?(?:tv |television )?screen|check (?:the )?(?:tv |television )?screen)$/;

export function parseCommand(rawText, { findAppFn = findApp, pending = null, now = new Date() } = {}) {
  const original = String(rawText ?? '');
  const normalized = normalize(original);
  // Speech recognition often writes "TV" as "t v".
  const text = stripWake(normalized)
    .replace(/\bt v\b/g, 'tv')
    // Common accent and mis-hearing spellings.
    .replace(/\b(?:utube|youtub|your tube|you tub)\b/g, 'youtube')
    .replace(/\bwhether\b/g, 'weather')
    .replace(/\bwolume\b/g, 'volume')
    .replace(/^pray /, 'play ');
  if (!text) {
    // Just the wake word ("Jarvis", or a small mis-hearing like "Javis") means "are you there?".
    const bare = normalized.replace(/^(?:hey|hi|ok|okay|yo) /, '');
    if (
      /^(?:jarvis|jervis|jarvas|jarvis ai)$/.test(bare) ||
      (bare.split(' ').length <= 2 && bare.length >= 4 && similarity(bare, 'jarvis') >= 0.72)
    ) {
      return { type: 'presence' };
    }
    return { type: 'empty' };
  }

  // The assistant asked about a past event: "Shall I strike it out?"
  if (pending && typeof pending === 'object' && pending.type === 'strike') {
    const yes =
      /^(?:(?:yes|yeah|yep|yup|ya|sure|ok|okay|haan|do it)(?: (?:yes|yeah|yep|sure|ok|okay|please|do it|strike it out|strike it|remove it|delete it))*)$/;
    const no =
      /^(?:no|nope|nah|no thanks|don t|do not|keep it|leave it|keep|not now)(?: (?:thanks|please|sir|keep it))?$/;
    if (yes.test(text)) return { type: 'strike_yes', kind: pending.kind, id: pending.id };
    if (no.test(text)) return { type: 'strike_no', kind: pending.kind, id: pending.id };
    if (/^(?:cancel|stop|never ?mind|nothing|forget it)$/.test(text)) return { type: 'cancel' };
    // Any other sentence cancels the question and runs as a normal command.
  }

  // The assistant asked a follow-up question (for example "What mood, sir?").
  if (pending === 'mood') {
    if (/^(?:cancel|stop|never ?mind|nothing|forget it|no|no thanks|okay stop)$/.test(text)) return { type: 'cancel' };
    if (isMoodPrompt(text)) return { type: 'mood_prompt' };
    return { type: 'mood_answer', text };
  }

  // Cancel
  if (/^(?:cancel|stop|never ?mind|nothing|forget it|no thanks|no|stop listening|stop now|that s enough|that s all|that s it|done|finished|we re done|i m done|i am done)$/.test(text)) {
    return { type: 'cancel' };
  }

  // Help
  if (isHelpRequest(text)) {
    return { type: 'help' };
  }

  // Reminders: "remind me in 20 minutes to call mom", "remind me at 6 pm to ..."
  const reminder = parseReminder(text, now);
  if (reminder) return reminder;

  // Reminder list and cancel: "what are my reminders", "cancel all reminders"
  const reminderAdmin = parseReminderAdmin(text);
  if (reminderAdmin) return reminderAdmin;

  // Calendar: queries first, then adding events.
  if (CAL_LIST.test(text)) return { type: 'calendar_list' };
  if (CAL_WEEK.test(text)) return { type: 'calendar_week' };
  const calendarDay = matchCalendarDay(text, now);
  if (calendarDay) return calendarDay;
  const calendarAdd = parseCalendarAdd(text, now);
  if (calendarAdd) return calendarAdd;

  // Remember a name: "remember my name is Rithish", "call me Rithish"
  let rememberName = text.match(/^(?:remember|note)(?: that)? (?:my name is|i am called|i m called|call me) (.+)$/);
  if (!rememberName) rememberName = text.match(/^(?:call me|my name is) (.+)$/);
  if (rememberName) {
    const name = rememberName[1]
      .replace(/^(?:actually|please) /, '')
      .replace(/ (?:sir|please|na)$/, '')
      .trim();
    if (name) return { type: 'remember_name', name };
  }

  // Forget notes: "forget my name", "forget everything", "forget that I like tea"
  const forgetMatch = text.match(/^(?:forget|delete|remove) (?:that )?(.+)$/);
  if (forgetMatch) {
    const what = forgetMatch[1].trim();
    if (/^(?:everything|all|it all|all of that|all that)$/.test(what)) return { type: 'forget', what: 'all' };
    if (/^(?:my name|your name|name)$/.test(what)) return { type: 'forget', what: 'name' };
    return { type: 'forget', what };
  }

  // Remember a fact: "remember that I like tea", "remember my wifi password is blue123"
  const rememberFact = text.match(/^(?:remember|note)(?: that)? (.+)$/);
  if (rememberFact) {
    const fact = rememberFact[1].trim();
    if (fact) return { type: 'remember_fact', text: fact };
  }

  // "Control my TV" = connect / verify the TV link
  if (/^(?:(?:control|connect(?: to)?|take control of|link to|pair with|talk to|set up) (?:my |the )?(?:tcl )?(?:tv|television|google tv|android tv)|(?:tv|television) (?:connect|ready|control))$/.test(text)) {
    return { type: 'connect' };
  }

  // Power
  if (/^(?:(?:turn|switch|power) off (?:the |my )?(?:tv|television)|(?:tv|television) off|shut ?down (?:the |my )?(?:tv|television)|power off)$/.test(text)) {
    return { type: 'power_off' };
  }
  if (/^(?:(?:turn|switch|power) on (?:the |my )?(?:tv|television)|wake (?:up )?(?:the |my )?tv|(?:tv|television) on|power on)$/.test(text)) {
    return { type: 'power_on' };
  }

  // Volume
  if (/^(?:volume up|increase (?:the )?volume|turn (?:it|the volume) up|louder|make it louder|sound up)$/.test(text)) {
    return { type: 'key', key: 'VOLUME_UP' };
  }
  if (/^(?:volume down|decrease (?:the )?volume|lower (?:the )?volume|turn (?:it|the volume) down|quieter|make it quieter|sound down)$/.test(text)) {
    return { type: 'key', key: 'VOLUME_DOWN' };
  }

  // Volume by a number of steps: "increase volume by 10", "turn it down by five".
  const upSteps = new RegExp(
    `^(?:(?:turn|put) (?:the )?(?:volume|it|sound) up|(?:increase|raise|boost) (?:the )?(?:volume|sound)|(?:make it|make the (?:tv|volume|sound)) louder|(?:volume|sound) up) (?:by )?${STEP_NUM}(?: (?:points?|steps?|notches?|levels?))?$`,
  );
  let match = text.match(upSteps);
  if (match) {
    const times = stepCount(match[1]);
    if (times && times > 0) return { type: 'key', key: 'VOLUME_UP', times: Math.min(30, times) };
  }
  const downSteps = new RegExp(
    `^(?:(?:turn|put) (?:the )?(?:volume|it|sound) down|(?:decrease|lower|reduce|drop) (?:the )?(?:volume|sound)|(?:make it|make the (?:tv|volume|sound)) (?:quieter|softer)|(?:volume|sound) down) (?:by )?${STEP_NUM}(?: (?:points?|steps?|notches?|levels?))?$`,
  );
  match = text.match(downSteps);
  if (match) {
    const times = stepCount(match[1]);
    if (times && times > 0) return { type: 'key', key: 'VOLUME_DOWN', times: Math.min(30, times) };
  }

  if (/^(?:mute|moot|unmute|mute (?:the )?(?:tv|sound|volume))$/.test(text)) {
    return { type: 'key', key: 'MUTE' };
  }

  // Playback controls
  if (/^(?:pause|paws|pose|resume|play pause|pause (?:it|the video|the show|the movie|music)|resume playback|play)$/.test(text)) {
    return { type: 'key', key: 'PLAY_PAUSE' };
  }
  if (/^(?:next(?: track| song| video| channel)?|skip(?: this| it| track| song| video)?)$/.test(text)) {
    return { type: 'key', key: 'NEXT' };
  }
  if (/^(?:previous(?: track| song)?|last (?:track| song)|go back a (?:track|song))$/.test(text)) {
    return { type: 'key', key: 'PREVIOUS' };
  }

  // Remote navigation
  if (/^(?:(?:go )?home(?: screen)?|go to (?:the )?home(?: screen)?|main (?:screen|menu))$/.test(text)) {
    return { type: 'key', key: 'HOME' };
  }
  if (/^(?:(?:go )?back|back (?:one|out))$/.test(text)) {
    return { type: 'key', key: 'BACK' };
  }
  if (/^(?:(?:go )?up|dpad up)$/.test(text)) return { type: 'key', key: 'UP' };
  if (/^(?:(?:go )?down|dpad down)$/.test(text)) return { type: 'key', key: 'DOWN' };
  if (/^(?:(?:go )?left|dpad left)$/.test(text)) return { type: 'key', key: 'LEFT' };
  if (/^(?:(?:go )?right|dpad right)$/.test(text)) return { type: 'key', key: 'RIGHT' };
  if (/^(?:select|ok|enter|click|press ok|confirm|choose)$/.test(text)) {
    return { type: 'key', key: 'SELECT' };
  }

  // TV screen: "read the TV screen", "click Search"
  if (READ_SCREEN_RE.test(text)) return { type: 'read_screen' };
  let screenTap = text.match(/^(?:click|tap) (.+)$/);
  if (!screenTap) screenTap = text.match(/^press (.+) on (?:the )?(?:tv|television|screen)(?: screen)?$/);
  if (screenTap) {
    const query = screenTap[1]
      .replace(/^(?:the |on )/, '')
      .replace(/ (?:button|option|tab)$/, '')
      .trim();
    if (query) return { type: 'screen_tap', query };
  }

  // Close an app on the TV: "close YouTube", "exit YouTube", "turn off Netflix"
  match = text.match(/^(?:close|clothes|quit|exit|kill|force stop|stop|shut down|shut|turn off|switch off) (.+)$/);
  if (match) {
    const query = cleanAppQuery(match[1]);
    if (query) return { type: 'close_app', query };
  }

  // Weather
  if (isWeatherQuestion(text)) {
    return {
      type: 'weather',
      city: extractWeatherCity(text),
      when: /\btomorrow\b/.test(text) ? 'tomorrow' : 'today',
      rain: /\b(?:rain(?:ing)?|umbrella)\b/.test(text),
    };
  }

  // "Drop my needle" / "play my music" -> the favourite song at once.
  if (
    /^(?:drop (?:the |my )?needles?|play my (?:music|songs?|playlist|favou?rite (?:song|music|tune)|theme song)|play the music i love)$/.test(
      text,
    )
  ) {
    return { type: 'my_music' };
  }

  // "Play music", "play something cool" -> ask which mood
  if (isMoodPrompt(text)) {
    return { type: 'mood_prompt' };
  }

  // "Suggest some movies" opens NetMirror.
  if (SUGGEST_MOVIES.test(text)) return { type: 'movie_suggest' };

  // NetMirror: search or play a movie by name.
  const netmirror = matchNetMirror(text);
  if (netmirror) return netmirror;

  // "Open YouTube and go to Shorts" / "go to Shorts" / "open YouTube Music"
  match = text.match(new RegExp(`^(?:open|launch|start|play) (?:the )?${YT}(?: (?:app|tv))?(?: and| then|,)? (.+)$`));
  if (match) {
    let rest = match[1]
      .replace(/^(?:going to|go to|open|show(?: me)?|take me to|navigate to|switch to|play|watch|to)\s+/, '')
      .replace(/^(?:the )?(?:youtube|you tube|yt)\s+/, '')
      .replace(/\s+(?:section|tab|page|feed|on youtube|in youtube|on the youtube app)$/, '')
      .trim();
    const section = matchSection(rest);
    if (section) return { type: 'youtube_section', section };
  }

  match = text.match(
    /^(?:going to|go to|open|show(?: me)?|switch to|take me to|navigate to|watch|play|browse) (?:the )?(?:(?:youtube|you tube|yt) )?(.+)$/,
  );
  if (match) {
    const rest = match[1]
      .replace(/\s+(?:section|tab|page|feed|on youtube|in youtube|on the youtube app|on youtube app)$/, '')
      .trim();
    const section = matchSection(rest);
    if (section) return { type: 'youtube_section', section };
  }
  match = text.match(new RegExp(`^${YT} (.+)$`));
  if (match) {
    const section = matchSection(match[1]);
    if (section) return { type: 'youtube_section', section };
  }

  // "Play rock", "put on some jazz", "I want to hear rock music"
  let mood = matchMoodRequest(text);
  if (mood) return { type: 'mood_play', mood };

  // "Open YouTube and search for funny cats" / "Open YouTube and play lofi music"
  match = text.match(
    new RegExp(
      `^(?:open|launch|start|go to|play) (?:the )?${YT}(?: app| tv)?(?: and| then)? (search(?: for)?|play|find|look up|watch|show me) (.+)$`,
    ),
  );
  if (match) {
    const query = mapSearchQuery(match[2]);
    if (query) {
      const verb = match[1];
      const isSearch = /^(?:search|find|look up)/.test(verb);
      return { type: isSearch ? 'youtube_search' : 'youtube_play', query };
    }
  }

  // "Play on YouTube lofi music" / "YouTube play lofi music" play the first match.
  match =
    text.match(new RegExp(`^(?:play|watch|listen to) (?:on )?${YT} (?:for )?(.+)$`)) ||
    text.match(new RegExp(`^${YT} (?:play|watch)(?: for)? (.+)$`));
  if (match) {
    const query = mapSearchQuery(match[1]);
    if (query) return { type: 'youtube_play', query };
  }

  // "Search YouTube for lofi music", "YouTube search lofi music",
  // "search for lofi music on YouTube", "find lofi music on YouTube"
  match =
    text.match(new RegExp(`^(?:search|look up|find) (?:on )?${YT} (?:for )?(.+)$`)) ||
    text.match(new RegExp(`^${YT} (?:search|find)(?: for)? (.+)$`)) ||
    text.match(new RegExp(`^(?:search|look up|find) (?:for )?(.+?) (?:on|in) (?:the )?${YT}$`)) ||
    text.match(/^(?:search|find) (?:for )?(.+)$/);
  if (match) {
    const query = mapSearchQuery(match[1]);
    if (query) return { type: 'youtube_search', query };
  }

  // "Play funny cat videos on YouTube", "watch mr bean on youtube"
  match = text.match(new RegExp(`^(?:play|watch|put on|show(?: me)?|stream) (.+?) (?:on|in|from) (?:the )?${YT}$`));
  if (match) {
    const query = mapSearchQuery(match[1]);
    if (query) return { type: 'youtube_play', query };
  }

  // Mood: "I'm feeling happy", "I feel bored", "feeling sad"
  match = text.match(
    /^(?:i (?:m|am|feel)(?: feeling)?|feeling) (?:feeling )?(happy|sad|tired|bored|romantic|stressed|sleepy|energetic|excited|lonely|angry|chill)$/,
  );
  if (match) {
    const feelingMood = detectMood(match[1]);
    if (feelingMood) return { type: 'mood_play', mood: feelingMood };
    if (MOOD_QUERIES[match[1]]) return { type: 'youtube_play', query: MOOD_QUERIES[match[1]] };
  }

  // Open an app: "open YouTube", "launch Sonos", "switch to Netflix"
  match = text.match(/^(?:open|launch|start|run|switch to|bring up) (.+)$/);
  if (match) {
    const query = cleanAppQuery(match[1]);
    if (query) return { type: 'open_app', query };
  }

  // "play <app>" is an app launch only when the name matches a known app.
  match = text.match(/^play (.+)$/);
  if (match) {
    const query = cleanAppQuery(match[1]);
    if (query && findAppFn(query)) return { type: 'open_app', query };
  }

  // Natural requests: "play funny cat videos", "put on Netflix", "I want to
  // watch something funny", "show me lofi music", "listen to jazz".
  // A known app name opens the app; anything else is a YouTube search.
  match = text.match(
    /^(?:i (?:want|wanna|would like|d like|feel like|m feeling like) (?:to )?(?:watch(?:ing)?|see(?:ing)?|play(?:ing)?|listen(?:ing)? to|hear(?:ing)?)|let s (?:watch|play|listen to)|show me|watch|put on|play|listen to) (.+)$/,
  );
  if (match) {
    const raw = cleanSearchQuery(match[1]);
    if (raw) {
      const mapped = mapSearchQuery(raw);
      const app = findAppFn(raw);
      if (app && app.score >= 0.8 && mapped === raw && raw.split(' ').length <= 6) {
        return { type: 'open_app', query: cleanAppQuery(raw) };
      }
      if (mapped) return { type: 'youtube_play', query: mapped };
    }
  }

  // No verb: if the whole sentence is very close to an app name, open it.
  // This covers speech recognition that drops "open" ("when you tube").
  // A high score and a short sentence keep random phrases from opening apps.
  const bare = findAppFn(text);
  if (bare && bare.score >= 0.8 && text.split(' ').length <= 6) {
    return { type: 'open_app', query: text };
  }

  // Questions, chat, and general knowledge requests.
  if (looksLikeQuestion(text) || /^\d+(?:\.\d+)? [a-z]+ (?:to|into|in|as) [a-z]+$/.test(text)) {
    return { type: 'question', text };
  }

  return { type: 'unknown', raw: original };
}

export { detectMood };
