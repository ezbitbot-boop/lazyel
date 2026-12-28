// The workspace's own verification procedure: five sections (launch, inspect, operate, evidence,
// clean up) written from the files the workspace already has. Nothing is run to write it. A
// procedure no check has passed with yet is a draft, and says so in its status line.

import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { UsageError, readJson, writeAtomic } from './util.mjs';

export const VERIFY_FILE = '.lazyel/verify.md';
const DRAFT = '상태: 초안 — 한 번도 실행하지 않았다';
const SECTIONS = ['1. 띄우기', '2. 점검', '3. 조작', '4. 증거', '5. 정리'];
// npm writes this test script into every new package.json; it checks nothing.
const PLACEHOLDER_TEST = /no test specified/;

const read = (file) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};
const listing = (dir) => {
  try {
    return readdirSync(dir, { recursive: true });
  } catch {
    return [];
  }
};

function packageManager(dir) {
  if (existsSync(join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(join(dir, 'yarn.lock'))) return 'yarn';
  if (existsSync(join(dir, 'bun.lockb')) || existsSync(join(dir, 'bun.lock'))) return 'bun';
  return 'npm';
}

function fromPackage(dir, out) {
  const text = read(join(dir, 'package.json'));
  if (text === null) return;
  let pkg;
  try {
    pkg = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (!pkg || typeof pkg !== 'object') throw new Error('not an object');
  } catch {
    out.notes.push('package.json을 읽지 못했다 (JSON 오류)');
    return;
  }
  out.sources.push('package.json');
  const pm = packageManager(dir);
  const run = (name) => (pm === 'npm' && ['test', 'start'].includes(name) ? `npm ${name}` : `${pm} run ${name}`);
  const scripts = pkg.scripts ?? {};
  if (scripts.test && !PLACEHOLDER_TEST.test(scripts.test)) out.inspect.push(run('test'));
  if (scripts.build) out.inspect.push(run('build'));
  if (scripts.lint) out.inspect.push(run('lint'));
  if (scripts.dev) out.launch.push(run('dev'));
  else if (scripts.start) out.launch.push(run('start'));
  const bins = typeof pkg.bin === 'string' ? { [pkg.name ?? 'bin']: pkg.bin } : pkg.bin ?? {};
  for (const path of Object.values(bins)) out.operate.push(`node ${path} --help`);
}

function fromNodeTests(dir, out) {
  if (out.inspect.length) return;
  const found = ['test', 'tests'].some((folder) => listing(join(dir, folder)).some((name) => /\.test\.[cm]?js$/.test(name) && !/(?:^|[\\/])node_modules[\\/]/.test(name)));
  if (found) {
    out.inspect.push('node --test');
    out.sources.push('test/*.test.js');
  }
}

function fromPython(dir, out) {
  const pyproject = read(join(dir, 'pyproject.toml'));
  const marker = ['pytest.ini', 'tox.ini', 'setup.cfg'].find((name) => name === 'pytest.ini' ? existsSync(join(dir, name)) : /^\[(?:tool:)?pytest\]/m.test(read(join(dir, name)) ?? ''));
  const tests = ['tests', 'test'].some((folder) => listing(join(dir, folder)).some((name) => /(?:^|[\\/])test_[^\\/]*\.py$|_test\.py$/.test(name)));
  if (pyproject === null && !marker && !tests) return;
  out.sources.push(pyproject !== null ? 'pyproject.toml' : marker ?? 'tests/');
  if (tests || marker || /\bpytest\b/.test(pyproject ?? '')) out.inspect.push('python3 -m pytest');
  const scripts = /\[project\.scripts\]\s*\n((?:[^[\n].*\n?)*)/.exec(pyproject ?? '')?.[1] ?? '';
  for (const match of scripts.matchAll(/^\s*([A-Za-z0-9_.-]+)\s*=/gm)) out.operate.push(`${match[1]} --help`);
}

function fromMake(dir, out) {
  const text = read(join(dir, 'Makefile')) ?? read(join(dir, 'makefile'));
  if (text === null) return;
  out.sources.push('Makefile');
  const targets = new Set([...text.matchAll(/^([A-Za-z][\w. -]*?)\s*:(?![=:])/gm)].flatMap((match) => match[1].split(/\s+/)));
  for (const target of ['test', 'check']) if (targets.has(target) && !out.inspect.includes(`make ${target}`)) out.inspect.push(`make ${target}`);
  if (!out.launch.length && targets.has('run')) out.launch.push('make run');
  if (targets.has('clean')) out.cleanup.push('make clean');
}

function fromCompiled(dir, out) {
  if (existsSync(join(dir, 'Cargo.toml'))) {
    out.sources.push('Cargo.toml');
    out.inspect.push('cargo test');
    if (!out.launch.length) out.launch.push('cargo run');
  }
  if (existsSync(join(dir, 'go.mod'))) {
    out.sources.push('go.mod');
    out.inspect.push('go test ./...');
    if (!out.launch.length) out.launch.push('go run .');
  }
}

// What the files say, and nothing more. Empty sections stay empty and are marked for a person.
export function detect(dir) {
  const out = { launch: [], inspect: [], operate: [], cleanup: [], sources: [], notes: [] };
  fromPackage(dir, out);
  fromNodeTests(dir, out);
  fromPython(dir, out);
  fromMake(dir, out);
  fromCompiled(dir, out);
  return out;
}

const bullet = (items, empty) => (items.length ? items.map((item) => `- \`${item}\``) : [`- (찾지 못함) ${empty}`]);

export function renderVerifySkill(found, { now = Date.now() } = {}) {
  const lines = [
    '# 검증 절차 (lazyel verify-skill)',
    DRAFT,
    `만든 때: ${new Date(now).toISOString().slice(0, 10)} | 근거: ${found.sources.length ? found.sources.join(', ') : '없음'}`,
    '',
    '읽기만 해서 쓴 초안이다. 명령은 실행해 보지 않았다. 점검 명령 하나를 기대 종료 코드 0으로 브리프의 --done에 쓰고 lazyel check가 확인됨이 되면 상태가 실행됨으로 바뀐다.',
    '',
    `## ${SECTIONS[0]}`,
    ...(found.launch.length
      ? [...bullet(found.launch, ''), '- 띄운 터미널을 따로 둔다. 확인 명령에 띄우기를 섞지 않는다']
      : ['- 띄울 것이 없다 (라이브러리·명령줄 도구) 또는 찾지 못함. 사람이 채운다']),
    '',
    `## ${SECTIONS[1]}`,
    ...bullet(found.inspect, '종료 코드로 답하는 명령을 사람이 채운다. 이것이 없으면 /lz는 판정불가로 끝난다'),
    '',
    `## ${SECTIONS[2]}`,
    ...(found.operate.length ? bullet(found.operate, '') : ['- (찾지 못함) 바뀐 기능을 사용자가 쓰는 방법 그대로 한 번 써 본다. 사람이 채운다']),
    '',
    `## ${SECTIONS[3]}`,
    '- 완료 확인의 출력은 lazyel check가 .lazyel/runs/<실행 ID>/logs/에 남긴다',
    '- 화면·응답 같은 그 밖의 증거는 .lazyel/evidence/<날짜>-<이름>에 파일로 둔다',
    '',
    `## ${SECTIONS[4]}`,
    ...(found.cleanup.length ? bullet(found.cleanup, '') : []),
    '- 띄운 프로세스는 띄운 쪽에서 멈춘다 (그 PID만)',
    '- 작업 폴더 밖에 만든 임시 파일을 지운다',
  ];
  if (found.notes.length) lines.push('', '## 메모', ...found.notes.map((note) => `- ${note}`));
  return `${lines.join('\n')}\n`;
}

export function readVerifySkill(workspace) {
  const file = join(workspace, VERIFY_FILE);
  const text = read(file);
  if (text === null) return null;
  const body = /(?:^|\n)## 2\. 점검\r?\n([\s\S]*?)(?=\n## |$)/.exec(text)?.[1] ?? '';
  const inspect = [...body.matchAll(/^- `([^`\r\n]+)`[ \t]*\r?$/gm)].map((match) => match[1]);
  return { file, text, draft: text.includes(DRAFT), inspect };
}

// Workspace text is a proposal, not consent. The owner may pin literal commands
// for one absolute workspace in the already hook-protected Lazyel home.
export function approvedChecks(home, workspace) {
  try {
    const approved = readJson(join(home, 'approved-checks.json'))[workspace];
    return Array.isArray(approved) ? approved.filter(cmd => typeof cmd === 'string') : [];
  } catch { return []; }
}

export function initVerifySkill(workspace, { force = false, now = Date.now() } = {}) {
  const file = join(workspace, VERIFY_FILE);
  if (existsSync(file) && !force) throw new UsageError(`이미 있다: ${VERIFY_FILE}. 다시 쓰려면 --force`);
  const text = renderVerifySkill(detect(workspace), { now });
  write(file, text);
  return { file: VERIFY_FILE, text };
}

function write(file, text) {
  mkdirSync(join(file, '..'), { recursive: true });
  writeAtomic(file, text);
}

// A draft becomes a procedure the first time a done check runs one of its inspect commands and
// passes. Only `lazyel check` calls this, with what it has just recorded.
export function markTried(workspace, { cmd, expect = 0, runId, at }) {
  if (expect !== 0) return false;
  const found = readVerifySkill(workspace);
  if (!found?.draft || !found.inspect.includes(cmd)) return false;
  // As a function: a `$'` in the command is text, not a part of the page.
  write(found.file, found.text.replace(DRAFT, () => `상태: 실행됨 — ${at.slice(0, 10)} 실행 ${runId}에서 \`${cmd}\` 확인됨`));
  return true;
}
