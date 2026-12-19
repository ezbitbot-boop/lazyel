// Element table: session model name -> element -> tier. An element that is not in the table,
// or is in it without measurement evidence, never holds a gate seat. Every model, family and tier
// word is read from the table (`names`); no name is written in this code.

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The version number is optional after the family word ("gemini-helium-high"; the API id has none),
// required without it ("4-neon-medium"), so a bare element word ("neon") is never a model id.
const VERSION = '\\d+(?:\\.\\d+)?-';
const modelGrammar = (family) => new RegExp(`^(?:${family ? `${escape(family)}-(?:${VERSION})?|` : ''}${VERSION})([a-z]+)((?:-[a-z0-9]+)*)$`);
const LEVELS = ['low', 'medium', 'high', 'xhigh'];
const TIERS = ['flash-lite', 'flash', 'pro'];
const MODEL_ID_MAX = 200;
// A thinking level written in a parenthesised note, as the host sometimes prints it.
const THINKING_RE = /\b(?:thinking|reasoning)\s*[:=]?\s*(low|medium|high|xhigh)\b/;

// Own entries only, so a model segment such as "constructor" never resolves to a built-in.
const own = (map, key) => (typeof key === 'string' && Object.hasOwn(map, key) ? map[key] : undefined);

export const tierRank = (tier) => TIERS.indexOf(tier);
export const levelRank = (level) => LEVELS.indexOf(level);

// An element missing from the table gets the tier its name suggests, by the table's tier words,
// cheapest first, so a name holding both "flash" and "lite" is read as the cheaper one.
function guessTier(name, table) {
  const words = table.names?.tierWords ?? {};
  return TIERS.find((tier) => words[tier] && name.includes(words[tier])) ?? 'other';
}

// Relay spellings differ: "google/gemini-4-neon", "gemini-4.0-neon@20261118",
// "GEMINI-4-NEON (thinking: high)". Reduce any of them to one plain id plus the thinking level the
// note carried. Pure and bounded: the input is truncated, and every pattern is linear.
export function normalizeModelId(raw, family = null) {
  if (typeof raw !== 'string') return { id: '', level: null };
  let text = raw.slice(0, MODEL_ID_MAX).toLowerCase();
  let level = null;
  // Keep the level a parenthesised note names, then drop the note itself.
  text = text.replace(/\(([^()]*)\)/g, (_, inner) => {
    const hit = THINKING_RE.exec(inner);
    if (hit) level = hit[1];
    return ' ';
  });
  // ":free" tags and "@date" version pins are not part of the model name.
  text = text.split(':')[0].split('@')[0];
  text = text.replace(/[\s_]+/g, '-');
  // Take the last path segment that still looks like a model id; a provider prefix ("th", "models")
  // carries no digits. Fall back to the last non-empty segment when none does.
  const segments = text.split('/');
  let segment = '';
  for (let i = segments.length - 1; i >= 0 && !segment; i--) {
    if (segments[i] && (/[0-9]/.test(segments[i]) || (family && segments[i].includes(family)))) segment = segments[i];
  }
  if (!segment) for (let i = segments.length - 1; i >= 0 && !segment; i--) segment = segments[i];
  const id = segment
    .replace(/[^a-z0-9.-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/\.0(?![0-9])/g, '');
  return { id, level };
}

export function parseModel(raw, table) {
  const base = { raw: raw ?? null, element: null, tier: 'other', level: null, known: false, verified: false };
  if (typeof raw !== 'string' || !raw.trim()) return { ...base, kind: 'missing' };
  // A provider-qualified seat has an explicit identity, not just an element suffix.
  const explicit = raw.length <= MODEL_ID_MAX ? raw.trim().toLowerCase() : '';
  const key = explicit.slice(explicit.lastIndexOf('-') + 1);
  const pinned = own(table.elements, key);
  if (pinned?.modelId && (explicit === pinned.modelId || (!explicit.includes('/') && pinned.modelId.endsWith(`/${explicit}`)))) {
    return { ...base, kind: 'element', element: key, tier: pinned.tier, known: true, verified: pinned.verified === true };
  }
  const names = table.names ?? {};
  const { id, level: noteLevel } = normalizeModelId(raw, names.family);
  if (names.composite && new RegExp(`^${escape(names.composite)}\\b`).test(id)) return { ...base, kind: 'composite' };
  const grammar = modelGrammar(names.family);

  // Walk from the most specific spelling down to the least. A build tag the grammar rejects
  // ("4-neon-1.5-high") is dropped a segment at a time until an element in the table is found.
  const parts = id.split('-').filter(Boolean);
  let match = null;
  for (let end = parts.length; end > 0; end--) {
    const hit = grammar.exec(parts.slice(0, end).join('-'));
    if (!hit) continue;
    if (match === null) match = { element: hit[1], tail: hit[2].split('-').filter(Boolean), end };
    if (own(table.elements, hit[1])) {
      match = { element: hit[1], tail: hit[2].split('-').filter(Boolean), end };
      break;
    }
  }
  if (!match) return { ...base, kind: 'unknown', tier: guessTier(id, table), guessed: true };

  const element = match.element;
  const extra = [...match.tail, ...parts.slice(match.end)];
  const level = extra.filter((part) => LEVELS.includes(part)).pop() ?? noteLevel;
  const entry = own(table.elements, element);
  if (!entry || entry.modelId) {
    return { ...base, kind: 'unknown', element, level, tier: guessTier(id, table), guessed: true };
  }
  // "neon-high" was measured; "neon-flash-lite" or "neon-high-preview" is some other model with the
  // same element in its name. Only a thinking level and the listed suffixes keep the verified mark.
  const variant = extra.filter((part) => !LEVELS.includes(part) && !(table.tails ?? []).includes(part));
  return {
    ...base,
    kind: 'element',
    element,
    level,
    tier: entry.tier,
    known: true,
    verified: entry.verified === true && variant.length === 0,
    ...(variant.length ? { variant: variant.join('-') } : {}),
  };
}

export function seatFor(tier, table) {
  if (own(table.seats, tier)) return { tier, element: table.seats[tier], fallback: false };
  // An empty seat is filled by the next tier up, never the next one down.
  for (const upper of TIERS.slice(tierRank(tier) + 1)) {
    if (own(table.seats, upper)) return { tier: upper, element: table.seats[upper], fallback: true };
  }
  return { tier, element: null, fallback: false };
}

function channel(hex, index) {
  const value = parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

const luminance = (hex) => 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);

export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export function stoneInfo(element, table) {
  const entry = own(table.elements, element);
  const { symbol, color } = entry ?? table.unknown;
  return {
    element: entry ? element : element ?? 'unknown',
    symbol,
    color,
    tier: entry?.tier ?? 'other',
    verified: entry?.verified === true,
    // Dark stones vanish on a dark background: draw a border and always print the symbol.
    outline: contrast(color, table.background) < 3.5,
  };
}

export function renderStone(element, table, { color = false, level = null, verified = null } = {}) {
  const info = stoneInfo(element, table);
  const [r, g, b] = [0, 1, 2].map((i) => parseInt(info.color.slice(1 + i * 2, 3 + i * 2), 16));
  const gem = color ? `\u001b[38;2;${r};${g};${b}m◆\u001b[0m` : '◆';
  const grade = level ? `${info.tier}·${level}` : info.tier;
  const mark = (verified ?? info.verified) ? '' : ' 미확인';
  return `${gem} ${info.symbol} ${info.element} ${info.color} (${grade})${mark}`;
}

export function stoneSvg(element, table) {
  const info = stoneInfo(element, table);
  const stroke = info.outline ? '#CFC4FF' : info.color;
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" role="img"',
    ` aria-label="${info.element}">`,
    `<rect x="10" y="10" width="108" height="108" rx="10" fill="${table.background}" stroke="${stroke}" stroke-width="3"/>`,
    `<path d="M64 26 l22 26 l-22 26 l-22 -26 z" fill="${info.color}" stroke="${stroke}" stroke-width="1"/>`,
    '<text x="64" y="104" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="22"',
    ` font-weight="700" fill="#FFFFFF">${info.symbol}</text>`,
    '</svg>',
  ].join('');
}
