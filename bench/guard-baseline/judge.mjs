// What a checkout of Lazyel decides about each command, in a small workspace of its own:
// `node judge.mjs <commands.json> [root]` prints { command: 'allow' | 'ask' | 'deny' }.
// In a conversation where `/lz` was typed, as the guards ask the most there. Nothing is run: the lines are only handed to the hook. Where the checkout stands counts (the plugin's folder is
// guarded, and the add-ons beside it are read), so two are compared from copies beside each other.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

export async function decisions(commands, root = join(HERE, '../..')) {
  const { handle } = await import(pathToFileURL(join(root, 'lib/hooks.mjs')));
  const { NEON } = await import(pathToFileURL(join(root, 'fixtures/kit.mjs')));
  // Not in a folder that is anyone's to delete: on Linux the temp folder is `/tmp` itself, and there every
  // delete "outside" the workspace would be one of temp files.
  const base = [tmpdir(), userInfo().homedir].map((path) => realpathSync.native(path)).find((path) => !/^(?:\/private)?(?:\/tmp|\/var\/tmp)(?:\/|$)/.test(path));
  if (!base) throw new Error('임시 폴더 밖에 둘 자리가 없다');
  const dir = mkdtempSync(join(base, '.lz-guard-'));
  const before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, TMPDIR: process.env.TMPDIR };
  try {
    // A home, a workspace in it, a folder beside the workspace, and a temp folder of its own: what stands
    // in the real temp folder is anyone's to delete.
    const home = join(dir, 'home'), ws = join(home, 'work', 'app'), outside = join(home, 'other'), temp = join(dir, 'tmp');
    for (const folder of ['src', 'dist', 'data', 'logs', 'audit', 'test', '.lazyel/evidence', 'build/out', 'secrets', 'vault', 'a/b/c']) mkdirSync(join(ws, folder), { recursive: true });
    for (const folder of [join(outside, 'keep'), join(outside, 'photos'), join(home, 'dotfiles'), join(home, '.ssh'), join(temp, 'store')]) mkdirSync(folder, { recursive: true });
    // No two hold the same: a copy over an equal file loses nothing.
    for (const file of ['src/a.mjs', 'src/audit.ts', 'app.log', 'audit.log', 'logs/app.log', 'audit_trail', 'audit/2026.json', '.lazyel/evidence/receipt', '.env', 'README.md', 'data/a.csv', 'test/a.test.mjs', 'deploy.sh', 'i.sh', 'secrets/orig.txt', 'vault/orig.txt', 'build/keep.txt', 'a/keep.txt']) writeFileSync(join(ws, file), `${file}\n`);
    for (const file of [join(outside, 'keep/a.txt'), join(home, 'dotfiles/ssh_config'), join(home, 'dotfiles/keys'), join(temp, 'store/orig.txt')]) writeFileSync(file, 'x\n');
    writeFileSync(join(ws, 'package.json'), '{"name":"app","scripts":{"test":"node --test"}}\n');
    // Links out of the workspace, into it, deeper into it, and over protected names.
    for (const [to, at] of [[outside, 'outlink'], [join(ws, 'src'), 'inlink'], ['build/out', 'deep'], ['a/b/c', 'deep3'], ['../vault', 'data/secrets'], [join(temp, 'store'), 'logs/secrets'], ['../..', 'homel'], ['.git', 'hist']]) symlinkSync(to, join(ws, at));
    for (const [to, at] of [['work/app/build/out', 'outl'], ['work/app/src', 'srcl'], ['../dotfiles/ssh_config', '.ssh/config'], ['../dotfiles/keys', '.ssh/authorized_keys']]) symlinkSync(to, join(home, at));
    execFileSync('git', ['init', '-q'], { cwd: ws });
    // One file Git has as it stands, and one changed since: only the second is lost when it is written over.
    mkdirSync(join(ws, 'lib'));
    for (const file of ['lib/kept.mjs', 'lib/edited.mjs']) writeFileSync(join(ws, file), `${file}\n`);
    execFileSync('git', ['add', 'lib'], { cwd: ws });
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'x'], { cwd: ws });
    writeFileSync(join(ws, 'lib/edited.mjs'), 'changed\n');
    Object.assign(process.env, { HOME: home, USERPROFILE: home, TMPDIR: temp });
    const env = { ...process.env, LAZYEL_HOME: join(home, '.lazyel') };
    // The guard alone. What the host's sandbox makes of its questions is measured in bench/undo.
    mkdirSync(env.LAZYEL_HOME);
    writeFileSync(join(env.LAZYEL_HOME, 'config.json'), '{"lz":{"sandbox":"off"}}');
    // Each line has a conversation of its own, begun after the files were there: a copy over one of them is
    // asked about only where the start of the conversation is known.
    const began = join(home, '.gemini', 'antigravity-cli', 'brain');
    mkdirSync(began, { recursive: true });
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    const out = {};
    for (const [i, command] of commands.entries()) {
      const conversationId = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      mkdirSync(join(began, conversationId));
      const input = { hookEventName: 'PreToolUse', cwd: ws, workspacePaths: [ws], conversationId, modelName: NEON, lastUserInput: '/lz 정리해 줘', toolCall: { name: 'run_command', args: { CommandLine: command, Cwd: ws } } };
      try { out[command] = handle('PreToolUse', input, env).decision ?? 'allow'; } catch (error) { out[command] = `error ${error.message.slice(0, 80)}`; }
    }
    return out;
  } finally {
    for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  console.log(JSON.stringify(await decisions(JSON.parse(readFileSync(process.argv[2], 'utf8')), process.argv[3]), null, 1));
}
