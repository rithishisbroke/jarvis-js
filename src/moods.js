// Moods for music requests. Each mood has a few well-known songs to pick from.
// The song title and artist become a YouTube search, so the first result is
// usually the official song.
import { normalize } from './fuzzy.js';

export const MOODS = {
  rock: {
    label: 'rock',
    songs: [
      { title: 'Believer', artist: 'Imagine Dragons' },
      { title: 'Thunder', artist: 'Imagine Dragons' },
      { title: 'Natural', artist: 'Imagine Dragons' },
      { title: 'Thunderstruck', artist: 'AC/DC' },
      { title: 'Back in Black', artist: 'AC/DC' },
      { title: 'Smells Like Teen Spirit', artist: 'Nirvana' },
      { title: 'Numb', artist: 'Linkin Park' },
      { title: 'Mr. Brightside', artist: 'The Killers' },
      { title: 'Centuries', artist: 'Fall Out Boy' },
    ],
  },
  pop: {
    label: 'pop',
    songs: [
      { title: 'Blinding Lights', artist: 'The Weeknd' },
      { title: 'As It Was', artist: 'Harry Styles' },
      { title: 'Flowers', artist: 'Miley Cyrus' },
      { title: 'Birds of a Feather', artist: 'Billie Eilish' },
      { title: 'Die With A Smile', artist: 'Lady Gaga and Bruno Mars' },
      { title: 'Levitating', artist: 'Dua Lipa' },
      { title: 'Shake It Off', artist: 'Taylor Swift' },
      { title: 'Shape of You', artist: 'Ed Sheeran' },
      { title: 'Billie Jean', artist: 'Michael Jackson' },
    ],
  },
  jazz: {
    label: 'jazz',
    songs: [
      { title: 'From The Start', artist: 'Laufey' },
      { title: 'Feeling Good', artist: 'Michael Buble' },
      { title: 'What a Wonderful World', artist: 'Louis Armstrong' },
      { title: 'Fly Me to the Moon', artist: 'Frank Sinatra' },
      { title: 'Take Five', artist: 'Dave Brubeck' },
      { title: 'Dream a Little Dream of Me', artist: 'Ella Fitzgerald' },
    ],
  },
  hiphop: {
    label: 'hip hop',
    songs: [
      { title: "God's Plan", artist: 'Drake' },
      { title: 'SICKO MODE', artist: 'Travis Scott' },
      { title: 'HUMBLE.', artist: 'Kendrick Lamar' },
      { title: 'Industry Baby', artist: 'Lil Nas X and Jack Harlow' },
      { title: 'Empire State of Mind', artist: 'Jay-Z and Alicia Keys' },
      { title: 'Lose Yourself', artist: 'Eminem' },
      { title: 'California Love', artist: '2Pac' },
    ],
  },
  classical: {
    label: 'classical',
    songs: [
      { title: 'Experience', artist: 'Ludovico Einaudi' },
      { title: 'River Flows in You', artist: 'Yiruma' },
      { title: 'Cornfield Chase', artist: 'Hans Zimmer' },
      { title: 'Clair de Lune', artist: 'Debussy' },
      { title: 'Symphony No. 5', artist: 'Beethoven' },
      { title: 'The Four Seasons', artist: 'Vivaldi' },
    ],
  },
  lofi: {
    label: 'lofi',
    songs: [
      { title: 'lofi hip hop radio', artist: 'Lofi Girl' },
      { title: 'chill lofi beats', artist: 'Chillhop Music' },
      { title: 'lofi study beats', artist: 'Lofi Girl' },
    ],
  },
  country: {
    label: 'country',
    songs: [
      { title: 'Last Night', artist: 'Morgan Wallen' },
      { title: 'I Had Some Help', artist: 'Post Malone and Morgan Wallen' },
      { title: 'Tennessee Whiskey', artist: 'Chris Stapleton' },
      { title: 'Ring of Fire', artist: 'Johnny Cash' },
      { title: 'Jolene', artist: 'Dolly Parton' },
    ],
  },
  metal: {
    label: 'metal',
    songs: [
      { title: 'Hail to the King', artist: 'Avenged Sevenfold' },
      { title: 'Chop Suey!', artist: 'System of a Down' },
      { title: 'Duality', artist: 'Slipknot' },
      { title: 'Master of Puppets', artist: 'Metallica' },
      { title: 'Enter Sandman', artist: 'Metallica' },
      { title: 'The Trooper', artist: 'Iron Maiden' },
    ],
  },
  electronic: {
    label: 'electronic',
    songs: [
      { title: 'Rumble', artist: 'Skrillex, Fred again.. and Flowdan' },
      { title: 'Titanium', artist: 'David Guetta and Sia' },
      { title: 'Animals', artist: 'Martin Garrix' },
      { title: 'Wake Me Up', artist: 'Avicii' },
      { title: 'Faded', artist: 'Alan Walker' },
      { title: 'Closer', artist: 'The Chainsmokers' },
      { title: 'One More Time', artist: 'Daft Punk' },
    ],
  },
  romantic: {
    label: 'romantic',
    songs: [
      { title: 'Die With A Smile', artist: 'Lady Gaga and Bruno Mars' },
      { title: 'Until I Found You', artist: 'Stephen Sanchez' },
      { title: 'Perfect', artist: 'Ed Sheeran' },
      { title: 'All of Me', artist: 'John Legend' },
      { title: "Can't Help Falling in Love", artist: 'Elvis Presley' },
      { title: 'Make You Feel My Love', artist: 'Adele' },
    ],
  },
  sad: {
    label: 'sad',
    songs: [
      { title: 'Lose Control', artist: 'Teddy Swims' },
      { title: 'Someone You Loved', artist: 'Lewis Capaldi' },
      { title: 'Another Love', artist: 'Tom Odell' },
      { title: 'Someone Like You', artist: 'Adele' },
      { title: 'Fix You', artist: 'Coldplay' },
      { title: 'Let Her Go', artist: 'Passenger' },
    ],
  },
  happy: {
    label: 'happy',
    songs: [
      { title: 'Sunroof', artist: 'Nicky Youre and dazy' },
      { title: 'Good as Hell', artist: 'Lizzo' },
      { title: 'Uptown Funk', artist: 'Mark Ronson and Bruno Mars' },
      { title: 'Happy', artist: 'Pharrell Williams' },
      { title: 'Walking on Sunshine', artist: 'Katrina and the Waves' },
    ],
  },
  party: {
    label: 'party',
    songs: [
      { title: 'Dance Monkey', artist: 'Tones and I' },
      { title: 'Levitating', artist: 'Dua Lipa' },
      { title: 'Uptown Funk', artist: 'Mark Ronson and Bruno Mars' },
      { title: 'Party Rock Anthem', artist: 'LMFAO' },
      { title: 'I Gotta Feeling', artist: 'Black Eyed Peas' },
    ],
  },
  workout: {
    label: 'workout',
    songs: [
      { title: 'Believer', artist: 'Imagine Dragons' },
      { title: 'Thunderstruck', artist: 'AC/DC' },
      { title: 'Till I Collapse', artist: 'Eminem' },
      { title: 'Stronger', artist: 'Kanye West' },
      { title: 'Eye of the Tiger', artist: 'Survivor' },
      { title: 'Remember the Name', artist: 'Fort Minor' },
    ],
  },
  focus: {
    label: 'focus',
    songs: [
      { title: 'lofi hip hop radio for studying', artist: 'Lofi Girl' },
      { title: 'Experience', artist: 'Ludovico Einaudi' },
      { title: 'Time', artist: 'Hans Zimmer' },
      { title: 'deep focus music', artist: 'YouTube' },
    ],
  },
  sleep: {
    label: 'sleep',
    songs: [
      { title: 'Weightless', artist: 'Marconi Union' },
      { title: 'Clair de Lune', artist: 'Debussy' },
      { title: 'calm piano music for sleep', artist: 'YouTube' },
      { title: 'rain sounds for sleeping', artist: 'YouTube' },
    ],
  },
  relaxing: {
    label: 'relaxing',
    songs: [
      { title: 'Sunset Lover', artist: 'Petit Biscuit' },
      { title: 'Weightless', artist: 'Marconi Union' },
      { title: 'peaceful piano music', artist: 'YouTube' },
      { title: 'spa and meditation music', artist: 'YouTube' },
    ],
  },
  bollywood: {
    label: 'bollywood',
    songs: [
      { title: 'Kesariya', artist: 'Arijit Singh' },
      { title: 'Apna Bana Le', artist: 'Arijit Singh' },
      { title: 'Jhoome Jo Pathaan', artist: 'Arijit Singh' },
      { title: 'Tum Hi Ho', artist: 'Arijit Singh' },
      { title: 'Naatu Naatu', artist: 'M. M. Keeravani' },
      { title: 'Chaiyya Chaiyya', artist: 'Sukhwinder Singh' },
    ],
  },
  punjabi: {
    label: 'punjabi',
    songs: [
      { title: 'Tauba Tauba', artist: 'Karan Aujla' },
      { title: 'Softly', artist: 'Karan Aujla' },
      { title: 'Brown Munde', artist: 'AP Dhillon' },
      { title: 'Lover', artist: 'Diljit Dosanjh' },
      { title: 'GOAT', artist: 'Diljit Dosanjh' },
    ],
  },
};

const ALIASES = {
  rock: 'rock',
  'rock music': 'rock',
  'rock and roll': 'rock',
  'classic rock': 'rock',
  'hard rock': 'rock',
  punk: 'rock',
  'punk rock': 'rock',
  angry: 'rock',
  pop: 'pop',
  'pop music': 'pop',
  jazz: 'jazz',
  'smooth jazz': 'jazz',
  blues: 'jazz',
  'hip hop': 'hiphop',
  hiphop: 'hiphop',
  rap: 'hiphop',
  'rap music': 'hiphop',
  classical: 'classical',
  'classical music': 'classical',
  instrumental: 'classical',
  opera: 'classical',
  lofi: 'lofi',
  'lo fi': 'lofi',
  'lofi beats': 'lofi',
  'lo fi beats': 'lofi',
  'chill beats': 'lofi',
  chill: 'lofi',
  'chill music': 'lofi',
  country: 'country',
  'country music': 'country',
  metal: 'metal',
  'heavy metal': 'metal',
  electronic: 'electronic',
  edm: 'electronic',
  dance: 'electronic',
  'dance music': 'electronic',
  techno: 'electronic',
  house: 'electronic',
  trance: 'electronic',
  romantic: 'romantic',
  romance: 'romantic',
  love: 'romantic',
  'love songs': 'romantic',
  'romantic music': 'romantic',
  sad: 'sad',
  'sad songs': 'sad',
  heartbreak: 'sad',
  melancholy: 'sad',
  happy: 'happy',
  'happy songs': 'happy',
  'happy music': 'happy',
  cheerful: 'happy',
  upbeat: 'happy',
  energetic: 'happy',
  party: 'party',
  'party music': 'party',
  'party songs': 'party',
  excited: 'party',
  workout: 'workout',
  gym: 'workout',
  exercise: 'workout',
  'workout music': 'workout',
  running: 'workout',
  focus: 'focus',
  'focus music': 'focus',
  study: 'focus',
  studying: 'focus',
  'study music': 'focus',
  concentration: 'focus',
  sleep: 'sleep',
  sleepy: 'sleep',
  tired: 'sleep',
  'sleep music': 'sleep',
  bedtime: 'sleep',
  relax: 'relaxing',
  relaxing: 'relaxing',
  'relaxing music': 'relaxing',
  calm: 'relaxing',
  'calm music': 'relaxing',
  peaceful: 'relaxing',
  meditation: 'relaxing',
  stressed: 'relaxing',
  bollywood: 'bollywood',
  'bollywood music': 'bollywood',
  'bollywood songs': 'bollywood',
  hindi: 'bollywood',
  'hindi songs': 'bollywood',
  'hindi music': 'bollywood',
  indian: 'bollywood',
  'indian music': 'bollywood',
  punjabi: 'punjabi',
  'punjabi songs': 'punjabi',
  'punjabi music': 'punjabi',
};

// Return the mood key for a phrase like "some rock music", or null.
export function detectMood(text) {
  let t = normalize(text);
  for (let i = 0; i < 6; i++) {
    const before = t;
    t = t
      .replace(
        /^(?:i (?:want|wanna|would like|d like|would love|need|feel like|m feeling|am feeling|m in the mood for|am in the mood for)|i d (?:like|love)|feeling|play|put on|listen to|hear|some|a little|a bit of|the|me|to|and)\s+/,
        '',
      )
      .replace(/\s+(?:music|songs?|tunes|please|for me|right now|on youtube)$/, '')
      .trim();
    if (t === before) break;
  }
  return ALIASES[t] || null;
}

export function pickSong(mood, { random = Math.random } = {}) {
  const entry = MOODS[mood];
  if (!entry) return null;
  const index = Math.min(entry.songs.length - 1, Math.floor(random() * entry.songs.length));
  const song = entry.songs[index];
  return {
    mood,
    label: entry.label,
    title: song.title,
    artist: song.artist,
    query: `${song.title} ${song.artist}`.replace(/\s+/g, ' ').trim(),
  };
}

export function randomMood({ random = Math.random } = {}) {
  const keys = Object.keys(MOODS);
  return keys[Math.min(keys.length - 1, Math.floor(random() * keys.length))];
}
