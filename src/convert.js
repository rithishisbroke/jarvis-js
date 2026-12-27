// Offline unit conversions: "convert 10 km to miles", "how many grams in a pound".
// Returns a spoken sentence, or null when the text is not a conversion.

const UNITS = {
  // Length (factor to metres)
  mm: { dim: 'length', factor: 0.001, names: ['mm', 'millimeter', 'millimeters', 'millimetre', 'millimetres'], label: 'millimetres' },
  cm: { dim: 'length', factor: 0.01, names: ['cm', 'centimeter', 'centimeters', 'centimetre', 'centimetres'], label: 'centimetres' },
  m: { dim: 'length', factor: 1, names: ['m', 'meter', 'meters', 'metre', 'metres'], label: 'metres' },
  km: { dim: 'length', factor: 1000, names: ['km', 'kms', 'kilometer', 'kilometers', 'kilometre', 'kilometres'], label: 'kilometres' },
  inch: { dim: 'length', factor: 0.0254, names: ['inch', 'inches'], label: 'inches' },
  foot: { dim: 'length', factor: 0.3048, names: ['foot', 'feet', 'ft'], label: 'feet' },
  yard: { dim: 'length', factor: 0.9144, names: ['yard', 'yards', 'yd'], label: 'yards' },
  mile: { dim: 'length', factor: 1609.344, names: ['mile', 'miles', 'mi'], label: 'miles' },
  // Mass (factor to grams)
  mg: { dim: 'mass', factor: 0.001, names: ['mg', 'milligram', 'milligrams'], label: 'milligrams' },
  g: { dim: 'mass', factor: 1, names: ['g', 'gram', 'grams'], label: 'grams' },
  kg: { dim: 'mass', factor: 1000, names: ['kg', 'kgs', 'kilogram', 'kilograms'], label: 'kilograms' },
  ounce: { dim: 'mass', factor: 28.349523125, names: ['ounce', 'ounces', 'oz'], label: 'ounces' },
  pound: { dim: 'mass', factor: 453.59237, names: ['pound', 'pounds', 'lb', 'lbs'], label: 'pounds' },
  // Volume (factor to litres, US measures)
  ml: { dim: 'volume', factor: 0.001, names: ['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'], label: 'millilitres' },
  l: { dim: 'volume', factor: 1, names: ['l', 'liter', 'liters', 'litre', 'litres'], label: 'litres' },
  cup: { dim: 'volume', factor: 0.2365882365, names: ['cup', 'cups'], label: 'cups' },
  pint: { dim: 'volume', factor: 0.473176473, names: ['pint', 'pints'], label: 'pints' },
  gallon: { dim: 'volume', factor: 3.785411784, names: ['gallon', 'gallons', 'gal'], label: 'gallons' },
  // Temperature (uses formulas, not a factor)
  c: { dim: 'temp', names: ['c', 'celsius', 'centigrade'], label: 'degrees Celsius' },
  f: { dim: 'temp', names: ['f', 'fahrenheit'], label: 'degrees Fahrenheit' },
};

const ALIASES = new Map();
for (const [key, unit] of Object.entries(UNITS)) {
  for (const name of unit.names) ALIASES.set(name, key);
}

function lookup(word) {
  return ALIASES.get(String(word || '').replace(/\.+$/, '')) || null;
}

function resolvePair(fromWord, toWord) {
  const from = lookup(fromWord);
  const to = lookup(toWord);
  return from && to ? { from, to } : null;
}

function fmt(n) {
  const abs = Math.abs(n);
  const digits = abs >= 1 ? 2 : 4;
  const factor = 10 ** digits;
  return String(Math.round(n * factor) / factor);
}

function labelFor(unit, value) {
  if (value === 1 && unit.dim !== 'temp') return unit.label.replace(/s$/, '');
  return unit.label;
}

export function convertUnits(text) {
  let t = String(text ?? '')
    .toLowerCase()
    .replace(/°/g, ' ')
    .replace(/,/g, '')
    .replace(/[^a-z0-9.\s]/g, ' ')
    .replace(/\bdegrees?\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t) return null;
  t = t
    .replace(/^(?:please )?(?:can you )?/, '')
    .replace(/^(?:convert|change|turn|calculate|work out|what is|what s|whats|how much is|how many)\b\s*/, '')
    .replace(/^(?:please )/, '')
    .replace(/\s+(?:sir|please)$/, '')
    .trim();
  if (!t) return null;

  let value = null;
  let pair = null;
  let m;
  // "10 km to miles", "5 feet in cm", "100 c to f"
  if ((m = t.match(/^(-?\d+(?:\.\d+)?)\s+([a-z]+)\s+(?:to|into|in|as)\s+([a-z]+)$/))) {
    value = Number(m[1]);
    pair = resolvePair(m[2], m[3]);
  } else if ((m = t.match(/^([a-z]+)\s+(?:in|to|are in|is in|per)\s+(?:a|an|one)\s+([a-z]+)$/))) {
    // "how many grams in a pound"
    value = 1;
    pair = resolvePair(m[2], m[1]);
  } else if ((m = t.match(/^([a-z]+)\s+(?:in|to|are in|is in|per)\s+(-?\d+(?:\.\d+)?)\s+([a-z]+)$/))) {
    // "how many centimetres are in 2 metres"
    value = Number(m[2]);
    pair = resolvePair(m[3], m[1]);
  }
  if (!pair || !Number.isFinite(value)) return null;
  const src = UNITS[pair.from];
  const dst = UNITS[pair.to];
  if (!src || !dst || src.dim !== dst.dim) return null;

  let result;
  if (src.dim === 'temp') {
    const celsius = pair.from === 'c' ? value : ((value - 32) * 5) / 9;
    result = pair.to === 'c' ? celsius : (celsius * 9) / 5 + 32;
  } else {
    result = (value * src.factor) / dst.factor;
  }
  if (!Number.isFinite(result)) return null;
  return `${fmt(value)} ${labelFor(src, value)} is ${fmt(result)} ${labelFor(dst, result)}, sir.`;
}
