// What a conversation did, in order, as the PreToolUse hook let it through: files read and written
// with file tools, and shell lines that run tests. The Stop claim check reads it to find the report
// files this conversation wrote, the sources it read, and whether a test ran after the last edit.
// No exit code is ever seen here, so it never says a test passed. One append-only list per
// conversation under the Lazyel home (0600, named by the SHA-256 of the conversation id); a full
// list stops growing. Best effort: a note that cannot be kept changes no decision.

import { appendFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sessionDigest } from './hook-observation.mjs';

export const ACTIVITY_DIR = 'hook-activity';
const LIST_MAX = 1024 * 1024;
const KEEP_MS = 14 * 24 * 60 * 60_000;

const base = (home, conversationId) => {
  const digest = sessionDigest(conversationId);
  return digest ? join(home, ACTIVITY_DIR, digest) : null;
};

function prune(dir, now) {
  for (const name of readdirSync(dir)) {
    try {
      if (now - statSync(join(dir, name)).mtimeMs > KEEP_MS) rmSync(join(dir, name), { force: true });
    } catch {
      // Removed by another hook first.
    }
  }
}

// Rows that would grow the list past LIST_MAX are dropped and a `{"k":"full"}` row is left in their
// place: the Stop check then says the record filled up rather than staying silent.
export function noteActivity(home, conversationId, rows) {
  const at = base(home, conversationId);
  if (!at || !rows.length) return;
  const file = `${at}.jsonl`;
  let size = -1;
  try {
    size = statSync(file).size;
  } catch {
    // First note of this conversation.
  }
  if (size >= LIST_MAX) return;
  const dir = join(home, ACTIVITY_DIR);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (size < 0) prune(dir, Date.now());
  const text = rows.map((row) => `${JSON.stringify(row)}\n`).join('');
  const full = Math.max(size, 0) + Buffer.byteLength(text) >= LIST_MAX;
  appendFileSync(file, full ? `${JSON.stringify({ k: 'full' })}\n` : text, { mode: 0o600 });
}

export function readActivity(home, conversationId) {
  const at = base(home, conversationId);
  if (!at) return [];
  let text;
  try {
    text = readFileSync(`${at}.jsonl`, 'utf8');
  } catch {
    return [];
  }
  const rows = [];
  for (const line of text.split('\n')) {
    try {
      const row = JSON.parse(line);
      if (row && typeof row.k === 'string') rows.push(row);
    } catch {
      // A torn last line from a racing append.
    }
  }
  return rows;
}

// The claim correction is given once per conversation: reserved before it is returned.
export function reserveClaimCorrection(home, conversationId) {
  const at = base(home, conversationId);
  if (!at) return false;
  try {
    mkdirSync(join(home, ACTIVITY_DIR), { recursive: true, mode: 0o700 });
    writeFileSync(`${at}.claims`, '', { mode: 0o600, flag: 'wx' });
    return true;
  } catch {
    return false;
  }
}
