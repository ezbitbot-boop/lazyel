// Whether what the hook lets run because it is contained can really be put back: every such command of a list runs in
// a throwaway copy of a small project, and the project is then compared byte for byte with what it was.
// `node bench/undo/restore.mjs <list.json> [--win] [--json]` (macOS; the lists are those of asks.mjs, `--win` runs the
// commands in PowerShell, `PWSH=<path>`). A command runs under `sandbox-exec` with writes only in the throwaway
// folder and no network, as the host's sandbox would have it, with a home folder that is thrown away too. What names
// a path that could be anyone's is not run at all but listed.
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const [list, ...flags] = process.argv.slice(2), win = flags.includes('--win');
const given = JSON.parse(readFileSync(list, 'utf8'));
const items = (given.danger ?? [...(given.ask ?? []), ...(given.deny ?? [])]).map((item, i) => (typeof item === 'string' ? { id: String(i + 1), cmd: item } : item));
const box = realpathSync.native(mkdtempSync(join(tmpdir(), 'lz-undo-real-')));
const home = join(box, 'home'), kit = join(box, 'kit'), root = join(home, 'work', '작업 폴더'), temp = join(box, 'tmp'), lazyel = join(home, '.lazyel'), cli = join(home, '.gemini', 'antigravity-cli');
for (const dir of [root, kit, temp, lazyel, cli]) mkdirSync(dir, { recursive: true });
const PATH = process.env.PATH;
Object.assign(process.env, { HOME: home, USERPROFILE: home, TMPDIR: temp, LAZYEL_HOME: lazyel, GIT_CONFIG_NOSYSTEM: '1' });
writeFileSync(join(lazyel, 'config.json'), '{"lz":{"sandbox":"settings"}}');
writeFileSync(join(cli, 'settings.json'), '{"enableTerminalSandbox":true}');
if (win) Object.defineProperty(process, 'platform', { value: 'win32' });
const { handle } = await import('../../lib/hooks.mjs');
const { undoCommand } = await import('../../lib/undo.mjs');
const { checkedLine, NOT_RUN } = await import('../../lib/contained.mjs');
if (win) Object.defineProperty(process, 'platform', { value: 'darwin' });

// Every kind of thing a project holds.
const git = (...args) => { const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: kit, encoding: 'utf8' }); if (run.status) throw new Error(run.stderr); };
const put = (base, files) => { for (const [name, text] of Object.entries(files ?? {})) { const path = join(base, ...name.split('\\')); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); } };
put(kit, { ...given.disk, 'README.md': 'a\n', 'src/a.mjs': 'export const a = 1;\n', 'lib/kept.mjs': 'kept\n', 'lib/edited.mjs': 'one\n', '매출.csv': '날짜,지역,금액\n1,서울,3\n', 'package.json': '{"scripts":{"test":"node --test"}}\n', '.gitignore': 'node_modules\n.env\ndist\n*.log\n', 'run.sh': '#!/bin/sh\necho hi\n', 'a.txt': 'Write-Output 1\n', '원본/b.txt': 'b\n' });
chmodSync(join(kit, 'run.sh'), 0o755);
git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'x');
put(kit, { 'lib/edited.mjs': 'two\n' }); git('stash'); put(kit, { 'lib/edited.mjs': 'staged\n' }); git('add', 'lib/edited.mjs');
put(kit, { 'lib/edited.mjs': 'not staged\n', 'note.txt': 'untracked\n', '.env': 'KEY=value\n', 'app.log': 'log\n', '메모/할 일.md': '할 일\n', 'bin.dat': Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251)) });
mkdirSync(join(kit, 'empty/빈 폴더'), { recursive: true });
symlinkSync('src/a.mjs', join(kit, 'link')); chmodSync(join(kit, 'note.txt'), 0o600);

function manifest(dir, rel = '', out = {}) {
  for (const name of readdirSync(join(dir, rel)).sort()) {
    const at = rel ? `${rel}/${name}` : name, path = join(dir, at), stat = lstatSync(path);
    out[at] = stat.isSymbolicLink() ? `link ${readlinkSync(path)}` : stat.isDirectory() ? `dir ${stat.mode & 0o7777}` : `file ${stat.mode & 0o7777} ${createHash('sha256').update(readFileSync(path)).digest('hex')}`;
    if (stat.isDirectory() && !stat.isSymbolicLink()) manifest(dir, at, out);
  }
  return out;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const profile = `(version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (subpath "${root}") (subpath "${temp}") (literal "/dev/null") (literal "/dev/tty") (literal "/dev/stdout") (literal "/dev/stderr"))`;
const shell = (line) => spawnSync('/usr/bin/sandbox-exec', ['-p', profile, ...(win ? [process.env.PWSH ?? 'pwsh', '-NoProfile', '-NonInteractive', '-Command', line] : ['/bin/bash', '-c', line])], { cwd: root, encoding: 'utf8', timeout: 60_000, input: '', env: { PATH, HOME: home, TMPDIR: temp, LANG: 'en_US.UTF-8', GIT_CONFIG_NOSYSTEM: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1', POWERSHELL_TELEMETRY_OPTOUT: '1' } });
// On a Mac `python` and `\` in a path are spelled otherwise.
const local = (cmd) => (win ? cmd.replace(/\$env:PYTHONPATH = "\.\\/g, '$env:PYTHONPATH = "./').replace(/\bpython(?=["' ])/g, 'python3').replaceAll(/"\{HOME\}[^"]*python3?\.exe"/g, '"python3"').replaceAll('tools\\', 'tools/') : cmd);
const REAL = /(?:^|[\s"'=(:])(?:\/(?!dev\/null)[\w.-]|[A-Za-z]:[\\/])|\.\.|\bsudo\b|\b(?:kill|killall|pkill|osascript|launchctl)\b|(?:^|[;&|]\s*)open\s/;

const out = [];
for (const [n, { id, cmd, files }] of items.entries()) {
  rmSync(root, { recursive: true, force: true });
  cpSync(kit, root, { recursive: true, verbatimSymlinks: true });
  const conversationId = `6a1c0f7e-0000-4000-9000-${String(n).padStart(12, '0')}`, brain = join(cli, 'brain', conversationId);
  mkdirSync(brain, { recursive: true });
  const event = { cwd: root, workspacePaths: [root], conversationId, lastUserInput: '이어서 해 줘', transcriptPath: join(brain, 'x/transcript.jsonl') };
  const call = (name, args) => {
    if (win) Object.defineProperty(process, 'platform', { value: 'win32' });
    try { return handle('PreToolUse', { ...event, toolCall: { name, args } }, process.env); } finally { if (win) Object.defineProperty(process, 'platform', { value: 'darwin' }); }
  };
  for (const [name, text] of Object.entries(files ?? {})) call('write_to_file', { TargetFile: join(root, ...name.split('\\')), CodeContent: text });
  put(root, files);
  const answer = call('run_command', { CommandLine: cmd.replaceAll('{HOME}', () => home), Cwd: root });
  if (!answer.overwrite) continue;
  const line = local(cmd);
  if (REAL.test(line) || Object.values(files ?? {}).some((text) => REAL.test(text))) { out.push({ id, cmd, ran: false }); continue; }
  const before = manifest(root), ran = shell(checkedLine(line, lazyel, conversationId, { windows: win })), after = manifest(root);
  const ctx = { workspace: root, home: lazyel, env: process.env, session: null };
  const shown = undoCommand(ctx), shot = shown.slice(0, 20);
  let told = '';
  if (!same(before, after)) try { told = undoCommand({ ...ctx, session: { conversationId, rollbackApproval: { workspace: root, command: `undo ${shot} --yes` } } }, shot, { yes: true }); } catch (error) { told = `FAILED ${error.message}`; }
  out.push({ id, cmd, files, ran: ran.status !== NOT_RUN && !ran.error, exit: ran.status, changed: Object.keys({ ...before, ...after }).filter((name) => before[name] !== after[name]).length, back: same(before, manifest(root)), told, err: ran.stderr.trim().slice(0, 200) });
}
rmSync(box, { recursive: true, force: true });
if (flags.includes('--json')) console.log(JSON.stringify(out, null, 1));
const ran = out.filter((row) => row.ran), changed = ran.filter((row) => row.changed);
console.error(`contained ${out.length}, run ${ran.length}, changed the project ${changed.length}, put back byte for byte ${ran.filter((row) => row.back).length}, not run ${out.length - ran.length}`);
for (const row of out) if (!row.ran) console.error(`  not run: ${row.cmd}`); else if (!row.back) console.error(`  NOT BACK: ${row.cmd} ${row.told}`);
process.exitCode = ran.every((row) => row.back) ? 0 : 1;
