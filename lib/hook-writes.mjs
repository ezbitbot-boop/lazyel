// The files a conversation wrote with file tools (write_to_file, replace_file_content, …). A shell
// line that later runs one of them runs code the hook never saw as a command, so it is shown to a
// person. One append-only list per conversation under the Lazyel home, which no session writes.
// The raw conversation id is never stored: the file is named by its SHA-256.
// A path alone is beaten by a rename (`mv o.sh p.sh`), a copy or a link, so each shell line also
// notes what every listed file is at that moment: its device and inode, and the SHA-256 of its
// bytes. A file run later is matched by any of the three.

import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { sessionDigest } from './hook-observation.mjs';

export const WRITES_DIR = 'hook-writes';
// Past this a list is not read to the end: every run counts as running a written file.
const LIST_MAX = 2 * 1024 * 1024;
const KEEP_MS = 14 * 24 * 60 * 60_000;
// A file larger than this is known by its inode alone; one line hashes at most HASH_TOTAL bytes.
export const HASH_MAX = 4 * 1024 * 1024;
const HASH_TOTAL = 32 * 1024 * 1024;

const listFile = (home, conversationId) => join(home, WRITES_DIR, `${sessionDigest(conversationId) ?? 'none'}.jsonl`);
// Which file is at `path`, or null. Read whole: NTFS numbers its files past 2^53, where neighbours round to one number.
export function inodeOf(path) {
  try {
    const { dev, ino } = statSync(path, { bigint: true });
    return `${dev}:${ino}`;
  } catch {
    return null;
  }
}
export const digestOf = (bytes) => createHash('sha256').update(bytes).digest('hex');

function prune(dir, now) {
  for (const name of readdirSync(dir)) {
    const file = join(dir, name);
    try {
      if (now - statSync(file).mtimeMs > KEEP_MS) rmSync(file, { force: true });
    } catch {
      // A list another hook removed first is gone either way.
    }
  }
}

function append(home, conversationId, rows) {
  if (!rows.length) return;
  const dir = join(home, WRITES_DIR);
  const file = listFile(home, conversationId);
  let created = false;
  try {
    statSync(file);
  } catch {
    created = true;
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (created) prune(dir, Date.now());
  appendFileSync(file, rows.map((row) => `${JSON.stringify(row)}\n`).join(''), { mode: 0o600 });
}

// Paths are recorded as given and as settled; the reader compares both.
export function recordWrites(home, conversationId, paths) {
  const known = writtenFiles(home, conversationId);
  append(home, conversationId, [...new Set(paths)].filter((path) => typeof path === 'string' && path && !known.files.has(path)));
}

// What settleWrites found, kept for the lines after this one.
export function recordIdentities(home, conversationId, rows) {
  append(home, conversationId, rows.filter((row) => row && typeof row.path === 'string'));
}

// `all` when the list is too long to read: then every file counts as written. `inodes` and
// `hashes` are what the listed files were when a shell line last looked; `seen` is when, per path.
export function writtenFiles(home, conversationId) {
  const out = { all: false, files: new Set(), inodes: new Set(), hashes: new Set(), seen: new Map() };
  let text;
  try {
    const file = listFile(home, conversationId);
    if (statSync(file).size > LIST_MAX) return { ...out, all: true };
    text = readFileSync(file, 'utf8');
  } catch {
    return out;
  }
  for (const row of text.split('\n')) {
    let item;
    try {
      item = JSON.parse(row);
    } catch {
      // A torn last line from a racing append holds no path.
      continue;
    }
    if (typeof item === 'string') out.files.add(item);
    else if (item && typeof item.path === 'string') {
      if (typeof item.inode === 'string') out.inodes.add(item.inode);
      if (typeof item.sha === 'string') out.hashes.add(item.sha);
      if (typeof item.stamp === 'string') out.seen.set(item.path, item.stamp);
    }
  }
  return out;
}

// What each listed file is now, added to `written` in place. Returns the rows that are new since
// the last look, for recordIdentities. A file that is gone keeps what was noted before.
export function settleWrites(written) {
  const rows = [];
  const hashed = new Map();
  let budget = HASH_TOTAL;
  for (const path of written.files) {
    let stat;
    try {
      stat = statSync(path);
    } catch {
      continue;
    }
    const inode = stat.isFile() ? inodeOf(path) : null;
    if (inode === null) continue;
    written.inodes.add(inode);
    const stamp = `${inode}:${stat.size}:${stat.mtimeMs}`;
    if (written.seen.get(path) === stamp) continue;
    let sha = hashed.get(stamp) ?? null;
    if (sha === null && stat.size > 0 && stat.size <= HASH_MAX && stat.size <= budget) {
      try {
        sha = digestOf(readFileSync(path));
        budget -= stat.size;
        hashed.set(stamp, sha);
      } catch {
        // Unreadable now: its inode still names it.
      }
    }
    if (sha) written.hashes.add(sha);
    written.seen.set(path, stamp);
    rows.push({ path, inode, stamp, ...(sha ? { sha } : {}) });
  }
  return rows;
}
