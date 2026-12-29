// Value contract: careful readers for the contract, the originals and the submitted outputs.
// Ported from lean Lazyel 2.0 (lib/inputs.mjs, dev.12 2a64551). Files are read once through a
// no-follow descriptor and compared with the stat taken before and after, so a file swapped or
// rewritten during a check is caught instead of read half old, half new.

import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

export const requireThat = (okay, reason) => {
  if (!okay) throw new Error(reason);
};
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const object = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
export const scalar = (x) => x === null || ['boolean', 'string', 'number'].includes(typeof x);
const decoder = new TextDecoder('utf-8', { fatal: true });

function decimal(token) {
  const [mantissa, exponent = '0'] = token.toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const digits = (whole + fraction).replace(/^-?0*/u, '');
  if (!digits) return '0';
  let end = digits.length;
  while (digits[end - 1] === '0') end--;
  return `${digits.slice(0, end)}e${Number(exponent) - fraction.length + digits.length - end}`;
}

// JSON.parse silently drops duplicate keys and rounds some numbers. A contract may have neither; a
// submission's inexact number becomes a non-scalar placeholder, so it is never compared as equal
// while the registered values beside it stay intact.
export function parseJSON(text, submission = false) {
  const value = JSON.parse(text);
  const objects = [];
  const imprecise = [];
  for (const match of text.matchAll(/"(?:[^"\\]|\\.)*"(?:\s*:)?|[{}]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/gu)) {
    const [token] = match;
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1));
      const keys = objects.at(-1);
      requireThat(!keys.has(key), '중복 JSON 키');
      keys.add(key);
    } else if (!token.startsWith('"')) {
      const number = Number(token);
      const precise = Number.isFinite(number) && (!Number.isInteger(number) || Number.isSafeInteger(number))
        && decimal(token) === decimal(String(number));
      if (!precise) {
        requireThat(submission, 'JSON 숫자 정밀도 손실');
        imprecise.push([match.index, match.index + token.length]);
      }
    }
  }
  if (!imprecise.length) return value;
  const chunks = [];
  let start = 0;
  for (const [from, to] of imprecise) {
    chunks.push(text.slice(start, from), '{}');
    start = to;
  }
  return JSON.parse(chunks.join('') + text.slice(start));
}

export const json = (bytes, submission = false) => parseJSON(decoder.decode(bytes), submission);

// The contract and the receipts live outside the work folder, through every link, so the session
// that writes the outputs cannot also edit what they are checked against.
export function outside(root, path, { planned = false } = {}) {
  const external = (p) => {
    const r = relative(root, p);
    return isAbsolute(r) || r === '..' || r.startsWith(`..${sep}`);
  };
  let parent = path;
  if (planned) {
    parent = resolve(path);
    while (dirname(parent) !== parent && !lstatSync(parent, {throwIfNoEntry:false})) parent = dirname(parent);
  }
  const actual = planned ? resolve(realpathSync.native(parent), relative(parent, resolve(path))) : realpathSync.native(path);
  requireThat(external(resolve(path)) && external(actual), '계약·확인 기록은 작업 폴더 밖에 두세요');
  return actual;
}

const same = (a, b) => b?.isFile() && b.nlink === a.nlink && a.dev === b.dev && a.ino === b.ino
  && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;

// One regular file, no links followed, at most `maxLinks` names. `stable()` says whether it is still
// the same file with the same bytes.
export function snapshot(path, limit = 16 * 1024 ** 2, maxLinks = 1n) {
  const stat = () => lstatSync(path, { bigint: true, throwIfNoEntry: false });
  const start = stat();
  if (!start) return null;
  requireThat(start.isFile() && start.nlink > 0n && start.nlink <= maxLinks && start.size <= limit, '독립된 일반 파일 필요');
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stable = () => same(start, stat());
    requireThat(same(start, fstatSync(fd, { bigint: true })), '검사 전 파일 변경');
    const bytes = Buffer.allocUnsafe(Number(start.size));
    for (let offset = 0; offset < bytes.length;) {
      const n = readSync(fd, bytes, offset, bytes.length - offset);
      requireThat(n > 0, '검사 중 읽기 중단');
      offset += n;
    }
    requireThat(stable(), '검사 중 파일 변경');
    return { bytes, stable };
  } finally {
    closeSync(fd);
  }
}

// Logical CSV records keep the physical line a quoted multi-line field starts on, because a
// contract names cells by that line.
export function* delimitedRecords(input) {
  let line = 1;
  let pos = 0;
  while (pos < input.length) {
    const start = pos;
    const at = line;
    const fields = [];
    let bad = false;
    for (;;) {
      let cell;
      if (input[pos] === '"') {
        const begin = ++pos;
        while (pos < input.length) {
          if (input[pos] === '"') {
            if (input[pos + 1] !== '"') break;
            pos++;
          } else if (input[pos] === '\n' || (input[pos] === '\r' && input[pos + 1] !== '\n')) line++;
          pos++;
        }
        cell = input.slice(begin, pos).replaceAll('""', '"');
        if (pos === input.length) bad = true;
        else pos++;
      } else {
        const begin = pos;
        while (pos < input.length && !',\n\r'.includes(input[pos])) pos++;
        cell = input.slice(begin, pos);
        if (cell.includes('"')) bad = true;
      }
      if (fields.length < 1024) fields.push(cell);
      else bad = true;
      if (pos === input.length) break;
      if (input[pos] === ',') {
        pos++;
        continue;
      }
      if (input[pos] !== '\n' && input[pos] !== '\r') {
        bad = true;
        while (pos < input.length && !['\n', '\r'].includes(input[pos])) pos++;
      }
      if (input[pos] === '\r' && input[pos + 1] === '\n') pos++;
      pos++;
      line++;
      break;
    }
    if (pos - start > 1024 ** 2) bad = true;
    yield { line: at, fields: bad ? undefined : fields };
  }
}
