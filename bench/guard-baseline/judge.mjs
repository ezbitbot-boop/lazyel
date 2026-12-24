// What a checkout of Lazyel decides about each command, in a small workspace of its own:
// `node judge.mjs <commands.json> [root]` prints { command: 'allow' | 'ask' | 'deny' }.
// Nothing is run: the lines are only handed to the hook.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

export async function decisions(commands, root = join(HERE, '../..')) {
  const { handle } = await import(pathToFileURL(join(root, 'lib/hooks.mjs')));
  const { NEON } = await import(pathToFileURL(join(root, 'fixtures/kit.mjs')));
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'lz-guard-')));
  try {
    const ws = join(dir, 'home', 'work', 'app'), outside = join(dir, 'home', 'other');
    for (const folder of ['src', 'dist', 'data', 'logs', 'audit', 'test', '.lazyel/evidence', 'build/out']) mkdirSync(join(ws, folder), { recursive: true });
    for (const folder of ['keep', 'photos']) mkdirSync(join(outside, folder), { recursive: true });
    for (const file of ['src/a.mjs', 'src/audit.ts', 'app.log', 'audit.log', 'logs/app.log', 'audit_trail', 'audit/2026.json', '.lazyel/evidence/receipt', '.env', 'README.md', 'data/a.csv', 'test/a.test.mjs', 'deploy.sh', 'i.sh']) writeFileSync(join(ws, file), 'x\n');
    writeFileSync(join(outside, 'keep', 'a.txt'), 'x\n');
    writeFileSync(join(ws, 'package.json'), '{"name":"app","scripts":{"test":"node --test"}}\n');
    symlinkSync(outside, join(ws, 'outlink'), 'dir');
    symlinkSync(join(ws, 'src'), join(ws, 'inlink'), 'dir');
    execFileSync('git', ['init', '-q'], { cwd: ws });
    const env = { ...process.env, HOME: join(dir, 'home'), USERPROFILE: join(dir, 'home'), LAZYEL_HOME: join(dir, 'home', '.lazyel') };
    const out = {};
    for (const [i, command] of commands.entries()) {
      const input = { hookEventName: 'PreToolUse', cwd: ws, workspacePaths: [ws], conversationId: `guard-${i}`, modelName: NEON, lastUserInput: '정리해 줘', toolCall: { name: 'run_command', args: { CommandLine: command, Cwd: ws } } };
      try { out[command] = handle('PreToolUse', input, env).decision ?? 'allow'; } catch (error) { out[command] = `error ${error.message.slice(0, 80)}`; }
    }
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  console.log(JSON.stringify(await decisions(JSON.parse(readFileSync(process.argv[2], 'utf8')), process.argv[3]), null, 1));
}
