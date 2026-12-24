// The files a `find … -delete` or `find … -exec rm` would take, worked out by reading its expression over the
// disk. Read-only. An expression with a test this does not know is not guessed at.

import { lstatSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';

const DAY = 86_400_000, MINUTE = 60_000;
const UNITS = { c: 1, w: 2, b: 512, k: 1024, M: 1024 ** 2, G: 1024 ** 3 };
const KINDS = { f: 'isFile', d: 'isDirectory', l: 'isSymbolicLink' };
// Tests with no say in what is picked.
const IDLE = /^-(?:print|print0|ls|true|depth|d|xdev|mount|noleaf|warn|nowarn|ignore_readdir_race)$/;

// `words`: the expression; in it `-delete` stands for itself, and `{ takes: 'file' | 'tree' | 'none' }` for an
// `-exec` that deletes what it is given. `path` is the folder searched, `as` how the line names it. Folders for
// which `skip` holds are not entered. Returns `{ files, folders }`, what was found by the time `late` says
// stop, or null for an expression this does not read.
export function findFiles({ path, as, words }, { skip = () => false, late = () => false, now = Date.now() } = {}) {
  const bounds = { min: 0, max: Infinity }, files = [], folders = [];
  let picks;
  try { picks = read(words, bounds, now); } catch (error) { if (error instanceof Unread) return null; throw error; }
  // `-delete` looks at what is inside first, so nothing is pruned.
  const prunes = !words.includes('-delete') && !words.includes('-depth');
  const stack = [{ place: path, shown: as, depth: 0 }];
  while (stack.length && !late()) {
    const at = stack.pop();
    try { at.stat = lstatSync(at.place); } catch { continue; }
    at.take = (whole) => {
      if (!at.stat.isDirectory()) { if (at.stat.isFile() && at.stat.size) files.push(at.place); } else if (whole) { folders.push(at.place); at.gone = true; }
    };
    if (at.depth >= bounds.min) picks(at);
    if (!at.stat.isDirectory() || at.gone || (prunes && at.pruned) || at.depth >= bounds.max || skip(at.place)) continue;
    let names;
    try { names = readdirSync(at.place); } catch { continue; }
    for (const name of names) stack.push({ place: join(at.place, name), shown: `${at.shown.replace(/\/+$/, '')}/${name}`, depth: at.depth + 1 });
  }
  return { files, folders };
}

class Unread extends Error {}
const unread = () => { throw new Unread(); };

// The expression as a function of one place.
function read(words, bounds, now) {
  let i = 0;
  const value = () => (typeof words[i] === 'string' ? words[i++] : unread());
  // `+7`, `-5`, `3`: more, less, just as many.
  const amount = (text) => {
    const [, sign, digits] = /^([+-]?)(\d+)$/.exec(text) ?? unread(), n = Number(digits);
    return (it) => (sign === '+' ? it > n : sign === '-' ? it < n : it === n);
  };
  const any = () => {
    const parts = [all()];
    while (words[i] === '-o' || words[i] === '-or') { i += 1; parts.push(all()); }
    return (at) => parts.some((part) => part(at));
  };
  const all = () => {
    const parts = [];
    while (i < words.length && !['-o', '-or', ')'].includes(words[i])) {
      if (parts.length && (words[i] === '-a' || words[i] === '-and')) i += 1;
      parts.push(one());
    }
    return parts.length ? (at) => parts.every((part) => part(at)) : unread();
  };
  const one = () => {
    const word = words[i++];
    if (word?.takes) return (at) => { if (word.takes !== 'none') at.take(word.takes === 'tree'); return true; };
    if (word === '!' || word === '-not') { const inner = one(); return (at) => !inner(at); }
    if (word === '(') { const inner = any(); return words[i++] === ')' ? inner : unread(); }
    if (word === '-delete') return (at) => { at.take(false); return true; };
    if (word === '-prune') return (at) => (at.pruned = true);
    if (word === '-false') return () => false;
    if (IDLE.test(word ?? '')) return () => true;
    if (word === '-maxdepth' || word === '-mindepth') {
      const n = Number(/^\d+$/.exec(value())?.[0] ?? unread());
      bounds[word.slice(1, 4)] = n;
      return () => true;
    }
    if (/^-i?name$/.test(word)) { const like = pattern(value(), word[1] === 'i'); return (at) => like.test(basename(at.shown) || at.shown); }
    if (/^-i?(?:path|wholename)$/.test(word)) { const like = pattern(value(), word[1] === 'i'); return (at) => like.test(at.shown); }
    if (word === '-type') {
      const kinds = value().split(',').map((kind) => KINDS[kind] ?? unread());
      return (at) => kinds.some((kind) => at.stat[kind]());
    }
    if (word === '-empty') return (at) => (at.stat.isDirectory() ? !entries(at.place) : at.stat.isFile() && at.stat.size === 0);
    if (word === '-size') {
      const [, number, unit = 'b'] = /^([+-]?\d+)([cwbkMG]?)$/.exec(value())?.map((part) => part || undefined) ?? unread(), fits = amount(number);
      return (at) => fits(Math.ceil(at.stat.size / UNITS[unit]));
    }
    if (word === '-mtime' || word === '-mmin') {
      const fits = amount(value()), step = word === '-mtime' ? DAY : MINUTE;
      return (at) => fits(Math.floor((now - at.stat.mtimeMs) / step));
    }
    return unread();
  };
  const picks = any();
  return i === words.length ? picks : unread();
}

const entries = (dir) => { try { return readdirSync(dir).length; } catch { return 1; } };

// A pattern of find: `*` takes a leading dot and a `/` as well. Matched without going back more than one `*`,
// so that a pattern of many costs no more than its length times the name's.
function pattern(text, folded) {
  const parts = [];
  for (let k = 0; k < text.length; k += 1) {
    const ch = text[k], end = ch === '[' ? text.indexOf(']', k + 2) : -1;
    if (ch === '*') parts.push('*');
    else if (ch === '?') parts.push(/[^]/u);
    else if (end !== -1) {
      try { parts.push(new RegExp(`^[${text.slice(k + 1, end).replace(/^!/, '^').replace(/[\\[]/g, '\\$&')}]$`, folded ? 'iu' : 'u')); } catch { unread(); }
      k = end;
    } else {
      const point = String.fromCodePoint(text.codePointAt(ch === '\\' && k + 1 < text.length ? (k += 1) : k)), plain = folded ? point.toLowerCase() : point;
      k += point.length - 1;
      parts.push({ test: (one) => (folded ? one.toLowerCase() : one) === plain });
    }
  }
  return { test: (name) => {
    const letters = [...name];
    let i = 0, k = 0, star = -1, from = 0;
    while (i < letters.length) {
      if (parts[k] === '*') { star = k; from = i; k += 1; } else if (k < parts.length && parts[k].test(letters[i])) { i += 1; k += 1; } else if (star !== -1) { k = star + 1; from += 1; i = from; } else return false;
    }
    while (parts[k] === '*') k += 1;
    return k === parts.length;
  } };
}
