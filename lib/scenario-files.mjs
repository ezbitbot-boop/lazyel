import { closeSync, constants, fstatSync, lstatSync, openSync, opendirSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { factKey } from './guards/semantic-facts.mjs';
import { localUrl } from './scenario-browser.mjs';
import { sha256, UsageError } from './util.mjs';

const prefix = '.lazyel/scenarios/';
const maxFiles = 32, maxSteps = 64, maxClicks = 16;
const hex = value => typeof value === 'string' && value.length === 64 && /^[0-9a-f]+$/.test(value);
const utf8 = new TextDecoder('utf-8', { fatal: true });
const invalid = () => { throw new UsageError('scenario: invalid or unsafe scenario input'); };
const canonical = path => realpathSync.native(path);
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

function uniqueName(name, seen) {
  // Exclude separators, hidden files, Windows device names and compatibility spellings.
  if (typeof name !== 'string' || Buffer.byteLength(name) > 192 || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]*\.md$/u.test(name) ||
      name.normalize('NFKC') !== name.normalize('NFC') || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) invalid();
  const key = name.normalize('NFC').toUpperCase();
  if (seen.has(key)) invalid();
  seen.add(key);
}

const ownerOnly = stat => process.platform === 'win32' || (stat.uid === process.getuid() && !(stat.mode & 0o022));
const same = (a, b) => a.dev === b.dev && a.ino === b.ino && a.ctimeNs === b.ctimeNs;
function readBytes(path, max, trusted = false) {
  if (canonical(path) !== path) invalid();
  const before = lstatSync(path, { bigint: true });
  if (!before.isFile() || before.nlink !== 1n || before.size > max) invalid();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd, { bigint: true });
    if (!same(before, st) || (trusted && !ownerOnly(fstatSync(fd)))) invalid();
    const bytes = Buffer.alloc(Number(st.size));
    for (let pos = 0; pos < bytes.length;) {
      const n = readSync(fd, bytes, pos, bytes.length - pos, pos);
      if (n === 0) invalid();
      pos += n;
    }
    if (!same(st, lstatSync(path, { bigint: true })) || canonical(path) !== path) invalid();
    return bytes;
  } finally { closeSync(fd); }
}

function block(lines, steps) {
  let i = 0;
  const start = steps.length;
  const take = (key, empty = false) => {
    const line = lines[i++];
    if (!line?.startsWith(key + ' ')) invalid();
    const value = line.slice(key.length + 1);
    if ((!empty && !value.trim()) || value.length > 4096) invalid();
    return value;
  };
  while (i < lines.length) {
    if (!lines[i].trim()) { i++; continue; }
    if (steps.length >= maxSteps) invalid();
    if (lines[i].startsWith('run ')) {
      const command = take('run');
      if (lines[i]?.startsWith('expect-fact ')) {
        const expected = take('expect-fact');
        if (!factKey(expected)) invalid();
        steps.push({ type: 'cli', command, expected, semantic: true });
      } else steps.push({ type: 'cli', command, expected: take('expect', true) });
    } else {
      const url = take('url'), clicks = [];
      if (!localUrl(url)) invalid();
      while (lines[i]?.startsWith('click ')) {
        if (clicks.length >= maxClicks) invalid();
        clicks.push(take('click'));
      }
      steps.push({ type: 'web', url, clicks, expected: take('text') });
    }
  }
  if (steps.length === start) invalid();
}

function parse(bytes) {
  const text = utf8.decode(bytes).replaceAll('\r\n', '\n');
  if (/[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029]/u.test(text)) invalid();
  const steps = [];
  let fence = '', body = null;
  for (const line of text.split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!fence) {
      if (!mark) continue;
      const info = mark[2].trim();
      if (/^scenario\b/i.test(info) && info !== 'scenario') invalid();
      fence = mark[1];
      if (info === 'scenario') body = [];
    } else if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) {
      if (body) block(body, steps);
      body = null; fence = '';
    } else if (body) body.push(line);
  }
  if (body || !steps.length) invalid();
  return steps;
}

export function scenarioFiles(workspace) {
  try {
    let path = canonical(workspace);
    for (const part of ['.lazyel', 'scenarios']) {
      path = join(path, part);
      const stat = lstatSync(path, { throwIfNoEntry: false });
      if (!stat) return [];
      if (!stat.isDirectory() || canonical(path) !== path) invalid();
    }
    const before = lstatSync(path, { bigint: true }), seen = new Set(), files = [];
    const dir = opendirSync(path);
    try {
      for (let entry; (entry = dir.readSync());) {
        const name = entry.name;
        if (!/\.md[ .]*$/i.test(name.normalize('NFKC'))) continue;
        if (files.length >= maxFiles) invalid();
        uniqueName(name, seen);
        const bytes = readBytes(join(path, name), 64 * 1024);
        files.push({ file: prefix + name, digest: sha256(bytes), steps: parse(bytes) });
      }
    } finally { dir.closeSync(); }
    if (!same(before, lstatSync(path, { bigint: true })) || canonical(path) !== path) invalid();
    return files.sort((a, b) => compare(a.file, b.file));
  } catch { invalid(); }
}

export function scenarioPin(workspace, files) {
  try {
    if (!Array.isArray(files) || files.length > maxFiles) invalid();
    const seen = new Set(), pairs = [];
    for (const { file, digest } of files) {
      if (!file.startsWith(prefix) || !hex(digest)) invalid();
      uniqueName(file.slice(prefix.length), seen);
      pairs.push([file, digest]);
    }
    pairs.sort(([a], [b]) => compare(a, b));
    return sha256(JSON.stringify(['lazyel-scenarios-v1', canonical(workspace), pairs]));
  } catch { invalid(); }
}

// Read only an independently maintained owner file. Never create, repair or update approval state.
export function approvedScenarios(home, workspace, pin) {
  return approvedHomePin(home,workspace,pin,'scenario-approvals.json');
}

export function approvedHomePin(home,workspace,pin,name) {
  if (!['scenario-approvals.json','distill-approvals.json'].includes(name)) return false;
  try {
    if (!hex(pin)) return false;
    const root = canonical(workspace), trusted = resolve(home), rel = relative(root, trusted);
    if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)) return false;
    if (canonical(trusted) !== trusted || !ownerOnly(lstatSync(trusted)) || !lstatSync(trusted).isDirectory()) return false;
    const doc = JSON.parse(utf8.decode(readBytes(join(trusted, name), 256 * 1024, true)));
    return Object.keys(doc).length === 1 && Array.isArray(doc.approvals) &&
      doc.approvals.every(a => a && Object.keys(a).length === 2 && typeof a.workspace === 'string' && hex(a.pin)) &&
      doc.approvals.some(a => a.workspace === root && a.pin === pin);
  } catch { return false; }
}
