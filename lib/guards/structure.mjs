// Structure lint for written Markdown and JSON: an unclosed code fence, a table row with the wrong
// number of cells, an empty link text, an empty heading, a JSON file that does not parse. Mechanical,
// no guessing at what a field means. From the markdown_structure_guard and json_schema_guard of
// LAZYANTIGRAVITY, lazyargon and lazyneon (parse and empty only; their field-name rules misfire).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runGit } from '../run.mjs';
import { DIFF, TEST_DATA, atBase, isTestFile } from './tests-audit.mjs';

// Backticks that close again on the same line (```` ```npm test``` ````) are a code span, not a fence.
const FENCE_RE = /^ {0,3}(`{3,}(?!.*`)|~{3,})/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const MAX_HITS = 20;
// What a reader cannot get past: a JSON file that does not parse, a fence that swallows the rest
// of the page. The report does not close as 확인됨 over one; the other rules are listed.
export const BROKEN_STRUCTURE = new Set(['fence-unclosed', 'json-broken', 'json-empty']);

// Both the per-file and the report limit feed the closing verdict.
function limitHits(hits) {
  if (hits.length > MAX_HITS) hits.sort((a, b) => Number(BROKEN_STRUCTURE.has(b.rule)) - Number(BROKEN_STRUCTURE.has(a.rule)));
  return hits.slice(0, MAX_HITS);
}

function cells(row) {
  const bare = row.replace(/`[^`]*`/g, 'x').replace(/\\\|/g, 'x').trim().replace(/^\|/, '').replace(/\|$/, '');
  return bare.split('|').length;
}

export function lintMarkdown(text) {
  const hits = [];
  const lines = String(text ?? '').split(/\r?\n/);
  let fence = null;
  let table = null;
  lines.forEach((line, index) => {
    const n = index + 1;
    const marker = FENCE_RE.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence.char && marker.length >= fence.len && !line.trim().slice(marker.length).trim()) fence = null;
      return;
    }
    if (marker) {
      fence = { char: marker[0], len: marker.length, line: n };
      table = null;
      return;
    }
    if (/^#{1,6}\s*#*\s*$/.test(line)) hits.push({ line: n, rule: 'heading-empty', detail: '빈 제목' });
    for (const match of line.replace(/`[^`]*`/g, '').matchAll(/(^|[^!\\])\[\s*\]\(([^)]*)\)/g)) {
      hits.push({ line: n, rule: 'link-empty', detail: `글자 없는 링크 (${match[2].slice(0, 40)})` });
    }
    const isRow = /^\s*\|.*\|\s*$/.test(line);
    if (table && isRow) {
      const count = cells(line);
      if (count !== table.width) hits.push({ line: n, rule: 'table-cells', detail: `칸 ${count}개, 머리 ${table.width}개` });
    } else if (isRow && TABLE_SEP_RE.test(lines[index + 1] ?? '') && !TABLE_SEP_RE.test(line)) {
      table = { width: cells(line) };
    } else if (!isRow) {
      table = null;
    }
  });
  if (fence) hits.push({ line: fence.line, rule: 'fence-unclosed', detail: '닫히지 않은 코드 울타리' });
  return limitHits(hits);
}

// Settings files whose own readers take comments and trailing commas.
const JSONC_FILE = /(?:^|[\\/])(?:[tj]sconfig(?:\.[\w.-]+)?|\.?devcontainer|\.eslintrc|tslint|turbo|deno|api-extractor|\.vscode[\\/][^\\/]+)\.json$/i;
const JSONC_TOKENS = /"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const plainJson = (text) => text.replace(JSONC_TOKENS, (token) => (token[0] === '"' ? token : ' '))
  .replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g, (token) => (token === ',' ? '' : token));

export function lintJson(text, file = '') {
  const body = String(text ?? '').replace(/^\uFEFF/, '');
  if (!body.trim()) return [{ line: 1, rule: 'json-empty', detail: '빈 JSON 파일' }];
  try {
    JSON.parse(JSONC_FILE.test(file) ? plainJson(body) : body);
    return [];
  } catch (error) {
    return [{ line: 1, rule: 'json-broken', detail: String(error.message).slice(0, 100) }];
  }
}

export function lintStructure(text, file) {
  if (/\.json$/i.test(file)) return lintJson(text, file);
  if (/\.(md|markdown)$/i.test(file)) return lintMarkdown(text);
  return [];
}

// Markdown and JSON files the run changed since it opened (tracked diff plus untracked), each with
// its structure findings. Not a git repository, or no base: nothing to say. A file that was already
// broken that way at the base was not broken by the run, and test data may be broken on purpose.
export function changedDocStructure(workspace, base, touched = null) {
  if (!base) return [];
  const diff = runGit(workspace, [...DIFF, '--name-only', '-z', '--diff-filter=AMR', base, '--']);
  const untracked = runGit(workspace, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (!diff.ok || !untracked.ok) return [];
  const files = [...new Set([...diff.stdout.split('\0'), ...untracked.stdout.split('\0')])]
    .filter((file) => file && /\.(md|markdown|json)$/i.test(file) && !file.startsWith('.lazyel/'));
  const out = [];
  for (const file of files) {
    if (touched && !touched.has(file)) continue;
    const path = join(workspace, file);
    if (!existsSync(path)) continue;
    let text;
    try {
      text = readFileSync(path, 'utf8');
    } catch {
      continue;
    }
    if (/\.json$/i.test(file) && (isTestFile(file) || TEST_DATA.test(file))) continue;
    let hits = lintStructure(text, file);
    if (hits.some((hit) => BROKEN_STRUCTURE.has(hit.rule))) {
      const old = atBase(workspace, base, file);
      const before = new Set(old === null ? [] : lintStructure(old, file).map((hit) => hit.rule));
      hits = hits.filter((hit) => !BROKEN_STRUCTURE.has(hit.rule) || !before.has(hit.rule));
    }
    for (const hit of hits) out.push({ file, ...hit });
  }
  return limitHits(out);
}
