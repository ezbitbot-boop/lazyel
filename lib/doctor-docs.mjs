// Doctor checks on the copy's own documents: relative links that lead nowhere, repository paths a
// skill or rule names that are not there, a skill description YAML would misread, and a version
// that README or CHANGELOG states differently from package.json. From the doctors of lazyargon and
// lazyneon, lazyagentic's test_integrity and LAZYANTIGRAVITY's check-skill-links.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Diagnostics are part of the cross-platform contract. Keep paths in their
// repository form even when Node uses Windows separators for filesystem paths.
const repoPath = (root, file) => relative(root, file).replaceAll('\\', '/');

// Shipped prose. Bench corpora and fixtures are task material, not the copy's documents.
const DOC_DIRS = ['docs', 'skills', 'rules', 'contract'];
const DOC_FILES = ['README.md', 'CHANGELOG.md', 'bench/METHODS.md', 'bench/README.md'];
const REPO_DIRS = ['bin', 'lib', 'scripts', 'config', 'skills', 'rules', 'docs', 'contract', 'fixtures', 'bench', 'assets'];

function readDoc(root,file,out) {
  try { return readFileSync(file, 'utf8'); }
  catch (error) { out.push(`${repoPath(root,file)}: 읽기 실패 (${error.code})`); return ''; }
}

function markdownIn(root, problems) {
  const out = DOC_FILES.map((file) => join(root, file)).filter((file) => existsSync(file));
  const visit = (dir) => {
    if (!existsSync(dir)) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes:true }); }
    catch (error) { problems.push(`${repoPath(root,dir)}: ${error.code}`); return; }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() && entry.name.endsWith('.md')) out.push(path);
    }
  };
  for (const dir of DOC_DIRS) visit(join(root, dir));
  return out;
}

const prose = (text) => text.replace(/^ {0,3}(`{3,}|~{3,})[\s\S]*?^ {0,3}\1/gm, '').replace(/`[^`\n]*`/g, '');

// `%zz` is not an escape: a target that cannot be decoded names no file, which is a broken link,
// not a reason for the doctor to stop. URL parsing would turn `\` into `/` and find a file
// the link does not name, so it stays the character it is.
function linkPath(target, base) {
  try {
    return fileURLToPath(new URL(target.replaceAll('\\', '%5C'), base));
  } catch {
    return null;
  }
}

// The destination ends at > or the first unquoted space. A title can use
// either quote style or parentheses, and never contributes to the path.
const INLINE_LINK = /\]\([ \t]*(?:<([^<>\r\n]*)>|([^)\s]+))(?:\s+(?:"[^"]*"|'[^']*'|\([^()\r\n]*\)))?[ \t]*\)/g;

export function brokenLinks(root, errors = null) {
  const out = [];
  const unreadable = errors ?? out;
  for (const file of markdownIn(root,unreadable)) {
    const base = pathToFileURL(file);
    for (const match of prose(readDoc(root,file,unreadable)).matchAll(INLINE_LINK)) {
      const destination = match[1] ?? match[2];
      const target = destination.split('#')[0];
      if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('/')) continue;
      const path = linkPath(target, base);
      if (path === null || !existsSync(path)) out.push(`${repoPath(root, file)} → ${destination}`);
    }
  }
  return out;
}

export function missingSkillRefs(root) {
  const out = [];
  const files = markdownIn(root,out).filter((file) => /^(skills|rules)\//.test(repoPath(root, file)));
  const dirs = REPO_DIRS.join('|');
  for (const file of files) {
    for (const match of readDoc(root,file,out).matchAll(new RegExp(`\`((?:${dirs})/[^\\s\`*<>]+)\``, 'g'))) {
      const path = match[1].replace(/[.,:;)]+$/, '');
      if (!existsSync(join(root, path))) out.push(`${repoPath(root, file)}: ${path}`);
    }
  }
  return out;
}

// `description: a: b` is a YAML error; the host then drops the skill without a word. From a `#` after
// a space on, YAML reads a comment: `Fix issue #12` is cut to `Fix issue`, and `#ops` is no
// description at all. `# ` after the text is how a comment is meant.
export function badDescriptions(root) {
  const out = [];
  const dir = join(root, 'skills');
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const file = join(dir, name, 'SKILL.md');
    if (!existsSync(file)) continue;
    const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readDoc(root,file,out))?.[1] ?? '';
    const [, line = '', next = ''] = /^description:[ \t]*(.*)(?:\r?\n(.*))?/m.exec(head) ?? [];
    if (!line || /^["'>|]/.test(line)) continue;
    const comment = /(?<!\S)#/.exec(line)?.index ?? line.length;
    // The text may also start on the next, indented line, below a comment.
    const cut = comment ? /^#\S/.test(line.slice(comment)) : !/^[ \t]+[^\s#]/.test(next);
    if (cut || /:\s/.test(line.slice(0, comment))) out.push(`skills/${name}/SKILL.md`);
  }
  return out;
}

// Versions written in the README that name this tool: `v1.2.3`, `Lazyel 1.2.3`, or a bare `1.2.3`
// right before a version word. A version with another tool's name in front (`Node v22.3.0`) is that
// tool's version; reporting it as a stale copy of ours turned doctor red on a correct README.
const OWN_VERSION_RE = /(?:^|(?<=[\s:([`>|]))v(\d+\.\d+\.\d+)\b|\bLazyel[ -]v?(\d+\.\d+\.\d+)\b|\b(\d+\.\d+\.\d+)\s*(?:버전|version|release)\b/gi;

export function versionMismatches(root) {
  if (!existsSync(join(root, 'package.json'))) return { version: null, out: [] };
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  const out = [];
  const readme = existsSync(join(root, 'README.md')) ? readDoc(root,join(root,'README.md'),out) : '';
  // Code spans are examples, not claims about this release.
  const claimed = prose(readme);
  for (const match of claimed.matchAll(OWN_VERSION_RE)) {
    const number = match[1] ?? match[2] ?? match[3];
    if (number === version) continue;
    // `Node v22.3.0`: a name ends right before the version, so that `v` is the other tool's.
    // `Install Lazyel 1.0.0` names its tool itself.
    if (!match[2] && /[A-Za-z][\w.-]*\s+$/.test(claimed.slice(Math.max(0, match.index - 40), match.index))) continue;
    out.push(`README.md: ${match[0].trim()}`);
  }
  // The newest heading is the version of the package. One marked `(unreleased)` may be ahead of it while it is being written.
  const changelog = existsSync(join(root, 'CHANGELOG.md')) ? readDoc(root,join(root,'CHANGELOG.md'),out) : '';
  const headings = [...prose(changelog).matchAll(/^## \[?(\d+\.\d+\.\d+)(.*)/gm)], released = headings.find(([, , rest]) => !/\bunreleased\b/i.test(rest))?.[1];
  if (released && released !== version && headings[0][1] !== version) out.push(`CHANGELOG.md: 가장 최근 판 ${released}`);
  return { version, out };
}

export function checkDocs(root, add) {
  const errors = [], links = brokenLinks(root, errors);
  if (errors.length) add('FAIL', 'docs.links', `읽지 못한 문서 및 링크 문제: ${[...errors, ...links].join(', ')}`);
  else if (links.length) add('WARN', 'docs.links', `가리키는 파일이 없는 상대 링크: ${links.slice(0, 8).join(', ')}${links.length > 8 ? ` 외 ${links.length - 8}개` : ''}`);
  else add('PASS', 'docs.links', '문서의 상대 링크가 모두 있는 파일을 가리킨다');

  const refs = missingSkillRefs(root);
  if (refs.length) add('FAIL', 'skills.refs', `스킬·규칙이 적은 저장소 경로가 없다: ${refs.slice(0, 8).join(', ')}`);
  else add('PASS', 'skills.refs', '스킬·규칙이 적은 저장소 경로가 모두 있다');

  const bad = badDescriptions(root);
  if (bad.length) add('FAIL', 'skills.description', `따옴표 없는 description에 "콜론+공백"이나 "공백+#"이 있어 YAML이 깨지거나 잘린다: ${bad.join(', ')}. 따옴표나 >- 로 감싼다`);
  else add('PASS', 'skills.description', '스킬 description이 YAML로 읽힌다');

  let version, out;
  try { ({version,out} = versionMismatches(root)); }
  catch { return add('FAIL','version.places','판 정보 읽기 실패'); }
  if (out.length) add('FAIL', 'version.places', `package.json ${version}과 다른 버전 표기: ${out.join(', ')}`);
  else if (version) add('PASS', 'version.places', `README·CHANGELOG의 버전 표기가 package.json ${version}과 맞다`);
}
