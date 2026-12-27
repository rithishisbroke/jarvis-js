// Read the TV screen from an Android UI hierarchy dump (uiautomator XML).
// These helpers are pure so tests can use saved screen dumps.
import { normalize, similarity } from './fuzzy.js';

function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#10;/g, ' ')
    .replace(/&#13;/g, ' ');
}

export function parseUiXml(xml) {
  const nodes = [];
  for (const match of String(xml ?? '').matchAll(/<node\b[^>]*>/g)) {
    const tag = match[0];
    const attr = (name) => {
      const r = tag.match(new RegExp(`${name}="([^"]*)"`));
      return r ? r[1] : '';
    };
    const b = attr('bounds').match(/\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/);
    if (!b) continue;
    const x1 = Number(b[1]);
    const y1 = Number(b[2]);
    const x2 = Number(b[3]);
    const y2 = Number(b[4]);
    nodes.push({
      text: decodeEntities(attr('text')).trim(),
      desc: decodeEntities(attr('content-desc')).trim(),
      cls: attr('class'),
      pkg: attr('package'),
      clickable: attr('clickable') === 'true',
      focused: attr('focused') === 'true',
      bounds: { x1, y1, x2, y2 },
      center: { x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2) },
    });
  }
  return nodes;
}

export function screenLabel(node) {
  return String(node?.text || node?.desc || '').replace(/\s+/g, ' ').trim();
}

// Find a node by visible text or content description. Clickable nodes win.
export function findScreenNode(nodes, query, { clickable = true } = {}) {
  const q = normalize(query);
  if (!q) return null;
  let best = null;
  for (const node of nodes) {
    if (clickable && !node.clickable) continue;
    for (const label of [node.text, node.desc]) {
      if (!label) continue;
      const n = normalize(label);
      if (!n) continue;
      let score = 0;
      if (n === q) score = 1;
      else if (n.includes(q) || (n.length >= 4 && q.includes(n))) score = 0.85;
      else score = similarity(n, q) * 0.8;
      if (node.focused) score += 0.02;
      if (!best || score > best.score) best = { node, score };
    }
  }
  return best && best.score >= 0.6 ? best.node : null;
}

// Short list of readable labels on the screen, in screen order.
export function screenLabels(nodes, { limit = 8, maxLength = 240 } = {}) {
  const out = [];
  const seen = new Set();
  for (const node of nodes) {
    let label = screenLabel(node);
    if (!label || label.length < 2 || !/[A-Za-z]/.test(label)) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (label.length > 60) label = `${label.slice(0, 60)}...`;
    if (out.join(', ').length + label.length > maxLength) break;
    out.push(label);
    if (out.length >= limit) break;
  }
  return out;
}

// NetMirror search results are clickable poster cards with no text or description.
export function pickMediaCards(nodes) {
  return nodes
    .filter((n) => n.clickable && !screenLabel(n) && n.bounds.x1 >= 100)
    .filter((n) => {
      const width = n.bounds.x2 - n.bounds.x1;
      const height = n.bounds.y2 - n.bounds.y1;
      return width >= 100 && width <= 420 && height >= 120 && height <= 520;
    })
    .sort((a, b) => a.bounds.y1 - b.bounds.y1 || a.bounds.x1 - b.bounds.x1);
}

// Title on a NetMirror details page (the large text on the left, above the metadata).
export function readMediaTitle(nodes) {
  const SKIP = /^(?:\d{4}|u\/a\s*\d+\+?|a|u|ua|\d+h(?:\s*\d+m)?|hd|4k|play|play now)$/i;
  const candidates = nodes.filter((n) => {
    if (!n.text || n.text.length < 2) return false;
    if (!/TextView/.test(n.cls)) return false;
    if (n.bounds.x1 > 200 || n.bounds.y1 > 450) return false;
    if (SKIP.test(n.text.trim())) return false;
    return /[A-Za-z]/.test(n.text);
  });
  if (!candidates.length) return '';
  candidates.sort(
    (a, b) =>
      a.bounds.y1 - b.bounds.y1 ||
      (b.bounds.y2 - b.bounds.y1) - (a.bounds.y2 - a.bounds.y1),
  );
  return candidates[0].text.replace(/\s+/g, ' ').trim();
}

// NetMirror asks for a login code after some hours. Detect that screen from its
// labels or code-box hint. EditText values are skipped so a movie name that
// contains words like "login" is not mistaken for the login screen.
export function isLoginScreen(nodes) {
  const editTexts = nodes.filter((n) => /EditText/i.test(n.cls));
  const digitButtons = nodes.filter((n) => n.clickable && /^\d$/.test(String(n.text || n.desc || '').trim())).length;
  const labels = nodes
    .filter((n) => !/EditText/i.test(n.cls))
    .map((n) => `${n.text || ''} ${n.desc || ''}`)
    .join(' ')
    .toLowerCase();
  const hint = editTexts.some(
    (n) =>
      /^(?:enter|type)\b.*\b(?:code|otp|pin|passcode|password)\b/i.test(n.text || '') ||
      /\b(?:otp|passcode|verification code|access code)\b/i.test(`${n.text || ''} ${n.desc || ''}`),
  );
  if (hint) return true;
  const asks =
    /\b(?:login|log in|sign in|access code|enter (?:the )?(?:code|otp|pin|passcode|password)|verification code|enter otp|unlock netmirror)\b/.test(
      labels,
    );
  if (editTexts.length && asks) return true;
  if (asks && digitButtons >= 3) return true;
  return false;
}

// Find the button that submits the NetMirror login code.
export function findOtpSubmit(nodes) {
  for (const word of ['login', 'log in', 'verify', 'submit', 'continue', 'unlock', 'enter', 'ok', 'watch']) {
    const node = findScreenNode(nodes, word);
    if (node) return node;
  }
  return null;
}
