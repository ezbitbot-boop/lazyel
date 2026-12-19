// The files a conversation wrote with file tools (write_to_file, replace_file_content, …). A shell
// line that later runs one of them runs code the hook never saw as a command, so it is shown to a
// person. One append-only list per conversation under the Lazyel home, which no session writes.
// The raw conversation id is never stored: the file is named by its SHA-256.

import { appendFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { sessionDigest } from './hook-observation.mjs';

export const WRITES_DIR = 'hook-writes';
// Past this a list is not read to the end: every run counts as running a written file.
const LIST_MAX = 2 * 1024 * 1024;
const KEEP_MS = 14 * 24 * 60 * 60_000;

const listFile = (home, conversationId) => join(home, WRITES_DIR, `${sessionDigest(conversationId) ?? 'none'}.jsonl`);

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

// Paths are recorded as given and as settled; the reader compares both.
export function recordWrites(home, conversationId, paths) {
  const dir = join(home, WRITES_DIR);
  const file = listFile(home, conversationId);
  const known = writtenFiles(home, conversationId);
  const fresh = [...new Set(paths)].filter((path) => typeof path === 'string' && path && !known.files.has(path));
  if (!fresh.length) return;
  let created = false;
  try {
    statSync(file);
  } catch {
    created = true;
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (created) prune(dir, Date.now());
  appendFileSync(file, fresh.map((path) => `${JSON.stringify(path)}\n`).join(''), { mode: 0o600 });
}

// `all` when the list is too long to read: then every file counts as written.
export function writtenFiles(home, conversationId) {
  let text;
  try {
    const file = listFile(home, conversationId);
    if (statSync(file).size > LIST_MAX) return { all: true, files: new Set() };
    text = readFileSync(file, 'utf8');
  } catch {
    return { all: false, files: new Set() };
  }
  const files = new Set();
  for (const row of text.split('\n')) {
    try {
      const path = JSON.parse(row);
      if (typeof path === 'string') files.add(path);
    } catch {
      // A torn last line from a racing append holds no path.
    }
  }
  return { all: false, files };
}
