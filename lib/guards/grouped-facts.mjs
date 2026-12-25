import { numericText } from './display-values.mjs';

// A key must identify one row. Never pick the first of multiple matches.
// Keep exact keys: e.g. A-1 is not A-10, and Han is not Hannah.
export function keyedRows(rows, key) {
  const index = new Map();
  for (const row of rows) {
    const name = row[key];
    if (!name || name.length > 128 || index.has(name)) return;
    index.set(name, row);
  }
  return index;
}

export function namedKeys(index, line, deadline) {
  const found = [];
  for (const key of index.keys()) {
    if (Date.now() > deadline) return [];
    // The first place it stands in may be a longer name (`A-10`, then `A-1`).
    let at = line.indexOf(key);
    while (at !== -1 && !standsAlone(line, at, key)) at = line.indexOf(key, at + 1);
    if (at !== -1) found.push({ key, at });
  }
  return found.sort((a, b) => a.at - b.at).map(item => item.key);
}

function standsAlone(line, at, key) {
  if (at && /[\p{L}\d_.-]/u.test(line[at - 1])) return false;
  return /^(?:(?:님|씨)?(?:에게|에서|으로|보다|와|과|이|가|을|를|의|은|는|도|로|에|입니다|이다))?(?:[\s,;:|/()“”'"`]|\.(?!\w)|$)/.test(line.slice(at + key.length));
}

const WON_SCALE = { 억: 100000000, 만: 10000, 천: 1000, 백: 100, 십: 10 };
export function won(digits, scale) {
  const value = Number(digits.replaceAll(',', '')) * (WON_SCALE[scale] ?? 1);
  return Number.isSafeInteger(value) ? value : undefined;
}

export function monetaryValues(text) {
  const values = [];
  const pattern = /(?:\bKRW\s*|₩\s*)(\d{1,3}(?:,\d{3})+|\d+)(?!\d|[.,]\d)|(?<![\d.,+-])((?:\d{1,15}\s*[억만천백십]\s*){0,5}(?:\d{1,3}(?:,\d{3})+|\d+)\s*[억만천백십]?)\s*원(?!본|인|활)|(?<![\d.,+-])(\d{1,3}(?:,\d{3})+|\d+)\s*(?:KRW|won)\b/gi;
  for (const m of text.matchAll(pattern)) {
    let value = 0, previous = Infinity;
    for (const [, digits, unit] of (m[1] ?? m[2] ?? m[3]).matchAll(/([\d,]+)\s*([억만천백십])?/g)) {
      const scale = WON_SCALE[unit] ?? 1;
      const part = won(digits, unit);
      if (part === undefined || scale >= previous || part >= previous) return [];
      value += part;
      previous = scale;
    }
    if (!Number.isSafeInteger(value)) return [];
    values.push({ value, span: m[0] });
  }
  return values;
}

// Native Korean counters share the same number system but not the same
// dimension. Normalize only the token preceding the requested noun.
export function groupCount(text, noun) {
  const part = noun.exec(text);
  if (!part) return;
  const token = /(?:^|\s)([가-힣\d]{1,12})\s*$/.exec(text.slice(0, part.index))?.[1];
  if (!token) return;
  const digits = numericText(`${token} 건`).match(/^(\d+)\s*건$/);
  if (digits) return Number(digits[1]);
}

export function ranking(text) {
  const max = /가장\s*(?:많|큰|늦)|최다|최대|\b(?:largest|most|highest|latest)\b/i.test(text);
  const min = /가장\s*(?:적|작|이른)|최소|\b(?:smallest|fewest|lowest|earliest)\b/i.test(text);
  if (max !== min) return max ? 'max' : 'min';
}

// Check membership in an extremum, not a unique winner: ties are valid.
// Projected values must be comparable on the same scale, including for time.
export function atExtreme(rows, name, op, project, deadline) {
  const target = project(rows.get(name));
  if (target == null) return;
  let match = true;
  for (const row of rows.values()) {
    if (Date.now() > deadline) return;
    const value = project(row);
    if (value == null) return;
    if (op === 'max' ? value > target : value < target) match = false;
  }
  return match;
}
