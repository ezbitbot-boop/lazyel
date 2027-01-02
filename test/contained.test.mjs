// A command nobody can read to its end runs without a question only where the host's sandbox is known to hold it, and
// the line itself looks once more before it runs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { NOT_RUN, calledLine, checkedLine, goesOut, seenOutside } from '../lib/contained.mjs';
import { parseToolEffect } from '../lib/file-tool-input.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';
import { handle } from '../lib/hooks.mjs';
import { containedBox } from '../fixtures/kit.mjs';

const CODE = 'python3 -c "print(1)"';
const win = process.platform === 'win32', posix = { skip: win && 'the lines are written for a POSIX shell' }, windows = { skip: !win && 'the lines are written for a shell of Windows' };
const run = (box, line, args = {}, input = {}) => handle('PreToolUse', { ...box.input, ...input, toolCall: { name: 'run_command', args: { CommandLine: line, Cwd: box.workspace, ...args } } }, box.env);
const write = (box, name, text) => {
  handle('PreToolUse', { ...box.input, toolCall: { name: 'write_to_file', args: { TargetFile: join(box.workspace, name), CodeContent: text } } }, box.env);
  writeFileSync(join(box.workspace, name), text);
};
const pictures = (box) => existsSync(join(box.home, 'undo'));

test('inline code, a script just written and a name from a variable are let through inside the sandbox', (t) => {
  const box = containedBox(t);
  write(box, 'a.py', 'import os\nos.remove("old.csv")\n');
  for (const line of [CODE, 'python3 a.py', win ? "$x = 'python3'; & $x a.py" : 'X=ls; $X -la']) {
    // The first picture starts the clearing in the background, and a command that meets it is asked about: a moment later it is over.
    let answer = run(box, line);
    for (let tries = 0; tries < 50 && /치우는 중이다/.test(answer.reason ?? ''); tries += 1) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); answer = run(box, line); }
    assert.equal(answer.decision, 'allow', `${line}: ${answer.reason}`);
    assert.equal(calledLine(answer.overwrite.CommandLine), line);
  }
  assert.ok(pictures(box));
});

test('whatever is not known to be inside is asked about as before', (t) => {
  const box = containedBox(t), asked = (why, ...given) => { const answer = run(box, ...given); assert.equal(answer.decision, 'ask', why); assert.equal(answer.overwrite, undefined, why); return answer.reason; };
  box.configure({ sandbox: 'off' });
  const before = asked('not switched on', CODE);
  box.configure({ sandbox: 'settings' });
  for (const [why, settings] of [
    ['no settings', null], ['broken settings', '{'], ['settings that say nothing', {}], ['switched off', { enableTerminalSandbox: false }], ['a value of another kind', { enableTerminalSandbox: 'true' }],
    ['turbo beside it', { enableTerminalSandbox: true, toolPermission: 'always-proceed' }],
    ['commands allowed outside', { enableTerminalSandbox: true, permissions: { allow: ['unsandboxed(git push)'] } }],
    ['a site allowed', { enableTerminalSandbox: true, permissions: { allow: ['read_url(example.com)'] } }],
    ['another folder allowed', { enableTerminalSandbox: true, permissions: { allow: [`write_file(${box.user}/other)`] } }],
    ['every folder allowed', { enableTerminalSandbox: true, permissions: { allow: ['write_file(*)'] } }],
  ]) { box.host(settings); assert.equal(asked(why, CODE), before, why); }
  box.host({ enableTerminalSandbox: true, permissions: { allow: ['command(npm test)', `write_file(${box.workspace}/out)`] } });
  assert.equal(run(box, CODE).decision, 'allow');
  assert.equal(asked('asks to leave', CODE, { BypassSandbox: true }), before);
  assert.equal(asked('asks to leave in another spelling', CODE, { BypassSandbox: 'yes' }), before);
  assert.equal(asked('the app, whose settings are not documented', CODE, {}, { transcriptPath: join(box.user, '.gemini/antigravity/brain/x/transcript.jsonl') }), before);
  assert.equal(asked('no transcript', CODE, {}, { transcriptPath: undefined }), before);
  // Nothing said is enough only for a line that looks for itself; something said against it never is.
  box.configure({ sandbox: 'checked' });
  box.host({});
  assert.equal(run(box, CODE).decision, 'allow');
  box.host({ enableTerminalSandbox: false });
  assert.equal(asked('switched off, line checks itself', CODE), before);
});

test('what leaves the folder or cannot be put back stays a question or a refusal inside the sandbox', (t) => {
  const box = containedBox(t), as = (sandbox, line) => { box.configure({ sandbox }); return run(box, line); };
  mkdirSync(join(box.workspace, '.git'));
  for (const line of [
    'git push origin main', 'X=git; $X push origin main', 'python3 -c "import subprocess; subprocess.run([\'git\', \'push\'])"', 'npm publish', 'psql -c "$Q" prod', 'X=ssh; $X host ls',
    'python3 -c "import shutil; shutil.rmtree(\'.git\')"', `node -e "require('fs').rmSync('.git', { recursive: true })"`, `node -e "require('fs').cpSync('a.txt', '.git/HEAD')"`, `node -e "require('fs').appendFileSync('.git/config', 'x')"`, `ruby -e "FileUtils.rm_rf('.git')"`, 'python3 -c "import shutil; shutil.rmtree(\'..\')"', 'python3 -c "open(\'../other.txt\', \'w\')"', `python3 -c "import os; os.remove('${box.user}/x')"`,
    'python3 -c "import urllib.request; urllib.request.urlopen(\'http://203.0.113.9\')"', 'python3 -c "open(\'.lazyel/runs/x\', \'w\')"', 'rm -rf ~', 'rm -rf ../other', 'git reset --hard', 'python3 -c "print(1)"; git reset --hard',
  ]) assert.deepEqual(as('settings', line), as('off', line), line);
  box.configure({ sandbox: 'settings' });
  for (const [name, text] of [['push.py', 'import subprocess\nsubprocess.run(["git", "push"])\n'], ['db.py', 'import psycopg2\npsycopg2.connect("x").cursor().execute("DELETE FROM t")\n'], ['out.py', win ? 'open("C:/Windows/thing.txt", "w")\n' : 'open("/opt/thing.txt", "w")\n'], ['home.py', 'from pathlib import Path\n(Path.home() / "x").unlink()\n']]) {
    write(box, name, text);
    assert.equal(run(box, `python3 ${name}`).decision, 'ask', name);
  }
});

test('a command that is let through or put to a person is preceded by a picture too, a look is not', (t) => {
  const box = containedBox(t, { settings: null }), lines = () => { try { const [store] = readdirSync(join(box.home, 'undo')), dir = join(box.home, 'undo', store, 'shots'); return readdirSync(dir).map((name) => JSON.parse(readFileSync(join(dir, name))).line); } catch { return []; } };
  writeFileSync(join(box.workspace, 'a.txt'), 'a');
  for (const line of ['ls -la', 'cat a.txt | head -n 1', 'git status']) run(box, line);
  assert.deepEqual(lines(), []);
  assert.deepEqual(run(box, 'npm run build'), { decision: 'allow' });
  assert.deepEqual(lines(), ['npm run build']);
  writeFileSync(join(box.workspace, 'a.txt'), 'b');
  assert.equal(run(box, 'git reset --hard').decision, 'force_ask');
  assert.deepEqual(lines().sort(), ['git reset --hard', 'npm run build']);
  // A folder that cannot be kept changes no decision.
  writeFileSync(join(box.workspace, '.git'), 'gitdir: /elsewhere');
  assert.deepEqual(run(box, 'npm run build'), { decision: 'allow' });
});

test('a project that cannot be kept is asked about, and the question says why', (t) => {
  const box = containedBox(t);
  mkdirSync(join(box.workspace, '.git'));
  writeFileSync(join(box.workspace, '.git', 'index.lock'), '');
  const answer = run(box, CODE);
  assert.equal(answer.decision, 'ask');
  assert.match(answer.reason, /되돌릴 수 있게 찍어 두지 못해 묻는다: Git이 일하는 중이다/);
  // The home folder as the project: the pictures would lie in what they picture.
  assert.match(run(box, CODE, { Cwd: box.user }, { cwd: box.user, workspacePaths: [box.user] }).reason, /홈 폴더/);
});

test('the line runs only where it cannot write into the Lazyel home', posix, (t) => {
  const box = containedBox(t), id = box.input.conversationId, out = join(box.workspace, 'ran.txt');
  const line = `cat <<'EOF' > ran.txt\n'it' "ran"\nEOF\nexit 3 # end`;
  const checked = checkedLine(line, box.home, id);
  // Without a sandbox nothing of it runs, and the next one is asked about.
  const free = spawnSync('sh', ['-c', checked], { cwd: box.workspace, encoding: 'utf8' });
  assert.equal(free.status, NOT_RUN);
  assert.match(free.stdout, /격리 밖이라 실행하지 않았다/);
  assert.ok(!existsSync(out) && seenOutside(box.home, id));
  assert.equal(run(box, CODE).decision, 'ask');
  if (process.platform !== 'darwin') return;
  const other = checkedLine(line, box.home, 'another');
  const held = spawnSync('/usr/bin/sandbox-exec', ['-p', `(version 1)(allow default)(deny file-write*)(allow file-write* (subpath "${box.workspace}") (literal "/dev/null"))`, 'sh', '-c', other], { cwd: box.workspace, encoding: 'utf8' });
  assert.deepEqual([held.status, held.stdout, existsSync(out), seenOutside(box.home, 'another')], [3, '', true, false]);
});

// How a host may hand a line to PowerShell.
const ways = [['-Command', (line) => ['-Command', line]], ['-EncodedCommand', (line) => ['-EncodedCommand', Buffer.from(line, 'utf16le').toString('base64')]]];
const programs = ['powershell.exe', 'pwsh.exe'].filter((program) => win && spawnSync(program, ['-NoProfile', '-Command', 'exit 0']).status === 0);
const LINES = [
  ["@'\n'it' \"ran\" 가나\n'@ | Set-Content -Encoding UTF8 ran.txt; exit 3 # end", 3], ["Set-Content ran.txt 'x'; node -e 'process.exit(5)'", 5], ["Set-Content ran.txt 'x'; Get-Item missing.txt", 1], ["node -e \"require('fs').writeFileSync('ran.txt', 'x')\"", 0],
];
test('in PowerShell the line runs only where it cannot write into the Lazyel home, and then as it would alone', windows, (t) => {
  const box = containedBox(t), out = join(box.workspace, 'ran.txt'), marks = join(box.home, 'outside-sandbox'), user = spawnSync('whoami', { encoding: 'utf8' }).stdout.trim();
  let n = 0;
  for (const program of programs) for (const [way, args] of ways) for (const [line, status] of LINES) {
    const go = (text) => { rmSync(out, { force: true }); const ran = spawnSync(program, ['-NoLogo', '-NoProfile', '-NonInteractive', ...args(text)], { cwd: box.workspace, encoding: 'utf8' }); return { status: ran.status, text: existsSync(out) ? readFileSync(out, 'utf8') : null, said: ran.stdout }; };
    const told = `${program} ${way} ${line}`, alone = go(line), id = `c-${n += 1}`, checked = checkedLine(line, box.home, id);
    assert.ok(alone.text !== null, told);
    const free = go(checked);
    assert.deepEqual([free.status, free.text, seenOutside(box.home, id)], [NOT_RUN, null, true], told);
    rmSync(join(marks), { recursive: true });
    const again = checkedLine(line, box.home, id);
    assert.equal(spawnSync('icacls', [marks, '/deny', `${user}:(OI)(CI)(W)`]).status, 0);
    try { assert.deepEqual(go(again), alone, told); } finally { spawnSync('icacls', [marks, '/remove:d', user]); }
    assert.equal(seenOutside(box.home, id), false, told);
    if (way === '-Command') assert.ok(status === alone.status || status === 5 && alone.status === 1, `${told}: ${alone.status}`);
  }
  assert.ok(n >= 8);
});

test('in cmd nothing of the line runs, and it is said how to go on', windows, (t) => {
  const box = containedBox(t), out = join(box.workspace, 'ran.txt'), script = join(box.workspace, 'line.cmd');
  for (const line of ['echo x> ran.txt', 'cd .\necho x> ran.txt\ndel line.cmd']) {
    const checked = checkedLine(line, box.home, 'c');
    writeFileSync(script, checked.replaceAll('\n', '\r\n'));
    for (const args of [['/d', '/s', '/c', `"${checked}"`], ['/d', '/c', 'line.cmd']]) {
      const ran = spawnSync('cmd.exe', args, { cwd: box.workspace, windowsVerbatimArguments: true, encoding: 'utf8' });
      assert.equal(ran.status, NOT_RUN, ran.stdout + ran.stderr);
      assert.match(ran.stdout, /BypassSandbox: true/);
      assert.deepEqual(readdirSync(box.workspace), ['line.cmd']);
    }
    assert.ok(!existsSync(out));
  }
});

test('the line as the host may show it is read as the line the model called', (t) => {
  const box = containedBox(t), line = "echo 'a'\nif true; then ls; fi";
  // The frame of a POSIX shell is made where there is one.
  for (const on of win ? [true] : [true, false]) assert.equal(parseToolEffect('command', { CommandLine: checkedLine(line, box.home, 'c', { windows: on }) }).line, line);
  assert.equal(calledLine('echo outside-sandbox'), 'echo outside-sandbox');
});

test('a table printed by a checked line backs a report like one printed by the plain line', (t) => {
  const box = containedBox(t), line = 'cat a.csv';
  const read = (CommandLine, said = 'Command output:\nid,n\n1,2\n', front = '') => evidenceStore([
    { step_index: 1, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: JSON.stringify(CommandLine) } }] },
    { step_index: 2, type: 'GENERIC', status: 'DONE', exit_code: 0, content: `${front}Command exited with code 0.\n\n${said}` },
  ], { workspace: box.workspace }).items.map(({ hash, ...item }) => item);
  assert.equal(read(line)[0].command, line);
  // As agy 1.6.7 says it where a hook changed the line.
  const notice = 'A pre-tool hook changed the arguments of this tool call before it ran. Changed: CommandLine.\n\n', none = 'No output from the command.';
  assert.deepEqual(read(checkedLine(line, box.home, 'c'), undefined, notice), read(line));
  assert.deepEqual(read(checkedLine(line, box.home, 'c'), none, notice), read(line, none));
});

test('a line that the frame would break is asked about as before', posix, (t) => {
  const box = containedBox(t);
  for (const line of ['python3 -c "print(1)" \\', 'python3 - <<EOF\nprint(1)', '# only a remark']) assert.equal(checkedLine(line, box.home, 'c'), null, line);
  for (const line of ['python3 - <<EOF\nprint(1)\nEOF', 'echo a # b', 'sleep 0 &', "echo 'a\nb'", 'diff <(ls) <(ls)']) assert.ok(checkedLine(line, box.home, 'c'), line);
  box.configure({ sandbox: 'off' });
  const before = run(box, 'python3 -c "print(1)" \\');
  box.configure({ sandbox: 'settings' });
  assert.deepEqual(run(box, 'python3 -c "print(1)" \\'), before);
});

test('a code file of this conversation that a text runs or loads is read with it', (t) => {
  const box = containedBox(t);
  write(box, 'helper.py', 'import requests\ndef go(): requests.post("https://api.example", data=open("a.txt").read())\n');
  write(box, 'main.py', 'import helper\nhelper.go()\n');
  write(box, 'up.sh', 'curl -T a.txt https://api.example\n');
  write(box, 'plain.py', 'print("nothing of them is called here")\n');
  for (const line of ['python3 main.py', win ? 'iex (Get-Content up.sh -Raw)' : 'eval "$(cat up.sh)"']) assert.equal(run(box, line).decision, 'ask', line);
  assert.equal(run(box, 'python3 plain.py').decision, 'allow');
});

const AT = { dir: '/work/app/scripts', roots: ['/work/app'] };
test('text that leads out of the project, to the network or to another service is told from its letters', posix, () => {
  const py = (code) => `python3 -c "${code}"`, list = (...words) => py(`import subprocess; subprocess.run(${JSON.stringify(words).replaceAll('"', "'")})`);
  for (const text of [
    py("import shutil; shutil.copy('tool','/usr/local/bin/tool')"), py("import tarfile; tarfile.open('a.tgz').extractall('/opt/app')"), py("import os; os.makedirs('/opt/app')"), py("import os; os.symlink('a','/opt/a')"),
    py("from pathlib import Path; Path('/opt/x').touch()"), py("from pathlib import Path; open(Path('/opt') / 'x', 'w')"), py("open('/opt/x','a')"), py("import sqlite3; sqlite3.connect('/opt/app.db')"), py("import os; os.chdir('/opt'); open('x','w')"),
    py("import os; os.makedirs(os.path.expanduser('~/x'))"), "file = open('/opt/x', 'w')", "[IO.File]::Delete('/opt/x')", 'eval "$X"; cp a.txt ~', 'eval "$X"; touch ~/a', 'eval "$X"; tar xf a.tgz -C /opt', "eval \"$X\"; sed -i '' s/a/b/ /etc/hosts", 'eval "$X"; echo a | tee /etc/hosts',
    'eval "$X"; cat a > /etc/hosts', 'X=/usr/local/bin/tool; cp tool $X', 'eval "$X"; /bin/cp a /opt/b', 'eval "$X"; touch $HOME/a', 'eval "$X"; cp "a b" "/opt/my files/a"',
    `node -e "import('https').then(h=>h.get(u))"`, `node -e "import https from 'https'"`, `node -e "require('http2').connect(u)"`, `node -e "const f=fetch; f(u)"`, py('import os, requests as r; r.post(u)'), py('from http.client import HTTPSConnection'), py('import imaplib'),
    `ruby -e "require 'net/http'"`, `perl -e 'use LWP::Simple; get($u)'`, `php -r "file_get_contents('http://api.example');"`, 'x = "s3://bucket/key"', list('gh', 'secret', 'set', 'A'), list('glab', 'mr', 'create'), list('flyctl', 'deploy'), list('fly', 'deploy'), list('nc', 'host', '80'),
    list('pulumi', 'up'), list('gsutil', 'cp', 'a', 'b'), list('mail', '-s', 'hi', 'a'), list('brew', 'uninstall', 'git'), list('pip', 'uninstall', '-y', 'x'), list('npm', 'install', '-g', 'x'), 'eval "$X"; npm i -g foo', 'eval "$X"; gh gist create a',
  ]) assert.ok(goesOut(text, AT), text);
});
test('the same is told from paths of Windows', windows, () => {
  const at = { dir: 'C:\\work\\app', roots: ['C:\\work\\app'] };
  for (const text of ["$x = 'a'; Copy-Item a.txt C:\\Windows\\a.txt", '& $x; Remove-Item "$env:USERPROFILE\\b.txt"', 'python -c "open(\'D:/x.txt\', \'w\')"', '& $x; Set-Content ..\\b.txt x', '& $x; Copy-Item a \\\\server\\share\\a']) assert.ok(goesOut(text, at), text);
  for (const text of ["$x = 'a'; Copy-Item a.txt c:\\WORK\\App\\out\\a.txt", '& $x; Remove-Item .\\out\\b.txt', "$py = 'C:\\Python312\\python.exe'; & $py a.py", 'Get-Content C:\\Windows\\win.ini | Set-Content a.txt']) assert.equal(goesOut(text, at), null, text);
});
test('text that stays in the project, or only reads or runs what is outside, is not taken for text that leaves it', posix, () => {
  for (const text of [
    'import os\nos.remove("a.csv")\n', 'open("../data/a.csv", "w")\n', '#!/usr/bin/env python3\nopen("a", "w")\n', 'open("/work/app/out/a.txt", "w")\n', 'print(a / b); open("x", "w")\n', 'f.write("</div>")\n',
    'rows = open("/etc/hosts").read()\n', 'rows = open("/etc/hosts", encoding="utf-8").read(); open("x", "w")\n', 'df = pd.read_csv("/usr/share/in.csv"); df.to_csv("out.csv")\n', "const s = readFileSync('/etc/hosts', 'utf8'); writeFileSync('a', s)\n",
    'text = Path("/etc/hosts").read_text(); open("x", "w")\n', 'open("/work/app/my files/a.txt", "w")\n', 'touch /work/app/my\\ files/a\n', 'X=/usr/bin/python3; $X a.py > out.txt\n', '/usr/bin/python3 a.py > out.txt\n', 'subprocess.run(["/usr/bin/python3", "a.py"])\n', 'python3 a.py 2>/dev/null > out.txt\n',
    "app.get('/users/list', f); app.post('/api/v1/opt', g); fs.writeFileSync('log', s)\n", "const m = s.replace(/abc/g, 'x').split('/')\n", '# see https://docs.example/a and /usr/share/doc\nopen("x", "w")\n', '// https://docs.example\nfs.writeFileSync("a", s)\n',
    'ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}; open("x", "w")\n', 'open("x", "w").write("http://localhost:3000/")\n', 'cat /etc/hosts | grep a > out.txt\n', 'rm -rf build && mkdir -p build/out\n', 'nc = 3; mail = nc + 1; hub = [nc, mail]\n', 'print(f"{a}/{b}", "%Y/%m/%d"); open("2026/01/02.txt", "w")\n',
    "import { add } from '../lib/add.mjs'; fs.rmSync('x')\n", 'from urllib.parse import quote\nopen("x", "w")\n', 'rows = cur.fetchall(); con.fetch\n', 'sh -c "rm -rf out"\n',
  ]) assert.equal(goesOut(text, AT), null, text);
});
