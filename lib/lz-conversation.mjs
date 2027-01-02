// Whether a person has typed `/lz` in this conversation (`/lz undo` alone does not count). Where nobody has, the guards speak up about two things only: a delete
// that nothing brings back, and something that goes out. Decided for a conversation, not for a turn: once typed, it holds
// to its end, also after it is taken up again and in the agents it starts.
//
// The host gives every hook the latest words of the person (`lastUserInput`), so the line itself is seen as it comes, and
// a note keeps it. Without a note the host's own record of the conversation is read, once. Where neither can be read the
// answer is no: what stays asked about then is what cannot be made good again, and a question more about everything else
// is the nuisance this is for. A host that does not say what the person typed at all could never be told `/lz`: there
// the guards stay as careful as they were.
import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { sessionDigest } from './hook-observation.mjs';

const TYPED = /^\s*(?:<USER_REQUEST>\s*)?\/(?:lz(?:-[a-z]+)*|ulw)(?=[\s<]|$)/;
// Going back is no work given with /lz: whoever only takes a command back is not asked about more from then on.
const ONLY_UNDO = /^\s*(?:<USER_REQUEST>\s*)?\/lz\s+undo(?:\s+(?:--show\s+[^\n<]+|--\S+|\d[\w-]*))*\s*(?:<\/USER_REQUEST>|$)/;
export const typedLz = (text) => typeof text === 'string' && TYPED.test(text) && !ONLY_UNDO.test(text);
const RECORD_MAX = 16 * 1024 * 1024;

const noteFile = (home, id) => join(home, 'hook-sessions', `${sessionDigest(id)}.lz`);
const noted = (home, id) => { try { return readFileSync(noteFile(home, id), 'utf8'); } catch { return ''; } };
function note(home, id, word) {
  try {
    mkdirSync(join(home, 'hook-sessions'), { recursive: true, mode: 0o700 });
    writeFileSync(noteFile(home, id), word, { mode: 0o600 });
  } catch { /* the record is read again the next time */ }
}
// What the host wrote down of the conversation so far; a very long one is read from its beginning.
function inRecord(file) {
  let fd;
  try {
    fd = openSync(file, 'r');
    const bytes = Buffer.alloc(Math.min(fstatSync(fd).size, RECORD_MAX));
    const size = readSync(fd, bytes, 0, bytes.length, 0);
    for (const line of bytes.toString('utf8', 0, size).split('\n')) {
      if (!line.includes('"USER_INPUT"')) continue;
      try { const row = JSON.parse(line); if (row.type === 'USER_INPUT' && typedLz(row.content)) return true; } catch { /* cut off */ }
    }
  } catch { /* not there */ } finally { if (fd !== undefined) closeSync(fd); }
  return false;
}

export function isLz(input, home) {
  const { lastUserInput: said, conversationId: own, rootConversationId: root, transcriptPath } = input ?? {};
  if (typeof said !== 'string') return true;
  const ids = [...new Set([root, own])].filter((id) => sessionDigest(id));
  if (typedLz(said)) { if (ids.length) note(home, own ?? root, 'on'); return true; }
  const notes = ids.map((id) => noted(home, id));
  if (notes.includes('on')) return true;
  for (const [i, id] of ids.entries()) {
    if (notes[i] === 'off') continue;
    const file = typeof transcriptPath === 'string' ? transcriptPath.replace(/^~(?=[\\/])/, () => homedir()).replaceAll(own ?? id, id) : '';
    const found = file !== '' && inRecord(file);
    note(home, id, found ? 'on' : 'off');
    if (found) return true;
  }
  return false;
}
