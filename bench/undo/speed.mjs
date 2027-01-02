// Time and room of a picture on projects of several sizes: `node bench/undo/speed.mjs [files…]` (default 200 5000
// 50000). Each is a Git project with one folder per 20 files of 200 B to 20 kB, made in a throwaway folder. `hook`
// is the whole hook process for a command nobody can read, started as the host starts it.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const sizes = process.argv.slice(2).map(Number), RUNS = 9;
const plugin = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]$/, '');
const middle = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];
const shown = (list) => `${Math.round(middle(list))} ms (${Math.round(Math.min(...list))}~${Math.round(Math.max(...list))}, ${list.length}번)`;
const weigh = (dir) => readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) => sum + (entry.isDirectory() ? weigh(join(dir, entry.name)) : statSync(join(dir, entry.name)).size), 0);
const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;

for (const count of sizes.length ? sizes : [200, 5000, 50_000]) {
  const box = realpathSync.native(mkdtempSync(join(tmpdir(), 'lz-undo-speed-')));
  try {
    const home = join(box, 'home'), root = join(box, 'home', 'app'), temp = join(box, 'tmp'), lazyel = join(home, '.lazyel'), cli = join(home, '.gemini', 'antigravity-cli');
    for (const dir of [root, temp, lazyel, join(cli, 'brain')]) mkdirSync(dir, { recursive: true });
    const env = { ...process.env, HOME: home, USERPROFILE: home, TMPDIR: temp, LAZYEL_HOME: lazyel, GIT_CONFIG_NOSYSTEM: '1' };
    writeFileSync(join(cli, 'settings.json'), '{"enableTerminalSandbox":true}');
    for (let i = 0; i < count; i += 1) {
      const dir = join(root, `part${Math.floor(i / 400)}`, `d${Math.floor(i / 20)}`);
      if (i % 20 === 0) mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `file${i}.txt`), `${i}\n`.repeat(40 + (i * 7919) % 3000).slice(0, 200 + (i * 7919) % 19_800));
    }
    // Packed here and now: the files in `.git` count as well, and a tidying in the background would change them meanwhile.
    const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args], { cwd: root, env });
    git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'x'); git('gc', '-q');
    let n = 0;
    const hook = (sandbox) => {
      writeFileSync(join(lazyel, 'config.json'), JSON.stringify({ lz: { sandbox, send_back: false } }));
      const event = { cwd: root, workspacePaths: [root], conversationId: `6a1c0f7e-0000-4000-8000-${String(n += 1).padStart(12, '0')}`, transcriptPath: join(cli, 'brain', 'x', 'transcript.jsonl'), toolCall: { name: 'run_command', args: { CommandLine: 'python3 -c "print(1)"', Cwd: root } } };
      const from = performance.now(), run = spawnSync(process.execPath, ['./scripts/hook.mjs', 'PreToolUse'], { cwd: plugin, env, input: JSON.stringify(event), encoding: 'utf8' });
      return { ms: performance.now() - from, answer: JSON.parse(run.stdout) };
    };
    const free = () => { spawnSync('sync'); const { bavail, bsize } = statfsSync(homedir()); return bavail * bsize; };
    hook('off');
    const room = free(), from = performance.now();
    spawnSync(process.execPath, [join(plugin, 'scripts', 'undo-warm.mjs'), root], { env, cwd: lazyel });
    const warm = performance.now() - from, taken = room - free(), store = weigh(join(lazyel, 'undo'));
    rmSync(join(lazyel, 'undo'), { recursive: true, force: true });
    const cold = hook('settings');
    // What the cold hook left to a process behind it is done before the rest is timed.
    const done = () => { const [name] = readdirSync(join(lazyel, 'undo')), dir = join(lazyel, 'undo', name); return existsSync(join(dir, 'swept')) && !existsSync(join(dir, 'warm.lock')); };
    const until = Date.now() + 120_000;
    while (!done()) if (Date.now() > until) throw new Error(`${count}개: 2분 안에 뒤에서 다 찍지 못했다. 처음 답: ${JSON.stringify(cold.answer)}`); else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    // One after the other, so that whatever else the machine does falls on all three.
    const off = [], same = [], edited = [];
    let asked = 0;
    const timed = (into, sandbox) => { const { ms, answer } = hook(sandbox); into.push(ms); if (sandbox !== 'off' && !answer.overwrite) asked += 1; };
    for (let i = 0; i < RUNS; i += 1) {
      timed(off, 'off');
      for (let k = 0; k < 10; k += 1) writeFileSync(join(root, 'part0', `d${k}`, `file${k * 20}.txt`), `changed ${i} ${k}\n`);
      timed(edited, 'settings');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2100);
      hook('settings');
      timed(same, 'settings');
    }
    const more = (list) => `+${Math.round(middle(list.map((ms, i) => ms - off[i])))} ms`;
    console.log(`${count.toLocaleString('en')}개 (${mb(weigh(root))}, .git 포함)\n  훅, 끔: ${shown(off)}\n  훅, 처음(찍은 것 없음): ${Math.round(cold.ms)} ms, ${cold.answer.overwrite ? '바로 찍고 통과' : `물음 (${/묻는다: (.*)\)$/.exec(cold.answer.reason)?.[1]})`}\n  뒤에서 처음 찍기: ${Math.round(warm)} ms, 보관 ${mb(store)}, 디스크에서 줄어든 자리 약 ${mb(taken)}\n  훅, 바뀐 것 없음: ${shown(same)}, 끔보다 ${more(same)}\n  훅, 10개 바뀜: ${shown(edited)}, 끔보다 ${more(edited)}, 보관 늘어난 양 ${mb(weigh(join(lazyel, 'undo')) - store)}\n  물음: ${asked}/${RUNS * 2}`);
  } finally { rmSync(box, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }); }
}
