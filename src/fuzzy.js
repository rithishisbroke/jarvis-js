// Small, dependency-free fuzzy matching helpers for app names from speech.

export function normalize(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\+/g, ' plus ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function compact(text) {
  return normalize(text).replace(/ /g, '');
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array(b.length + 1);
  let curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length];
}

// 0..1 similarity between two strings after removing spaces and punctuation.
export function similarity(a, b) {
  const ca = compact(a);
  const cb = compact(b);
  if (!ca || !cb) return 0;
  if (ca === cb) return 1;
  const distance = levenshtein(ca, cb);
  return Math.max(0, 1 - distance / Math.max(ca.length, cb.length));
}

function tokenScore(token, candidates) {
  let best = 0;
  for (const cand of candidates) {
    if (token === cand) return 1;
    if (token.length >= 3 && cand.length >= 3) {
      best = Math.max(best, similarity(token, cand));
    }
  }
  return best;
}

// Score how well a spoken query matches one candidate name (or alias).
export function scoreName(query, candidate) {
  const q = normalize(query);
  const c = normalize(candidate);
  const qc = q.replace(/ /g, '');
  const cc = c.replace(/ /g, '');
  if (!qc || !cc) return 0;
  if (qc === cc) return 1;

  let score = similarity(qc, cc);

  // Every word of the candidate must appear (fuzzily) in the query words.
  // Example: "when you tube" contains "you" and "tube" -> YouTube.
  const qTokens = q.split(' ');
  const cTokens = c.split(' ');
  const tokenScores = cTokens.map((t) => tokenScore(t, qTokens));
  if (tokenScores.length && tokenScores.every((s) => s >= 0.8)) {
    const extra = Math.max(0, qTokens.length - cTokens.length);
    const subset = 0.9 + 0.08 * Math.min(...tokenScores) - 0.01 * extra;
    score = Math.max(score, Math.min(0.98, subset));
  }

  // Short query inside a longer candidate, e.g. "prime" in "prime video".
  if (qTokens.length === 1 && qTokens[0].length >= 4 && cc.startsWith(qc)) {
    score = Math.max(score, 0.8);
  }

  return Math.max(0, Math.min(1, score));
}

// candidates: [{ name, aliases?: string[], ... }]
// Returns { item, score, matched } for the best candidate above the threshold, or null.
export function bestMatch(query, candidates, { threshold = 0.6 } = {}) {
  let best = null;
  for (const item of candidates) {
    const names = [item.name, ...(item.aliases || [])];
    for (const name of names) {
      const score = scoreName(query, name);
      if (!best || score > best.score) {
        best = { item, score, matched: name };
      }
    }
  }
  if (!best || best.score < threshold) return null;
  return best;
}
