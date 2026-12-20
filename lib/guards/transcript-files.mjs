// Compare names only. Neither an answer nor a transcript authorizes opening a path.
import { posix, win32 } from 'node:path';
import { sourceIdentity } from './claim-checks.mjs';
import { claimedEdits } from './artifacts.mjs';
import { positiveClaim } from './claims.mjs';
import { hasKnownExtension, isVisualDocument } from '../filekind.mjs';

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
  const base = posix.basename(path);
  for (const key of [path, base]) {
    const seen = index.get(key) ?? {};
    seen[status] ??= step;
    if (key === base) (seen.paths ??= new Set()).add(path);
    index.set(key, seen);
  }
}

function fileResult(files, index, name, before) {
  const key = /[\\/]/.test(name) ? fileKey(files, name) : files.paths === win32 ? name.toLowerCase() : name;
  const result = index.get(key);
  if (result?.DONE < before) return 'done';
  if (!files.paths.isAbsolute(name) && !result && /[\\/]/.test(name)) {
    const relative = files.paths.relative(files.workspace, key).replaceAll('\\', '/');
    const suffix = `/${relative}`;
    const candidates = index.get(posix.basename(key))?.paths;
    let failed = false;
    for (const path of candidates ?? []) {
      if (!path.endsWith(suffix)) continue;
      const seen = index.get(path);
      if (seen.DONE < before) return 'done';
      if (seen.ERROR < before) failed = true;
    }
    if (failed) return 'error';
  }
  return result?.ERROR < before ? 'error' : 'absent';
}

// Mark plain filenames as spans for the same adjacent-verb check used by --did.
// Keep inline commands, URLs, version numbers and ordinary words out of the list.
const FILE = /^(?:[A-Za-z]:)?[\p{L}\d_@.\\/ +()-]+\.[a-z][a-z0-9]{0,11}$|^(?:Dockerfile|Makefile|Gemfile|\.gitignore|\.env)$/iu;
const PROJECT_FILE = /^(?:Dockerfile|Makefile|Gemfile|\.gitignore|\.env)$|\.(?:css|scss|less|svg|vue|svelte|toml|ini|yml|yaml|lock|conf|cfg|gradle|mdx|rst|dart|scala|ex|exs|r|jl|ipynb)$/i;
const FRAMEWORK = /^(?:node|next|nuxt|vue|react|express|angular|three|nest|ember|backbone|electron|d3)\.js$/i;
const SPANS = /`[^`\n]+`|https?:\/\/\S+|(?<![\p{L}\d_./\\-])((?:[A-Za-z]:)?[\p{L}\d_@.\\/+-]{1,512}\.[a-z][a-z0-9]{0,11}|Dockerfile|Makefile|Gemfile|\.gitignore|\.env)(?![\w/-]|\.[a-z])/giu;
const DESCRIBES = /보인다|보입니다|보였|보임|나온다|나옵니다|나왔|나옴|(?:적혀|쓰여|담겨)\s*있(?:다|습니다|음|었)|\b(?:shows?|depicts?|contains?|visible|pictured|reads?)\b/giu;
const MEDIA_READER = /^(?:pdftotext|pdfinfo|pdftoppm|mutool|exiftool|ffprobe|ffmpeg|identify|magick|sips)\b/i;

function describesFile(part, match) {
  const after = part.slice(match.index + match[0].length).trimStart();
  const before = part.slice(0, match.index);
  if (/\b(?:visible|pictured) in\s*$/i.test(before)) return positiveClaim(before, DESCRIBES);
  if (/^(?:이|가)?\s*(?:보인다|보입니다|나온다|나옵니다)|^shows? on\b/i.test(after)) return false;
  return /^(?:에|속|은|는|이|가|을|를|:|shows?\b|depicts?\b|contains?\b|reads?\b)/i.test(after)
    && positiveClaim(after, DESCRIBES);
}

// A completed command can edit without a write tool. A possible target is
// reason to abstain, not a receipt that its contents actually changed.
const INDIRECT_EDIT = /^(?:(?:npm|pnpm|yarn|pip\d*) (?:i|install|uninstall|add|remove|update|upgrade|dedupe|bump)\b|(?:npx )?prettier\b.*(?:--write|-w)\b|sed\b.*(?:-i|--in-place)\b)/i;
export function observeShell(files, commands, step, exitCode) {
  for (const command of commands) {
    if (INDIRECT_EDIT.test(command)) files.possibleEdit ??= step;
    const reader = MEDIA_READER.test(command);
    for (const match of command.matchAll(SPANS)) {
      if (!match[1]) continue;
      const path = fileKey(files, match[1]);
      if (!reader) observeFile(files.edits, path, 'DONE', step);
      else if (isVisualDocument(path)) observeFile(files.reads, path, exitCode === 0 ? 'DONE' : 'ERROR', step);
    }
  }
}

export function fileFindings(line, files, before = Infinity) {
  const marked = line.replace(SPANS, (span, file) => file && !FRAMEWORK.test(file) ? `\`${file}\`` : span);
  const out = [];
  for (const name of claimedEdits(marked)) {
    if (!FILE.test(name) || (/\s/.test(name) && !/[\\/]/.test(name))) continue;
    if (!hasKnownExtension(name) && !PROJECT_FILE.test(name)) continue;
    const status = fileResult(files, files.edits, name, before);
    if (status === 'done' || files.possibleEdit < before) continue;
    out.push(status === 'error'
      ? { kind: 'edit-claim', rule: 'edit-tool-error', note: '도구 오류' }
      : { kind: 'edit-claim', rule: 'edit-not-observed', note: '성공 기록 없음' });
    break;
  }
  for (const part of marked.split(/[;。]|[.!?]\s+|,\s+/)) {
    for (const match of part.matchAll(/`([^`\n]{1,512})`/g)) {
      const name = match[1];
      if (!FILE.test(name) || !isVisualDocument(name) || !describesFile(part, match)) continue;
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
