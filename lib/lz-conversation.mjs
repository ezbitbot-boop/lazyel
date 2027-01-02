// Whether a person has typed `/lz` in this conversation (`/lz undo` alone does not count). Where nobody has, the guards speak up about two things only: a delete
// that nothing brings back, and something that goes out. Decided for a conversation, not for a turn: once typed, it holds
// to its end, also after it is taken up again and in the agents it starts.
//
// The host gives every hook the latest words of the person (`lastUserInput`), so the line itself is seen as it comes, and
// a note keeps it. Without a note the host's own record of the conversation is read until the first user turn arrives. Where neither can be read the
// answer is no: what stays asked about then is what cannot be made good again, and a question more about everything else
// is the nuisance this is for. A host that does not say what the person typed at all could never be told `/lz`: there
// the guards stay as careful as they were.
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { sessionDigest } from './hook-observation.mjs';

const TYPED = /^\s*(?:<USER_REQUEST>\s*)?\/(?:lz(?:-[a-z]+)*|ulw)(?=[\s<]|$)/;
// Going back is no work given with /lz: whoever only takes a command back is not asked about more from then on.
const ONLY_UNDO = /^\s*(?:<USER_REQUEST>\s*)?\/lz\s+undo(?:\s+(?:(?:last\s+)?--show(?:\s+|=)[^\n<]+|--\S+|\d[\w-]*))*\s*(?:<\/USER_REQUEST>|$)/;
export const undoLast = (text) => /^\s*(?:<USER_REQUEST>\s*)?(?:\/lz[ \t]+undo[ \t]+last|방금[ \t]*부탁(?:하기|한)?[ \t]*전으로[ \t]*되돌려(?:[ \t]*(?:줘|주세요))?[.!]?)\s*(?:<\/USER_REQUEST>|$)/u.test(text);
export const onlyUndo = (text) => ONLY_UNDO.test(text) || undoLast(text);
export const typedLz = (text) => typeof text === 'string' && TYPED.test(text) && !onlyUndo(text);
// The host may append metadata after the complete request. Extra user text is never a note request.
const NOTE = /^(?:\/lz[ \t]+note|이어가기 쪽지 만들어)$/u;
export function noteRequest(text) {
  if (typeof text !== 'string') return;
  const raw = text.trim();
  const words = /^<USER_REQUEST>([^<]*)<\/USER_REQUEST>(?:\s*<ADDITIONAL_METADATA>[\s\S]*<\/ADDITIONAL_METADATA>)?$/.exec(raw)?.[1].trim() ?? raw;
  if (NOTE.test(words)) return words;
}
export const onlyUndoOrNote = text => onlyUndo(text) || Boolean(noteRequest(text));
export const readsNote = (request, workspace) => request.startsWith('/') && existsSync(join(workspace, '.lazyel', 'note.md'));
export const NOTE_FIELDS = ['목표', '정한 것', '해 본 것', '바뀐 파일', '남은 일', '다음에 칠 명령'];
const RECORD_MAX = 16 * 1024 * 1024;

const noteFile = (home, id) => join(home, 'hook-sessions', `${sessionDigest(id)}.lz`);
const noted = (home, id) => { try { return readFileSync(noteFile(home, id), 'utf8'); } catch { return ''; } };
function note(home, id, word) {
  try {
    mkdirSync(join(home, 'hook-sessions'), { recursive: true, mode: 0o700 });
    writeFileSync(noteFile(home, id), word, { mode: 0o600 });
  } catch { /* the record is read again the next time */ }
}
// Only a complete user turn can settle a negative. The file or its first line may still be on the way.
function inRecord(file, previous) {
  let fd;
  let pending = 'off', seen = false;
  try {
    fd = openSync(file, 'r');
    const { dev, ino, size: length, mtimeMs } = fstatSync(fd);
    // Do not rescan a large preamble on every tool call while the host is still catching up.
    const version = `waiting:${dev}:${ino}:${length}:${mtimeMs}`;
    if (previous === version) return previous;
    const bytes = Buffer.alloc(Math.min(length, RECORD_MAX));
    const size = readSync(fd, bytes, 0, bytes.length, 0);
    if (size === bytes.length) pending = version;
    for (const line of bytes.toString('utf8', 0, size).split('\n')) {
      if (!line.includes('"USER_INPUT"')) continue;
      try {
        const row = JSON.parse(line);
        if (row.type !== 'USER_INPUT' || typeof row.content !== 'string' || !row.content.trim()) continue;
        if (typedLz(row.content)) return 'on';
        seen = true;
      } catch { /* cut off */ }
    }
  } catch { /* not there */ } finally { if (fd !== undefined) closeSync(fd); }
  return seen ? 'plain' : pending;
}

export function isLz(input, home) {
  const { lastUserInput: said, conversationId: own, rootConversationId: root, transcriptPath } = input ?? {};
  if (typeof said !== 'string') return true;
  const ids = [...new Set([root, own])].filter((id) => sessionDigest(id));
  if (typedLz(said)) { if (ids.length) note(home, own ?? root, 'on'); return true; }
  const notes = ids.map((id) => noted(home, id));
  if (notes.includes('on')) return true;
  for (const [i, id] of ids.entries()) {
    if (notes[i] === 'plain') continue;
    const file = typeof transcriptPath === 'string' ? transcriptPath.replace(/^~(?=[\\/])/, () => homedir()).replaceAll(own ?? id, id) : '';
    const state = file ? inRecord(file, notes[i]) : 'off';
    if (notes[i] !== state) note(home, id, state);
    if (state === 'on') return true;
  }
  return false;
}
