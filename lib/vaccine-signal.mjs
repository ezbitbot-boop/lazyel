import { createHash } from 'node:crypto';

// A conservative subset of the Node TAP reporter: flat named tests and a
// complete, consistent footer. Do not search arbitrary logs for TAP snippets.
function report(text) {
  if (typeof text !== 'string') return null;
  const lines = text.trimEnd().split(/\r?\n/);
  if (lines[0] !== 'TAP version 13') return null;
  let i = 1;
  const cases = [];
  while (i < lines.length) {
    if (/^# (?!Subtest:)/.test(lines[i])) { i++; continue; } // captured test stdout
    const title = /^# Subtest: (.+)$/.exec(lines[i]);
    if (!title) break;
    const name = title[1];
    if (name !== name.trim() || /[\p{C}\u2028\u2029]/u.test(name)) return null;
    const result = /^(ok|not ok) (\d+) - (.+?)(?: # (SKIP|TODO)\b.*)?$/i.exec(lines[++i]);
    if (!result || result[3] !== name || Number(result[2]) !== cases.length + 1) return null;
    if (lines[++i] !== '  ---') return null;
    const fields = new Map();
    while (++i < lines.length && lines[i] !== '  ...') {
      const field = /^  ([\w_]+):(?: (.*))?$/.exec(lines[i]);
      if (field) {
        if (fields.has(field[1])) return null;
        fields.set(field[1], field[2] ?? '');
      } else if (!/^(?:    |\s*$)/.test(lines[i])) return null;
    }
    if (i >= lines.length || !fields.has('duration_ms')) return null;
    cases.push({ name, ok: result[1] === 'ok', directive: result[4]?.toUpperCase(), fields });
    i++;
  }
  if (!cases.length || lines[i++] !== `1..${cases.length}`) return null;
  const counts = {
    tests: cases.length, suites: 0,
    pass: cases.filter(c => c.ok && !c.directive).length,
    fail: cases.filter(c => !c.ok && !c.directive).length,
    cancelled: 0, skipped: cases.filter(c => c.directive === 'SKIP').length,
    todo: cases.filter(c => c.directive === 'TODO').length,
  };
  for (const [key, count] of Object.entries(counts)) if (lines[i++] !== `# ${key} ${count}`) return null;
  return i === lines.length - 1 && /^# duration_ms \d+(?:\.\d+)?$/.test(lines[i]) ? cases : null;
}

function scalar(fields, key) {
  return fields.get(key)?.replace(/^(['"])(.*)\1$/, '$2');
}

export function vaccineSignal(text) {
  const cases = report(text);
  if (!cases) return null;
  const failed = cases.filter(c => !c.ok);
  if (failed.length !== 1) return null;
  const [{ fields, name, directive }] = failed;
  if (directive || cases.filter(c => c.name === name).length !== 1 ||
      scalar(fields, 'failureType') !== 'testCodeFailure' || scalar(fields, 'code') !== 'ERR_ASSERTION' ||
      scalar(fields, 'name') !== 'AssertionError') return null;
  const operator = scalar(fields, 'operator');
  let category;
  if (operator === 'rejects' && /^Missing expected rejection(?:\.|:)/.test(scalar(fields, 'error') ?? '')) {
    category = 'missing-expected-rejection';
  } else if (['strictEqual', 'deepStrictEqual', 'equal', 'deepEqual'].includes(operator) && fields.has('expected') && fields.has('actual')) {
    category = 'assertion-mismatch';
  } else return null;
  const id = createHash('sha256').update(`${category}\0${name}`).digest('hex');
  return { id, name, category };
}

export function vaccineGreen(text, name) {
  const cases = report(text);
  if (!cases || cases.some(c => !c.ok)) return false;
  const matching = cases.filter(c => c.name === name);
  return matching.length === 1 && !matching[0].directive;
}
