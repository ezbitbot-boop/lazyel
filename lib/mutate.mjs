// Mutation proof: put one behavior-breaking edit into a disposable copy of the workspace and see
// which approved checks fail for the expected reason. Exit 0 or a compile error is not detection.
// The workspace itself is never written; the copy is restored and its hash compared, then removed.
import { cpSync, existsSync, lstatSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { commandName, parseCommands } from './guards/destructive.mjs';
import { isTestFile } from './guards/tests-audit.mjs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path';
import { HARD, UsageError, sha256 } from './util.mjs';
import { mentionsPath } from './match.mjs';
import { samePath, screenDoneCommand, shellExec } from './run.mjs';
import { redactSecrets } from './guards/redact.mjs';

const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const SKIP = new Set(['.git', '.lazyel']);
const refuse = why => { throw new UsageError(`mutate: ${why}`); };
const outside = rel => rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel);
const tail = output => redactSecrets(String(output ?? '')).text.trimEnd().split(/\r?\n/).slice(-30);

// TEMP on Windows may be a DOS short name. Anchor the copy once, using
// the same native spelling as the later integrity checks. Never resolve
// the expected path again after running a command (it could now be a link).
export function mutationRoot(path, platform = process.platform, native = realpathSync.native) {
  const root = native(path);
  return platform === 'win32' ? win32.normalize(root) : root;
}

function target(ctx, file) {
  if (typeof file !== 'string' || !file || isAbsolute(file)) refuse('--file은 작업 폴더 안의 상대 경로다');
  const full = resolve(ctx.workspace, file), rel = relative(ctx.workspace, full);
  if (!rel || outside(rel) || SKIP.has(rel.split(sep)[0])) refuse('--file은 작업 폴더 안, .git/.lazyel 밖이어야 한다');
  if (/["$`\\\r\n]/.test(rel.split(sep).join('/'))) refuse('--file 경로에 따옴표·$·백슬래시를 쓰지 않는다');
  const locked = [...ctx.config.routing.protected.paths, ...ctx.registry.addons.flatMap(a => a.protected.paths)];
  if (locked.some(p => mentionsPath(full, p))) refuse('보호 경로는 바꾸지 않는다');
  if (!existsSync(full) || !lstatSync(full).isFile()) refuse('--file은 링크가 아닌 일반 파일이어야 한다');
  // Reached through a linked folder: the edit belongs to the real file, which must pass the same rules.
  const real = realpathSync.native(full);
  return samePath(real, full) ? rel : target(ctx, relative(ctx.workspace, real));
}

// cpSync points a relative link back at the workspace, so a check in the copy would run the file
// that was not changed, and a write through the link would land in the workspace. Links between
// files of the workspace join the same files of the copy; any other link keeps its target.
function copyWorkspace(workspace, copy) {
  cpSync(workspace, copy, { recursive: true, filter: (src, dest) => {
    if (SKIP.has(relative(workspace, src).split(sep)[0])) return false;
    if (src === workspace || !lstatSync(src).isSymbolicLink()) return true;
    // Let the filesystem traverse intermediate links before interpreting "..".
    const goal = existsSync(src) ? realpathSync.native(src) : resolve(dirname(src), readlinkSync(src));
    const rel = relative(workspace, goal);
    const type = statSync(src, { throwIfNoEntry: false })?.isDirectory() ? 'dir' : 'file';
    symlinkSync(outside(rel) ? goal : relative(dirname(dest), join(copy, rel)) || '.', dest, type);
    return false;
  } });
}

// Only bind entry points, never a product passed to a checker as a data argument.
function checkCommand(workspace, product, command) {
  const root = realpathSync.native(workspace);
  let bound = command;
  for (const { argv } of parseCommands(command)) {
    if (!argv[0]) continue;
    const program = commandName(argv[0]);
    const testRunner = program === 'pytest' || program === 'pytest3' || (program === 'node' && argv.includes('--test'));
    let entries = argv.slice(0, 1);
    if (/^(?:node|python(?:3(?:\.\d+)?)?|bash|sh|pytest|pytest3)$/.test(program)) {
      const args = argv.slice(1);
      entries = [];
      for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (['-e', '--eval', '-c', '-m', '-p', '--print'].includes(arg)) break;
        if (['-r', '--require', '--import', '--loader', '--test-reporter', '--test-name-pattern', '-W', '-X'].includes(arg)) { i++; continue; }
        if (arg.startsWith('-')) continue;
        entries.push(arg);
        if (!testRunner) break;
      }
    }
    for (const entry of entries) {
      const path = isAbsolute(entry) ? entry : workspace + sep + entry;
      if (!existsSync(path)) continue;
      const real = realpathSync.native(path);
      const rel = relative(root, real);
      if (samePath(product, real) && (testRunner || isTestFile(rel))) refuse('직접 실행할 검사 파일은 제품 변이 대상으로 쓸 수 없다');
      if (!isAbsolute(entry) || outside(rel)) continue;
      // Substitute a bare, single- or double-quoted whole word only. Never interpolate
      // an arbitrary filesystem name into shell syntax.
      const mapped = './' + rel.split(sep).join('/');
      const token = entry.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const literal = new RegExp(`(^|\\s)(["']?)${token}\\2(?=\\s|$)`, 'g');
      if (!/^[\p{L}\p{M}\p{N}_. /-]+$/u.test(mapped) || !literal.test(command)) {
        refuse('작업 폴더 안의 검사 파일은 상대 경로로 지정한다');
      }
      bound = bound.replace(literal, (_, space) => space + '"' + mapped + '"');
    }
  }
  return bound;
}

// Compile without importing the changed module or writing bytecode. Use the same
// Python interpreter as the approved check, including a project-local venv.
function parses(rel, checks, run) {
  if (/\.[cm]?js$/.test(rel)) return run(`node --check "./${rel.split(sep).join('/')}"`).exit === 0;
  if (!/\.pyw?$/i.test(rel)) return true;
  const programs = checks.flatMap(c => parseCommands(c.cmd).map(({ argv }) => argv[0]));
  for (const program of new Set(programs)) {
    if (!program || !/^python(?:3(?:\.\d+)?)?$/.test(commandName(program))) continue;
    const result = run(program, { pythonSyntax: rel });
    if (result.exit !== 0 || result.timedOut || result.signal) return false;
  }
  return true;
}

export function mutate(ctx, { file, find, replace, checks = [], expect, require = [], timeoutSec = HARD.checkTimeoutSec }) {
  const rel = target(ctx, file);
  if (typeof find !== 'string' || !find || typeof replace !== 'string' || find === replace) refuse('--find와 다른 --replace가 필요하다');
  if (typeof expect !== 'string' || !expect.trim()) refuse('--expect "<기대 실패 문구>"가 필요하다. 종료 코드만으로는 검출로 보지 않는다');
  if (!checks.length || checks.some(c => !NAME.test(c.name ?? '') || !c.cmd?.trim()) || new Set(checks.map(c => c.name)).size !== checks.length) refuse('--check 이름=명령을 이름이 겹치지 않게 하나 이상 준다');
  if (require.some(name => !checks.some(c => c.name === name))) refuse('--require는 --check에 있는 이름만 쓴다');
  for (const c of checks) screenDoneCommand(c.cmd, ctx);
  const product = realpathSync.native(join(ctx.workspace, rel));
  const commands = new Map(checks.map(c => [c.name, checkCommand(ctx.workspace, product, c.cmd)]));
  const original = readFileSync(product);
  const needle = Buffer.from(find);
  const at = original.indexOf(needle);
  if (at < 0 || original.indexOf(needle, at + 1) >= 0) refuse('--find는 파일에서 정확히 한 곳만 일치해야 한다');
  const fileSha256 = sha256(original);
  const mutant = Buffer.concat([original.subarray(0, at), Buffer.from(replace), original.subarray(at + needle.length)]);

  const root = mutationRoot(mkdtempSync(join(tmpdir(), 'lazyel-mutate-'))), baseline = join(root, 'baseline'), copy = join(root, 'w'), path = join(copy, rel);
  const timeoutMs = Math.max(1, Math.round(timeoutSec * 1000));
  const run = (cmd, options) => (ctx.exec ?? shellExec)(cmd, { cwd: copy, timeoutMs, ...options });
  const out = { status: 'inconclusive', file: rel, fileSha256, findSha256: sha256(find), replaceSha256: sha256(replace), expect, checks: [] };
  try {
    // Each pass starts with the same files, without build artifacts produced by the other.
    copyWorkspace(ctx.workspace, baseline);
    copyWorkspace(baseline, copy);
    const changed = (file, bytes) => {
      try {
        if (!lstatSync(file).isFile()) return '일반 파일이 아니다';
        if (!samePath(realpathSync.native(file), file)) return '실제 경로가 바뀌었다';
        if (!readFileSync(file).equals(bytes)) return '내용이 바뀌었다';
      } catch (error) { return error.code ?? error.message; }
      return null;
    };
    let issue;
    for (const c of checks) {
      if ((issue = changed(join(baseline, rel), original))) return { ...out, reason: `${c.name} 검사 전 기준 파일 변경 (${issue})` };
      const r = run(commands.get(c.name), { cwd: baseline });
      out.checks.push({ name: c.name, cmd: c.cmd, baseline: r.exit, result: 'not-run' });
      if ((issue = changed(join(baseline, rel), original))) return { ...out, reason: `${c.name} 검사 중 기준 파일 변경 (${issue})` };
      if (r.exit !== 0 || r.timedOut || r.signal) return { ...out, reason: `baseline red: ${c.name}는 변경 전 사본에서 통과하지 않는다`, tail: tail(r.output) };
    }
    writeFileSync(path, mutant);
    if (!parses(rel, checks, run)) {
      return { ...out, reason: 'mutant does not parse: 컴파일 실패는 검출이 아니다' };
    }
    for (const item of out.checks) {
      if ((issue = changed(path, mutant))) return { ...out, reason: `${item.name} 검사 전 변이 파일 변경 (${issue})` };
      const r = run(commands.get(item.name));
      Object.assign(item, { exit: r.exit, timedOut: !!r.timedOut, signal: r.signal ?? null, tail: tail(r.output) });
      if ((issue = changed(path, mutant))) return { ...out, reason: `${item.name} 검사 중 변이 파일 변경 (${issue})` };
      item.result = r.exit === 0 && !r.timedOut && !r.signal ? 'missed'
        : r.exit !== null && !r.timedOut && !r.signal && String(r.output ?? '').includes(expect) ? 'caught' : 'other-failure';
    }
    writeFileSync(path, original);
    out.restoredSha256 = sha256(readFileSync(path));
    if (out.restoredSha256 !== fileSha256 || sha256(readFileSync(join(ctx.workspace, rel))) !== fileSha256) return { ...out, reason: '복원 해시가 원본과 다르다' };
    const caught = name => out.checks.find(c => c.name === name).result === 'caught';
    const ok = require.length ? require.every(caught) : out.checks.some(c => c.result === 'caught');
    return { ...out, status: ok ? 'verified' : 'failed' };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
