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
    const at = line.indexOf(key);
    if (at === -1 || (at && /[\p{L}\d_.-]/u.test(line[at - 1]))) continue;
    if (!/^(?:(?:님|씨)?(?:에게|에서|으로|보다|와|과|이|가|을|를|의|은|는|도|로|에|입니다|이다))?(?:[\s,;:|/()“”'"`]|\.(?!\w)|$)/.test(line.slice(at + key.length))) continue;
    found.push({ key, at });
  }
  return found.sort((a, b) => a.at - b.at).map(item => item.key);
}

export function won(digits, scale) {
  const value = Number(digits.replaceAll(',', '')) * ({ 만: 10000, 억: 100000000 }[scale] ?? 1);
  return Number.isSafeInteger(value) ? value : undefined;
}

export function monetaryValues(text) {
  const values = [];
  for (const m of text.matchAll(/(?<![\d.,+-])(\d{1,3}(?:,\d{3})+|\d+)\s*(?:(만|억)?\s*원(?!본|인|활)|KRW\b)/gi)) {
    const value = won(m[1], m[2]);
    if (value === undefined) return [];
    values.push({ value, span: m[0] });
  }
  return values;
}
