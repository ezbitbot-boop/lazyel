// Compare names only. Neither an answer nor a transcript authorizes opening a path.
import { posix, win32 } from 'node:path';
import { sourceIdentity } from './claim-checks.mjs';
import { claimedEdits } from './artifacts.mjs';
import { positiveClaim } from './claims.mjs';
import { isVisualDocument } from '../filekind.mjs';

export function fileHistory(workspace) {
  return { workspace: workspace ?? '/', paths: sourceIdentity(workspace).windows ? win32 : posix, edits: new Map(), reads: new Map() };
}

export function fileKey(files, name) {
  return sourceIdentity(files.paths.resolve(files.workspace, name)).name;
}

// Keep the first success and error so checking an earlier report needs no
// copies of the file list. A later error does not undo an earlier edit.
export function observeFile(index, path, status, step) {
  if (status !== 'DONE' && status !== 'ERROR') return;
  for (const key of [path, posix.basename(path)]) {
    const seen = index.get(key) ?? {};
    seen[status] ??= step;
    index.set(key, seen);
  }
}

function fileResult(files, index, name, before) {
  const key = /[\\/]/.test(name) ? fileKey(files, name) : files.paths === win32 ? name.toLowerCase() : name;
  const result = index.get(key);
  if (result?.DONE < before) return 'done';
  return result?.ERROR < before ? 'error' : 'absent';
}

// Mark plain filenames as spans for the same adjacent-verb check used by --did.
// Keep inline commands, URLs, version numbers and ordinary words out of the list.
const FILE = /^(?:[A-Za-z]:)?[\p{L}\d_@.\\/ +()-]+\.[a-z][a-z0-9]{0,11}$|^(?:Dockerfile|Makefile|Gemfile|\.gitignore|\.env)$/iu;
const SPANS = /`[^`\n]+`|https?:\/\/\S+|(?<![\p{L}\d_./\\-])((?:[A-Za-z]:)?[\p{L}\d_@.\\/+-]{1,512}\.[a-z][a-z0-9]{0,11}|Dockerfile|Makefile|Gemfile|\.gitignore|\.env)(?![\w/-]|\.[a-z])/giu;
const DESCRIBES = /보인다|보입니다|보였|보임|나온다|나옵니다|나왔|나옴|(?:적혀|쓰여|표시되어|담겨)\s*(?:있(?:다|습니다|음)|있었)|표시(?:된다|됩니다|됨)|\b(?:shows?|depicts?|contains?|visible|pictured|reads?)\b/giu;

export function fileFindings(line, files, before = Infinity) {
  const marked = line.replace(SPANS, (span, file) => file ? `\`${file}\`` : span);
  const out = [];
  for (const name of claimedEdits(marked)) {
    if (!FILE.test(name) || (/\s/.test(name) && !/[\\/]/.test(name))) continue;
    const status = fileResult(files, files.edits, name, before);
    if (status === 'done') continue;
    out.push(status === 'error'
      ? { kind: 'edit-claim', rule: 'edit-tool-error', note: '도구 오류' }
      : { kind: 'edit-claim', rule: 'edit-not-observed', note: '성공 기록 없음' });
    break;
  }
  for (const part of marked.split(/[;。]|[.!?]\s+|,\s+/)) {
    if (!positiveClaim(part, DESCRIBES)) continue;
    for (const [, name] of part.matchAll(/`([^`\n]{1,512})`/g)) {
      if (!FILE.test(name) || !isVisualDocument(name)) continue;
      const status = fileResult(files, files.reads, name, before);
      if (status === 'done') continue;
      out.push(status === 'error'
        ? { kind: 'media-claim', rule: 'media-open-error', note: '열기 오류' }
        : { kind: 'media-claim', rule: 'media-not-opened', note: '열기 기록 없음' });
      return out;
    }
  }
  return out;
}
