// Value contract: the operator's formula, never the submission, decides each registered value.
// Ported from lean Lazyel 2.0 (lib/judgment-proof.mjs). A proof is a small expression over CSV
// cells named by file, physical line and header field; its result is compared with the scalar at a
// JSON Pointer in an output file.

import { delimitedRecords, object, requireThat, scalar } from './inputs.mjs';

const decoder = new TextDecoder('utf8', { fatal: true });
const own = Object.hasOwn;
const requireProof = (value) => requireThat(value, '원본 셀 또는 값 공식 오류');
const pointer = /^(?:\/(?:[^~/]|~[01])*)+$/u;
const cellID = (file, line, field) => JSON.stringify([file, line, field]);
const isTruth = (x) => x === null || typeof x === 'boolean';
const checked = (value, predicate) => {
  requireProof(predicate(value));
  return value;
};
const LIMIT = 96;

function integer(value) {
  if (typeof value === 'string' && /^-?(?:0|[1-9]\d*)$/u.test(value)) value = Number(value);
  return checked(value, Number.isSafeInteger);
}

function cells(sources) {
  const cache = new Map();
  return (file, line, field) => {
    if (!cache.has(file)) {
      const rows = delimitedRecords(decoder.decode(sources[file]));
      const header = rows.next().value?.fields;
      requireProof(header && new Set(header).size === header.length && header.every(Boolean));
      const fields = new Map(header.map((name, i) => [name, i]));
      const byLine = new Map();
      // Blank records at the end (an editor's trailing empty lines) are not rows; one in the middle is.
      let blank = null;
      for (const row of rows) {
        if (header.length > 1 && row.fields?.length === 1 && row.fields[0] === '') {
          blank ??= row.line;
          continue;
        }
        requireThat(blank === null && row.fields?.length === header.length, `원본 CSV 행 폭 오류 (${file} 줄 ${blank ?? row.line})`);
        byLine.set(row.line, row.fields);
      }
      cache.set(file, { fields, byLine });
    }
    const { fields, byLine } = cache.get(file);
    requireProof(fields.has(field) && byLine.has(line));
    return byLine.get(line)[fields.get(field)];
  };
}

const ARITY = {
  cell: 3, eq: 2, lt: 2, lte: 2, gte: 2, not: 1, label: 1, choose: 3,
  all: null, any: null, one: null, count: null, sum: null,
};

function collect(expr, sources, refs, depth = 0) {
  requireProof(depth <= 12);
  if (scalar(expr)) {
    requireProof(typeof expr !== 'number' || Number.isSafeInteger(expr));
    return;
  }
  requireProof(Array.isArray(expr) && expr.length >= 2 && expr.length <= LIMIT);
  const op = expr[0];
  requireProof(typeof op === 'string' && own(ARITY, op) && (ARITY[op] === null || expr.length === ARITY[op] + 1));
  if (op === 'cell') {
    const [, file, line, field] = expr;
    requireProof(typeof file === 'string' && file.endsWith('.csv') && own(sources, file)
      && Number.isSafeInteger(line) && line > 1 && typeof field === 'string' && field.length > 0);
    refs.set(cellID(file, line, field), { file, line, field });
    return;
  }
  for (let i = 1; i < expr.length; i++) collect(expr[i], sources, refs, depth + 1);
}

function run(expr, readCell) {
  if (!Array.isArray(expr)) return expr;
  const [op, ...children] = expr;
  if (op === 'cell') return readCell(...children);
  const values = children.map((child) => run(child, readCell));
  const [a, b, c] = values;
  switch (op) {
    case 'eq':
      return a === b;
    case 'lt': case 'lte': case 'gte':
      if (a === null || b === null) return null;
      return op === 'lt' ? integer(a) < integer(b) : op === 'lte' ? integer(a) <= integer(b) : integer(a) >= integer(b);
    case 'all': case 'any': case 'one': case 'count': {
      requireProof(values.every(isTruth));
      let yes = 0;
      let unknown = 0;
      for (const v of values) {
        if (v === true) yes++;
        else if (v === null) unknown++;
      }
      if (op === 'all') return yes + unknown < values.length ? false : unknown ? null : true;
      if (op === 'any') return yes ? true : unknown ? null : false;
      if (op === 'one') return yes > 1 ? false : unknown ? null : yes === 1;
      return unknown ? null : yes;
    }
    case 'not': case 'label':
      requireProof(isTruth(a));
      return op === 'label' ? (a === null ? 'unknown' : a ? 'yes' : 'no') : a === null ? null : !a;
    case 'choose':
      requireProof(isTruth(a));
      return a === null ? null : a ? b : c;
    case 'sum':
      return values.includes(null) ? null : values.reduce((total, n) => integer(total + integer(n)), 0);
  }
}

export const jsonOutput = file => /\.json$/iu.test(file);

export function compileProof({ proof, outputs, sources }) {
  requireProof(object(proof) && Object.keys(proof).length > 0);
  const program = new Map();
  let total = 0;
  for (const [file, fields] of Object.entries(proof)) {
    requireProof(outputs.includes(file) && jsonOutput(file) && object(fields) && Object.keys(fields).length > 0);
    const compiled = new Map();
    for (const [path, expression] of Object.entries(fields)) {
      requireProof(++total <= LIMIT && path.length <= 384 && pointer.test(path));
      // A scalar cannot also be the parent of another pointer. Escaped
      // slashes (~1) are part of a token, never a boundary.
      for (let end = path.indexOf('/', 1); end >= 0; end = path.indexOf('/', end + 1)) {
        requireProof(!Object.hasOwn(fields, path.slice(0, end)));
      }
      const refs = new Map();
      collect(expression, sources, refs);
      requireProof(refs.size > 0 && refs.size <= LIMIT);
      compiled.set(path, { expression, refs: [...refs.values()] });
    }
    program.set(file, compiled);
  }
  for (const file of outputs) if (jsonOutput(file)) requireProof(program.has(file));
  return program;
}

export function proofTargets(program, sources, partial = false) {
  const readCell = cells(sources);
  const targets = new Map();
  for (const [file, programFields] of program) {
    const evaluated = new Map();
    for (const [path, { expression, refs }] of programFields) {
      if (partial && refs.some(ref => !own(sources, ref.file))) {
        evaluated.set(path, { refs, issue:'source_unavailable' });
        continue;
      }
      try { evaluated.set(path, { value: run(expression, readCell), refs }); }
      catch (error) {
        if (!partial) throw error;
        evaluated.set(path, {refs, issue:error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA' ? 'source_unavailable' : 'formula_unavailable'});
      }
    }
    targets.set(file, evaluated);
  }
  return targets;
}

export function atPointer(output, path) {
  let value = output;
  for (const token of path.slice(1).split('/')) {
    const key = token.replace(/~[01]/gu, (part) => (part === '~1' ? '/' : '~'));
    if (value === null || typeof value !== 'object' || !own(value, key)) return undefined;
    if (Array.isArray(value) && !/^(?:0|[1-9]\d*)$/u.test(key)) return undefined;
    value = value[key];
  }
  return value;
}

export function compareValues(targets, output) {
  const fields = [];
  for (const [file, paths] of targets) {
    for (const [path, { value, refs, issue }] of paths) {
      const actual = atPointer(output[file], path);
      fields.push({
        file,
        pointer: path,
        ...(issue && {issue}),
        status: issue || !scalar(actual) ? '검사 안 함' : actual === value ? '확인' : '불일치',
        refs,
      });
    }
  }
  return fields;
}
