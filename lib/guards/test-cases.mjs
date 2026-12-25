// How often an assertion runs. A table-driven test writes one assertion and a list of cases, and a
// helper writes it once and is called for each case: the assertions they replaced are in the rows.
// Works on comment-stripped `code` and its `shape` (the same text with what is quoted filled in, so
// brackets match). Only tables and calls written out in the file are read; others stay one check.

const PAIRS = { '(': ')', '[': ']', '{': '}' };
const MAX_ROWS = 500;
const LITERAL = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|(?<![\w.)\]])-?\d[\d_]*(?:\.\d+)?|(?<![\w$.])(?:true|false|null|undefined|nil|NaN|True|False|None)(?![\w$])/g;
// The title of a case is no expectation.
const TITLE = /(?<![\w$])(?:name|title|label|desc|description)["']?\s*:\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`)/g;

export const literalsOf = (text) => (text.replace(TITLE, ' ').match(LITERAL) ?? []).map((token) => (/^["'`]/.test(token) ? token.slice(1, -1) : token));

// Whether every literal of `few` is in `row`, each as often as it is there. What the shared body
// says (`shared`) it says for every case.
export function covers(row, shared, few) {
  const left = [...row];
  return few.every((literal) => {
    const at = left.indexOf(literal);
    if (at >= 0) left.splice(at, 1);
    return at >= 0 || shared.includes(literal);
  });
}

function closers(shape) {
  const close = new Map();
  const open = new Map();
  const stack = [];
  for (let i = 0; i < shape.length; i += 1) {
    if (PAIRS[shape[i]]) stack.push(i);
    else if (/[)\]}]/.test(shape[i]) && stack.length && PAIRS[shape[stack.at(-1)]] === shape[i]) {
      close.set(stack.at(-1), i);
      open.set(i, stack.pop());
    }
  }
  return { close, open };
}

// The parts of a bracket between its top-level commas.
function parts(source, from) {
  const end = source.close.get(from);
  const out = [];
  let start = from + 1;
  for (let i = start; i <= end; i += 1) {
    if (source.close.has(i)) i = source.close.get(i);
    else if (i === end || source.shape[i] === ',') {
      if (source.shape.slice(start, i).trim()) out.push([start, i]);
      start = i + 1;
    }
  }
  return out;
}

const HEAD = /^\s*(?:&|\*)?(?:vec!\s*|(?:listOf|arrayOf|setOf|mapOf|Arrays\.asList|List\.of|Object\.freeze)(?=\()|new\s+\w+\[\]\s*|(?:\[\d*\]|map\[\w+\])\*?(?:struct\s*(?=\{)|[\w.]+(?=\{)))?/;
const WRAPPED = /^\s*(?:Object\.(?:entries|values|keys)|enumerate|sorted|list|tuple|iter)\s*\(/;

// The cases of the expression that starts at `from`: the literals of each, or null when it is not
// a list written out in this file.
function table(source, from, depth = 0, named = null) {
  const { shape, code } = source;
  const rest = shape.slice(from, from + 400);
  const wrapped = WRAPPED.exec(rest);
  if (wrapped && depth < 3) return table(source, from + wrapped[0].length, depth + 1);
  const name = named ?? /^\s*([A-Za-z_$][\w$]*)(?!\s*[([!]|[{\w$]|\.(?!entries|items|iter|values|as_|(?:forEach|each)\s*[({]))/.exec(rest)?.[1];
  if (name) {
    if (depth >= 3) return null;
    let found = null;
    for (const at of shape.matchAll(new RegExp(`(?<![\\w$.])${name.replaceAll('$', '\\$')}\\s*(?::[^=\\n]{1,200})?(?::=|=(?![=>]))`, 'g'))) {
      if (found === null || at.index < from) found = at.index + at[0].length;
    }
    // `cases.length = 0`: the list is no longer what was written.
    if (new RegExp(`(?<![\\w$.])${name.replaceAll('$', '\\$')}\\s*\\.\\s*(?:length\\s*=(?!=)|(?:splice|pop|shift|fill|copyWithin)\\s*\\()`).test(shape)) return null;
    return found === null ? source.outside?.(name) ?? null : table(source, found, depth + 1);
  }
  let at = from + HEAD.exec(rest)[0].length;
  // Go names the fields of a case before it lists the cases.
  if (/struct\s*$/.test(shape.slice(from, at))) at = (source.close.get(at) ?? shape.length) + 1;
  if (!source.close.has(at)) return null;
  // Object.freeze([ … ]) holds the list itself.
  if (shape[at] === '(' && /freeze\s*$/.test(shape.slice(from, at))) return table(source, at + 1, depth + 1);
  const rows = [];
  for (const [start, end] of parts(source, at)) {
    const text = code.slice(start, end);
    if (/^\s*(?:\.\.\.|\*)/.test(text) || rows.length === MAX_ROWS) return null;
    const key = shape[at] === '{' ? /^\s*([\w$-]+)\s*:/.exec(text)?.[1] : null;
    rows.push([...(key ? [key] : []), ...literalsOf(text)]);
  }
  return rows;
}

// Where the block that a line opens ends, by indentation. `from`: where the head of the block ends, which may be
// lines below: its `):` stands as far out as the `def`.
function dedent(shape, at, from = at) {
  const line = shape.lastIndexOf('\n', at - 1) + 1;
  const width = /^[ \t]*/.exec(shape.slice(line, at + 1))[0].length;
  const next = /\n(?=([ \t]*)\S)/g;
  next.lastIndex = from;
  for (let m; (m = next.exec(shape));) if (m[1].length <= width) return m.index;
  return shape.length;
}

const blockAt = (source, from) => {
  const at = from + /^\s*/.exec(source.shape.slice(from))[0].length;
  if (source.close.has(at)) return [at, source.close.get(at)];
  const eol = source.shape.indexOf('\n', at);
  return [at, eol < 0 ? source.shape.length : eol];
};

// Every stretch of code that runs once for each case, with the cases.
function drivers(source, file) {
  const { shape, code, close, open } = source;
  const out = [];
  const add = (rows, [start, end]) => out.push({ rows, start, end });
  const python = /\.py$/.test(file);
  for (const m of shape.matchAll(/\bfor\s*(?:await\s*)?(\()/g)) {
    const from = m.index + m[0].length - 1;
    const end = close.get(from);
    const word = end && !python ? /\s(?:of|in|:)\s/.exec(shape.slice(from, end)) : null;
    if (word) add(table(source, from + word.index + word[0].length), blockAt(source, end + 1));
  }
  for (const m of shape.matchAll(/\bfor\s+(?!\()[^\n;{]{1,200}?\s(?:in|range)\s+|\bfor\s+\([^()\n]*\)\s+in\s+/g)) {
    const from = m.index + m[0].length;
    let i = from;
    // The list ends where the loop's own block begins; a brace that touches its type is the list.
    while (i < shape.length && !(python ? shape[i] === ':' : shape[i] === '{' && i > from && /\s/.test(shape[i - 1]))) i = (close.get(i) ?? i) + 1;
    if (i < shape.length) add(table(source, from), python ? [i, dedent(shape, m.index + shape.slice(m.index).search(/\S/), i)] : [i, close.get(i) ?? i]);
  }
  for (const m of shape.matchAll(/\.(?:forEach|each|eachWithIndex)\s*(?=[(`{])/g)) {
    const at = m.index + m[0].length;
    if (/^\.each\s*$/.test(m[0]) && shape[at] === '`') {
      const end = shape.indexOf('`', at + 1);
      const lines = code.slice(at + 1, end).split('\n').filter((line) => line.trim());
      add(lines.slice(1).map((line) => literalsOf(line)), blockAt(source, end + 1));
    } else if (/^\.each\s*$/.test(m[0]) && close.has(at) && /^\s*\(/.test(shape.slice(close.get(at) + 1))) {
      add(table(source, at + 1), blockAt(source, close.get(at) + 1));
    } else if (close.has(at)) {
      const before = shape.slice(0, m.index).trimEnd().length - 1;
      const name = /[\w$]+$/.exec(shape.slice(Math.max(0, before - 80), before + 1))?.[0];
      const list = open.has(before) ? open.get(before) : name ? before + 1 - name.length : -1;
      // A case may be passed over inside: then how many run is not known.
      const some = name && !open.has(before) && /\bif\s*\(|(?:&&|\|\||\?)\s*(?:assert|expect)\b|\breturn\s*;/.test(shape.slice(at, close.get(at)));
      if (list >= 0) add(some ? null : table(source, list), [at, close.get(at)]);
    }
  }
  for (const m of shape.matchAll(/@pytest\.mark\.parametrize\s*\(/g)) {
    const at = m.index + m[0].length - 1;
    const args = close.has(at) ? parts(source, at) : [];
    const def = close.has(at) ? /\n[ \t]*(?:async\s+)?(?:def|class)\s/.exec(shape.slice(close.get(at))) : null;
    if (args.length > 1 && def) {
      const start = close.get(at) + def.index + def[0].search(/\S/), brackets = /^(?:async\s+)?(?:def|class)\s+\w+\s*\(/.exec(shape.slice(start));
      add(table(source, args[1][0]), [close.get(at), dedent(shape, start, brackets ? close.get(start + brackets[0].length - 1) : start)]);
    }
  }
  for (const m of code.matchAll(/(?:^[ \t]*(?:#\[case(?:::\w+)?\(|\[(?:InlineData|TestCase|DataRow)\(|@(?:CsvSource|ValueSource)\()[^\n]*\n)+/gm)) {
    const csv = /@(?:Csv|Value)Source\(/.exec(m[0]);
    const list = csv ? shape.indexOf('{', m.index) : -1;
    const rows = csv ? table(source, list)?.map((row) => (/Csv/.test(csv[0]) ? row.flatMap((cell) => cell.split(',').map((part) => part.trim())) : row))
      : m[0].trim().split('\n').map((line) => literalsOf(line));
    const body = shape.indexOf('{', list < 0 ? m.index + m[0].length : close.get(list) ?? shape.length);
    if (rows && close.has(body)) add(rows, [body, close.get(body)]);
  }
  return out;
}

// The cases of a list another file gives a name to.
export const casesNamed = (code, shape, name) => table({ code, shape, ...closers(shape) }, shape.length, 0, name);

// For each position, the rows it runs with: one empty row outside any table, null in a loop whose
// cases are not written out here. `outside(name)`: the cases of a list that is imported.
export function caseReader(code, shape, file, outside) {
  const source = { code, shape, outside, ...closers(shape) };
  const all = drivers(source, file);
  return {
    source,
    rowsAt(position) {
      let rows = [[]];
      for (const driver of all) {
        if (position < driver.start || position >= driver.end) continue;
        if (!driver.rows || rows.length * driver.rows.length > MAX_ROWS) return null;
        rows = rows.flatMap((row) => driver.rows.map((more) => [...row, ...more]));
      }
      return rows;
    },
    // What the innermost table's own block writes beside the assertion.
    sharedAt(position) {
      const inner = all.filter((driver) => position >= driver.start && position < driver.end).sort((a, b) => a.end - a.start - (b.end - b.start))[0];
      return inner ? literalsOf(code.slice(inner.start, inner.end)) : [];
    },
  };
}

// The functions a file defines, with their bodies: `function check(…) {…}`, `const check = (…) => …`,
// `def check(…):`, `func check(…) {…}`.
export function functionsOf({ code, shape, close }, file) {
  const out = new Map();
  for (const m of shape.matchAll(/(?<![\w$.])(?:function\s*\*?\s*|def\s+|func\s+|fun\s+|fn\s+)([\w$]+)\s*(?:<[^>\n]*>)?(\()|(?<![\w$.])(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:function\s*\w*\s*)?(?:(\()|(?=[\w$]+\s*=>))/g)) {
    const name = m[1] ?? m[3];
    const args = m[2] || m[4] ? m.index + m[0].length - 1 : -1;
    let from = args < 0 ? m.index + m[0].length : close.get(args) + 1;
    if (!Number.isFinite(from)) continue;
    let end;
    if (/\.py$/.test(file)) end = dedent(shape, m.index, from);
    else {
      const arrow = /^[^\n{=]*=>\s*/.exec(shape.slice(from));
      if (m[3] && !arrow && !/function/.test(m[0])) continue;
      if (arrow) from += arrow[0].length;
      const brace = arrow ? from : shape.indexOf('{', from);
      if (close.has(brace)) end = close.get(brace);
      else if (arrow) {
        const stop = /;|\n(?!\s*[.?:)])/.exec(shape.slice(from));
        end = stop ? from + stop.index : shape.length;
      } else continue;
    }
    out.set(name, { at: m.index, start: from, end, text: code.slice(from, end) });
  }
  return out;
}

// Every call of `name` outside its own body: its arguments' literals and where it stands.
export function callsOf({ code, shape, close }, name, own) {
  const out = [];
  for (const m of shape.matchAll(new RegExp(`(?<![\\w$.]|(?:function|def|func|fun|fn)\\s+)${name.replaceAll('$', '\\$')}\\s*\\(`, 'g'))) {
    if (own && m.index >= own.at && m.index < own.end) continue;
    const at = m.index + m[0].length - 1;
    if (close.has(at)) out.push({ index: m.index, end: close.get(at) + 1, literals: literalsOf(code.slice(at + 1, close.get(at))) });
  }
  return out;
}
