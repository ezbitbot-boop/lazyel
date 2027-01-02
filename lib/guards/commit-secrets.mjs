import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readlinkSync, readSync } from 'node:fs';
import { extname, join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { withoutUnseen } from '../mask/detect.mjs';
import { readLocalGit, sameAs } from '../unsaved.mjs';
import { oneLine, sha256 } from '../util.mjs';
import { redactSecrets } from './redact.mjs';
import { DIFF, isTestFile, TEST_DATA } from './tests-audit.mjs';

const PATCH = ['-c', 'core.quotePath=false', ...DIFF, '--no-relative', '-U0', '--inter-hunk-context=0', '--ignore-submodules=all'];
const BUDGET_MS = 3000, MAX_SPOTS = 8, MAX_TEXT = 32 * 1024 * 1024;
// Only unambiguous binary formats. In particular .ts, .svg, .json and lockfiles are text.
// Exclude them before Git inflates a blob or the worktree reader opens a file.
const BINARY = 'png jpg jpeg gif webp bmp tif tiff ico heic heif avif mp4 m4v mov avi mkv webm wmv mpg mpeg 3gp flv zip 7z rar gz tgz bz2 xz zst tar'.split(' ');
const OMIT = BINARY.map(ext => ':(exclude,icase,glob)**/*.' + ext);
const binary = file => BINARY.includes(extname(file).slice(1).toLowerCase());
const EXAMPLE = /(?:^|\/)\.env(?:\.[^/]+)?\.(?:example|sample|template)$/i;
const PLACEHOLDER = /^(?:(?:change|replace)[-_]?me|(?:dummy|fake|example|sample|mock|test|placeholder)(?:[-_][a-z]+)*\d*|\$\w+->.*)$/i;
const TEST_VALUE = /^(?:fixture(?:[-_][a-z]+)*|p[a@]ssw[o0]rd)[\d!?.]*$|(?:^|[_-])([a-z0-9])\1{9,}$/i;
// Only the empty label or key header itself, never punctuation in a password.
const TEST_FRAGMENT = /^(?:gh[pousr]_|github_pat_|[A-Z_]*(?:PASSWORD|SECRET|TOKEN|KEY)[:=])$|^-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----["']\s*[,+]/;

function breaks(text) {
  let count = 0;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) count++;
  return count;
}

// The mask replaces a whole private key at once. Keep its line breaks for the next finding.
function scan(file, first, text, spots) {
  if (!text || EXAMPLE.test(file)) return;
  // All secret rules need a word. Numeric tables often have only a header.
  if (text.length > 65536 && !/[a-zA-Z\u0080-\uffff]/.test(text)) return;
  let test;
  const plain = withoutUnseen(text).replace(/data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/gi, 'image');
  const masked = redactSecrets(plain, { put(value) {
    test ??= isTestFile(file) || TEST_DATA.test(file);
    const sample = PLACEHOLDER.test(value) || test && (TEST_VALUE.test(value) || TEST_FRAGMENT.test(value));
    return (sample ? '' : '\0') + '[가림]' + '\n'.repeat(breaks(value));
  } });
  if (!masked.count) return;
  const name = oneLine(redactSecrets(file).text.replace(/[\u0080-\u009f\u202a-\u202e\u2066-\u2069]/g, ''), 240);
  let line = first;
  for (const before of masked.text.split('\0').slice(0, -1)) {
    line += breaks(before);
    spots.add(name + ':' + line);
    if (spots.size > MAX_SPOTS) throw new Error();
  }
}

function scanPatch(patch, include, inspect) {
  let file, line;
  // Decode one contiguous run of added lines at a time. Building a chain of
  // millions of little substrings for a CSV can cost more than scanning it.
  const next = /\n(?!\+)/g;
  for (let at = 0, end; at < patch.length; at = end) {
    end = patch.indexOf('\n', at) + 1 || patch.length;
    if (line !== undefined && patch[at] === '+') {
      next.lastIndex = at;
      end = next.test(patch) ? next.lastIndex : patch.length;
      if (file) inspect(file, line, patch.slice(at + 1, end).replaceAll('\n+', '\n'));
    } else if (patch.startsWith('diff --git ', at)) {
      file = null;
      line = undefined;
    } else if (patch.startsWith('+++ ', at)) {
      const name = patch.slice(at + 4, end).replace(/\t?\r?\n$/, '');
      const path = name.startsWith('"') ? JSON.parse(name) : name;
      if (path.startsWith('b/') && include(path.slice(2))) file = path.slice(2);
    } else if (patch.startsWith('@@ ', at)) {
      line = Number(/^@@ -\d+(?:,\d+)? \+(\d+)/.exec(patch.slice(at, end))[1]);
    }
  }
}

const VALUE = /^--(?:message|file|author|date|fixup|squash|reuse-message|reedit-message|cleanup|template|trailer|pathspec-from-file)$/;
function options(args, add) {
  const paths = [], flags = new Set();
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (word === '--') { paths.push(...args.slice(i + 1)); break; }
    if (!word.startsWith('-')) { paths.push(word); continue; }
    if (word.startsWith('--')) {
      flags.add(word.split('=', 1)[0]);
      if (word.startsWith('--fixup=reword:') || word === '--fixup' && args[i + 1]?.startsWith('reword:')) flags.add('--only');
      if (VALUE.test(word)) i++;
      continue;
    }
    for (let j = 1; j < word.length; j++) {
      const flag = word[j];
      flags.add('-' + flag);
      if (!add && 'mFCctS'.includes(flag)) {
        if (flag !== 'S' && j + 1 === word.length) i++;
        break;
      }
    }
  }
  const has = (...names) => names.some(name => flags.has(name));
  return { paths, has };
}

// When adding new files to a small project, one cached diff also covers all
// tracked text if its bytes still match the index. No config or filters needed.
function matchesIndex(root, blobs) {
  if (blobs.size > 128) return false;
  let left = 2 * 1024 * 1024;
  for (const [file, hash] of blobs) {
    if (binary(file)) continue;
    const path = join(root, file), stat = lstatSync(path, { throwIfNoEntry: false });
    if (!hash || !stat?.isFile() || (left -= stat.size) < 0 || sameAs(path, stat, hash) !== 'bytes') return false;
  }
  return true;
}

// Preview the index that will be committed. Never run add, write a temporary index or run a clean filter.
function preview({ root, dir, args }, adds, git, inspect, selectedTree) {
  const { paths, has } = options(args, false);
  // These status formats imply --dry-run. A message-only amend also leaves the index alone.
  if (has('--dry-run', '--help', '-h', '--short', '--long', '--porcelain', '-z', '--null')) return false;
  if (has('--pathspec-from-file')) throw new Error();
  if (!paths.length && has('-o', '--only')) return false;
  // No directory was supplied. A real commit or upload needs a check even when we cannot locate its index.
  if (!root) throw new Error();
  const only = paths.length && !has('-i', '--include');
  const tracked = new Map(), loose = new Set(), intended = new Set();
  let all = has('-a', '--all'), listedAll = false;
  const select = (cwd, names, others, force, cached = true) => {
    if (!cached && !others) return;
    const list = git(cwd, ['ls-files', '--full-name', '-t', '-z', ...(cached ? ['--cached', '--stage'] : []), ...(others ? ['--others'] : []),
      ...(force ? [] : ['--exclude-standard']), '--', ...names]);
    for (const item of list.split('\0')) {
      if (!item) continue;
      if (item.startsWith('? ')) { others.add(item.slice(2)); continue; }
      const tab = item.indexOf('\t');
      if (tab < 0) throw new Error();
      const file = item.slice(tab + 1);
      tracked.set(file, /^H 100(?:644|755) ([0-9a-f]+) 0\t/.exec(item)?.[1]);
    }
  };
  for (const add of adds) {
    const { paths: names, has: flag } = options(add.args, true);
    if (flag('--dry-run', '-n')) continue;
    // -N records the name alone. A later -a or explicit path takes its current contents.
    const intent = flag('--intent-to-add', '-N');
    if (intent && !all && !paths.length && add === adds.at(-1)) continue;
    if (flag('--pathspec-from-file')) throw new Error();
    const update = flag('-u', '--update');
    if (!names.length && !update && !flag('-A', '--all')) continue;
    // At the root, add . replaces every tracked entry. Avoid listing and diffing the old index.
    const full = !intent && !only && (!names.length || add.dir === root && names.length === 1 && names[0] === '.');
    all ||= full;
    const others = update ? null : intent ? intended : loose;
    // In an empty index the list of untracked files is the entire first commit.
    select(names.length ? add.dir : root, names, others, flag('-f', '--force'), full || !all && !only && !intent);
    listedAll ||= full;
  }
  if (paths.length) {
    const selected = new Set();
    select(dir, paths, intended.size || only && loose.size ? selected : null, true);
    if (only) for (const file of loose) if (!selected.has(file)) loose.delete(file);
    for (const file of intended) if (selected.has(file)) loose.add(file);
  } else if (all) for (const file of intended) loose.add(file);
  selectedTree({ root, all, only, tracked, loose });
  const unchanged = listedAll && tracked.size && matchesIndex(root, tracked);
  if (unchanged || !all && !only) {
    scanPatch(git(root, [...PATCH, '--cached', '--', ...OMIT]), file => unchanged || !tracked.has(file), inspect);
  }
  if (!unchanged && (tracked.size || all && !listedAll)) {
    const disable = git(root, ['config', '--name-only', '--list', '-z']).split('\0')
      .filter(key => /^filter\..*\.(?:clean|process|required)$/i.test(key))
      .flatMap(key => ['-c', key + '=']);
    const files = !all && tracked.size <= 100 ? [...tracked.keys()].map(name => ':(literal)' + name) : [];
    let patch;
    try {
      patch = git(root, [...disable, ...PATCH, 'HEAD', '--', ...files, ...OMIT]);
    } catch (error) {
      // Only an unborn branch needs the separate HEAD lookup and full working files.
      if (git(root, ['rev-parse', '--revs-only', 'HEAD']).trim()) throw error;
      if (all && !listedAll) select(root, [], null, false);
      for (const name of tracked.keys()) loose.add(name);
    }
    if (patch) scanPatch(patch, file => all || tracked.has(file), inspect);
  }
  let tooLarge = false;
  for (const file of loose) {
    if (binary(file)) continue;
    const path = join(root, file);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat?.isFile()) continue;
    if (stat.size > MAX_TEXT) { tooLarge = true; continue; }
    const text = readFileSync(path, 'utf8');
    if (!text.slice(0, 8000).includes('\0')) inspect(file, 1, text);
  }
  if (tooLarge) throw new Error();
  return !only;
}

// Only on a partial scan. Index entries give paths, modes and blob IDs without
// modifying the repository (write-tree would do so). A pending add or -a also
// needs the actual working bytes. Never equate two previews on timestamps alone.
function treeKey({ root, all, only, tracked, loose }, until) {
  const entries = readLocalGit(root, ['ls-files', '--stage', '-z'], until - Date.now());
  if (entries === null || entries.includes('\ufffd')) return;
  const files = new Set([...tracked.keys(), ...loose]), tree = new Map();
  const algorithm = /^\d+ [a-f0-9]{64} /.test(entries) ? 'sha256' : 'sha1';
  const hash = createHash('sha256').update(root + '\0');
  if (only) {
    const head = readLocalGit(root, ['rev-parse', '--revs-only', 'HEAD^{tree}'], until - Date.now());
    if (head === null) return;
    hash.update(head);
  }
  for (const item of entries.split('\0')) {
    if (!item) continue;
    const tab = item.indexOf('\t'), name = item.slice(tab + 1);
    if (tab < 0 || !item.startsWith(' 0', tab - 2)) return;
    if (all) files.add(name);
    else if (!only && !files.has(name)) tree.set(name, item.slice(0, tab - 2));
  }
  const buffer = Buffer.allocUnsafe(256 * 1024);
  for (const name of files) {
    if (Date.now() >= until) return;
    const path = join(root, name), stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) continue;
    if (stat.isSymbolicLink()) {
      const target = readlinkSync(path, { encoding: 'buffer' });
      tree.set(name, '120000 ' + createHash(algorithm).update(`blob ${target.length}\0`).update(target).digest('hex'));
      continue;
    }
    if (!stat.isFile()) return;
    if (binary(name)) {
      // These bytes are deliberately out of scope. Invalidate the preview if
      // the skipped file is replaced or touched, without opening the media.
      tree.set(name, [stat.mode, stat.ino, stat.size, stat.ctimeMs, stat.mtimeMs]);
      continue;
    }
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const content = createHash(algorithm).update(`blob ${stat.size}\0`);
      for (let n; (n = readSync(fd, buffer)) > 0;) {
        if (Date.now() >= until) return;
        content.update(buffer.subarray(0, n));
      }
      const end = fstatSync(fd);
      if (end.ino !== stat.ino || end.ctimeMs !== stat.ctimeMs || end.size !== stat.size) return;
      tree.set(name, (stat.mode & 0o100 ? '100755 ' : '100644 ') + content.digest('hex'));
    } finally { closeSync(fd); }
  }
  for (const name of [...tree.keys()].sort()) hash.update(JSON.stringify([name, tree.get(name)]));
  return hash.digest('hex');
}

export function commitSecrets(calls) {
  const until = Date.now() + BUDGET_MS, spots = new Set(), pending = new Map(), checked = new Set();
  const git = (dir, args) => {
    const out = readLocalGit(dir, args, until - Date.now());
    if (out === null) throw new Error();
    return out;
  };
  const inspect = (file, line, text) => scan(file, line, text, spots);
  const selections = [];
  let planned;
  const look = () => {
    planned = [...calls];
    for (const call of planned) {
      const { root, sub } = call;
      if (!root && call.dir) continue; // A known directory outside a Git checkout.
      const adds = pending.get(root) ?? [];
      if (sub === 'add') { adds.push(call); pending.set(root, adds); continue; }
      if (sub === 'gh' && checked.has(root) && !adds.length) continue;
      if (preview(call, adds, git, inspect, tree => selections.push(tree))) {
        checked.add(root);
        pending.delete(root);
      }
    }
  };
  try {
    runInNewContext('look()', { look }, { timeout: BUDGET_MS });
    return { spots: [...spots], incomplete: false };
  } catch {
    const result = { spots: [...spots].slice(0, MAX_SPOTS), incomplete: true };
    // If the selection itself was interrupted, or a later commit was never
    // reached, there is no reliable identity for the whole line.
    if (!spots.size && selections.length && selections.length === planned.filter(call => call.sub !== 'add').length) {
      try {
        const deadline = Date.now() + 1000;
        const keys = selections.map(tree => treeKey(tree, deadline));
        if (keys.every(Boolean)) result.tree = sha256(keys.join('\n'));
      } catch { /* Unknown content must ask again. */ }
    }
    return result;
  }
}
