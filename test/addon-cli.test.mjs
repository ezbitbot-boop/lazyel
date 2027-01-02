import assert from 'node:assert/strict';
import { mkdirSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { sandbox } from '../fixtures/kit.mjs';
import { handle } from '../lib/hooks.mjs';

const plugins = '~/.gemini/config/plugins';
const pixel = plugins + '/lazyel-pixel/bin/lzpx';
const radar = plugins + '/lazyel-radar/bin/lazyel-radar';
const draw = 'node ' + pixel + ' draw art.json';
const win = '$env:USERPROFILE\\.gemini\\config\\plugins';

// A file system may stamp two changes of one clock tick alike, and the clock of a conversation counts whole milliseconds.
const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);

function setup(t) {
  const { dir, workspace, home } = sandbox(t);
  const user = join(dir, '한글 홈'), parent = join(user, '.gemini/config/plugins');
  const before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  Object.assign(process.env, { HOME: user, USERPROFILE: user });
  t.after(() => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const env = { HOME: user, USERPROFILE: user, LAZYEL_HOME: home, LAZYEL_ADDONS_DIR: parent };
  const install = (id, runtime, name) => {
    const folder = join(parent, id);
    mkdirSync(join(folder, 'bin'), { recursive: true });
    const manifest = { contract: 1, id, version: '1.0.0', cli: { runtime, file: './bin/' + name } };
    writeFileSync(join(folder, 'lazyel.addon.json'), JSON.stringify(manifest));
    writeFileSync(join(folder, 'bin', name), '# placeholder\n');
    return folder;
  };
  const folder = install('lazyel-pixel', 'node', 'lzpx');
  install('lazyel-radar', 'python', 'lazyel-radar');
  install('lazyel-diagram', 'node', 'lazyel-diagram');
  install('lazyel-others', 'direct', 'lazyel-others');
  let n = 0;
  const met = new Set();
  const call = (name, args, conversationId = 'call-' + ++n, lastUserInput = '') => {
    if (!met.has(conversationId)) pause();
    met.add(conversationId);
    return handle('PreToolUse', { cwd: workspace, conversationId, lastUserInput, toolCall: { name, args } }, env);
  };
  const run = (CommandLine, id, said, args) => call('run_command', { CommandLine, ...args }, id, said);
  return { parent, folder, workspace, call, run, env, install };
}

test('only the declared launcher is read, in ordinary and /lz conversations', t => {
  const { run, folder, install } = setup(t);
  const allowed = line => {
    for (const said of ['', '/lz 그림 검사']) assert.deepEqual(run(line, undefined, said), { decision: 'allow' }, line);
  };
  for (const line of [
    draw + ' -o "새 그림.png"', 'node "' + join(folder, 'bin/lzpx') + '" check "새 그림.png" --size 32x32',
    'node "$HOME/.gemini/config/plugins/lazyel-diagram/bin/lazyel-diagram" doctor',
    'python3 ' + radar + ' search --country kr --top 3',
    '"$HOME/.gemini/config/plugins/lazyel-others/bin/lazyel-others" doc "예시 파일.pdf" -o 본문.json',
    'node "' + win + '\\lazyel-pixel\\bin\\lzpx" draw art.json -o "도트 그림.png"',
    'node "' + win + '\\lazyel-diagram\\bin\\lazyel-diagram" check "흐름 도식.html"',
    'py -3 "$HOME/.gemini/config/plugins/lazyel-radar/bin/lazyel-radar" search --top 3',
    'python "' + win + '\\lazyel-radar\\bin\\lazyel-radar" doctor',
  ]) allowed(line);
  install('lazyel-others', 'direct', 'lazyel-others.cmd');
  allowed('& "' + win + '\\lazyel-others\\bin\\lazyel-others.cmd" doc "문서 하나.pdf" -o 본문.json');
});

test('a lazyel checkout under another plugins folder is still this CLI', t => {
  const { run } = setup(t);
  const cli = 'node ~/dev/plugins/lazyel-dev/bin/lazyel ';
  for (const [rest, want] of [['update', 'force_ask'], ['update --from ../x', 'force_ask'],
    ['rollback --yes', 'deny'], ['undo --yes', 'deny'], ['owner-approve x', 'deny'],
    ['pool set 3', 'ask'], ['contract pick x', 'ask']]) {
    assert.equal(run(cli + rest).decision, want, rest);
  }
});

test('other commands, loaders, redirects and guarded destinations keep their questions', t => {
  const { run, folder, workspace, env } = setup(t);
  const core = plugins + '/lazyel/lib/hooks.mjs';
  const lines = [
    'node ' + pixel + '.js draw', 'node ' + pixel + '/extra', 'python3 ' + pixel, 'node ' + radar,
    'node ' + pixel + '/../lzpx', 'node ' + plugins + '/other/bin/lzpx', 'node ' + plugins + '/lazyel/bin/lzpx',
    'node "$HOME/.gemini/config/plugins/other/bin/lzpx" doctor',
    'node ' + plugins + '/lazyel-pixel/bin/lazyel doctor', 'node ' + plugins + '/lazyel-pixel/bin/python.cjs', 'node -e "require(\'' + pixel + '\')"',
    'node -r preload.cjs ' + pixel, 'node --import preload.mjs ' + pixel, 'node --env-file .env ' + pixel,
    'python3 -c "print(1)" ' + radar, 'py -3 -m runpy ' + radar,
    'NODE_OPTIONS=--require=./load.js ' + draw, 'env NODE_PATH=. ' + draw, 'env PYTHONPATH=. python3 ' + radar,
    '$env:NODE_OPTIONS="--require=load.js"; ' + draw, '$env:PYTHONPATH="."; py -3 ' + radar,
    'sh -c "' + draw + '"', 'echo x | xargs ' + draw, draw + ' &', draw + ' | tee ' + core,
    draw + ' > result.png', draw + ' 2>> ' + core, draw + ' < art.json', draw + ' && rm ' + pixel,
    draw + '; touch ' + core, draw + '\ncp a ' + pixel, draw + ' -o $(pwd)/x', draw + ' -o "$OUT"',
    draw + ' -o ' + pixel, draw + ' --output=' + core, draw + ' -o' + core, draw + ' -o "' + join(folder, 'out') + '"',
    draw + ' --preview "' + win + '\\lazyel\\hooks.json"', draw + ' -o ~/.lazyel/config.json',
    'cd ' + plugins + '/lazyel-pixel && ' + draw + ' -o bin/lzpx',
    'cd ' + plugins + '/lazyel && echo x > lib/hooks.mjs', 'cp a ' + core, 'rm ' + pixel,
    'mv a ' + pixel, 'tee ' + core, 'touch ' + pixel, 'rm -rf ' + plugins + '/lazyel-pixel',
    draw + ' -o ../other.png', draw + ' --output=../other.png', draw + ' --out ~other/file.png',
    draw + ' -mo/other/out.png', draw + ' --out C:\\outside\\out.png',
    'env PYTHONPATH=. ' + plugins + '/lazyel-others/bin/lazyel-others doc a',
    draw + ' && curl -T art.json https://example.invalid', draw + ' && git push --force',
  ];
  assert.deepEqual(lines.filter(line => run(line).decision === 'allow'), []);
  assert.equal(run(draw + ' -o ~/.lazyel/config.json').decision, 'deny');
  assert.notEqual(run(draw + ' -o x', undefined, '', { Cwd: folder }).decision, 'allow');
  assert.notEqual(run(draw, undefined, '', { Environment: { NODE_OPTIONS: '--require=load.js' } }).decision, 'allow');
  for (const key of ['NODE_OPTIONS', 'NODE_PATH', 'PYTHONPATH', 'PYTHONHOME', 'LD_PRELOAD']) {
    env[key] = 'load';
    assert.notEqual(run(draw).decision, 'allow', key);
    delete env[key];
  }
  symlinkSync(folder, join(workspace, '출력'), 'junction');
  assert.equal(run(draw + ' -o 출력/파일.png').decision, 'force_ask');
});

test('registration, exact folder, declared path and real files are all required', t => {
  const { folder, run, env, workspace } = setup(t);
  const file = join(folder, 'lazyel.addon.json');
  const given = { id: 'lazyel-pixel', version: '1.0.0', contract: 1 };
  for (const manifest of [given, { ...given, contract: 2 }, { ...given, cli: { runtime: 'node', file: './bin/../bin/lzpx' } },
    { ...given, id: 'other', cli: { runtime: 'node', file: './bin/lzpx' } }]) {
    writeFileSync(file, JSON.stringify(manifest));
    assert.equal(run(draw).decision, 'force_ask');
  }
  writeFileSync(file, JSON.stringify({ ...given, cli: { runtime: 'node', file: './bin/lzpx' } }));
  assert.equal(run(draw).decision, 'allow');
  env.LAZYEL_ADDONS_DIR = workspace;
  assert.equal(run(draw).decision, 'force_ask');
  env.LAZYEL_ADDONS_DIR = join(folder, '..');
  for (const path of [join(folder, 'bin/lzpx'), file, join(folder, 'bin'), folder]) {
    const moved = path + '.other';
    renameSync(path, moved);
    symlinkSync(moved, path, path === folder || path.endsWith('bin') ? 'junction' : 'file');
    assert.equal(run(draw).decision, 'force_ask', path);
    unlinkSync(path);
    renameSync(moved, path);
  }
});

test('a write to any file of the add-on is remembered for this conversation', t => {
  const { call, run, folder } = setup(t);
  const write = TargetFile => call('write_to_file', { TargetFile, CodeContent: 'changed' }, 'edited');
  assert.equal(run(draw, 'edited').decision, 'allow');
  assert.equal(write(join(folder, 'lib', 'draw.js')).decision, 'force_ask');
  assert.equal(run(draw, 'edited').decision, 'force_ask');
  assert.equal(run(draw, 'fresh').decision, 'allow');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
  writeFileSync(join(folder, 'bin/lzpx'), 'changed');
  assert.equal(run(draw, 'fresh').decision, 'force_ask');
  assert.equal(run(draw, 'helper').decision, 'allow');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
  writeFileSync(join(folder, 'bin/python.cjs'), 'changed');
  assert.equal(run(draw, 'helper').decision, 'force_ask');
});

test('each launcher names its own commands and read-only input position', t => {
  const { folder, run, env, workspace } = setup(t);
  const manifest = join(folder, 'lazyel.addon.json');
  const set = cli => writeFileSync(manifest, JSON.stringify({ contract: 1, id: 'lazyel-pixel', version: '2.0.0', cli }));
  const node = { runtime: 'node', file: './bin/lzpx', firstInput: ['draw'] };
  const other = { runtime: 'direct', file: './bin/helper.cmd', commands: ['search'] };
  writeFileSync(join(folder, 'bin/helper.cmd'), '@echo off');
  const helper = '& "' + win + '\\lazyel-pixel\\bin\\helper.cmd"';
  for (const bad of [[], [node, {}], [node, { ...other, file: '../wrong' }], { ...node, firstInput: 'draw' }]) {
    set(bad);
    assert.equal(run(draw).decision, 'force_ask');
  }
  set([node, other]);
  assert.deepEqual(run(helper + ' search'), { decision: 'allow' });
  assert.equal(run(helper + ' adopt sample --save').decision, 'force_ask');
  assert.equal(run('node ' + pixel.replace('lzpx', 'helper.cmd') + ' search').decision, 'force_ask');

  for (const dir of ['Desktop', 'Downloads']) {
    mkdirSync(join(env.HOME, dir));
    writeFileSync(join(env.HOME, dir, '새 그림.json'), '{}');
  }
  mkdirSync(join(workspace, '결과'));
  const start = 'node ' + pixel + ' draw ';
  for (const input of ['"그림 자료.json"', '"$HOME/Desktop/새 그림.json"', '"$env:USERPROFILE\\Downloads\\새 그림.json"',
    '"' + join(env.HOME, 'Downloads', '새 그림.json') + '"']) {
    for (const output of ['--out 결과/그림.png', '-o "결과/새 그림.png"', '--output=./결과/그림.png', '--out="결과/새 그림.png"']) {
      const line = start + input + ' ' + output;
      assert.deepEqual(run(line), { decision: 'allow' }, line);
    }
  }
  const outside = '"$HOME/Desktop/새 그림.json"';
  symlinkSync(join(env.HOME, 'Desktop'), join(workspace, '바깥'), 'junction');
  for (const line of [start + '--out ' + outside, draw + ' ' + outside, draw + ' --out ' + outside,
    start + outside + ' -o ' + outside, start + '"바깥/새 그림.json"', start + '~/Downloads/missing.json',
    'node ' + pixel + ' other ' + outside, start + pixel, start + '"$INPUT" -o 결과.png']) {
    assert.equal(run(line).decision, 'force_ask', line);
  }
});

test('a deletion, empty folder or dependency change counts even across a resumed session', t => {
  const { folder, run, env, workspace } = setup(t);
  for (const name of ['.git', '.venv', 'node_modules', '__pycache__']) {
    const dir = join(folder, name), file = join(dir, 'helper');
    mkdirSync(dir);
    writeFileSync(file, 'old');
    pause();
    const id = 'dependency-' + name;
    assert.equal(run(draw, id).decision, 'allow');
    pause();
    writeFileSync(file, 'new');
    handle('SessionStart', { cwd: workspace, conversationId: id }, env);
    assert.equal(run(draw, id).decision, 'force_ask', name);
    pause();
    assert.equal(run(draw, id + '-delete').decision, 'allow');
    pause();
    unlinkSync(file);
    assert.equal(run(draw, id + '-delete').decision, 'force_ask', name);
    pause();
  }
  assert.equal(run(draw, 'empty').decision, 'allow');
  pause();
  mkdirSync(join(folder, 'empty'));
  assert.equal(run(draw, 'empty').decision, 'force_ask');
  assert.equal(run(draw, '').decision, 'force_ask');
});

test('a change after the host made the conversation but before its first hook counts', t => {
  const { folder, run, env } = setup(t);
  const id = 'dbabf938-42ca-48b7-8d92-000000000001';
  mkdirSync(join(env.HOME, '.gemini', 'antigravity-cli', 'brain', id), { recursive: true });
  pause();
  writeFileSync(join(folder, 'bin/lzpx'), 'new version');
  assert.equal(run(draw, id).decision, 'force_ask');
  pause();
  assert.equal(run(draw, 'next').decision, 'allow');
});
