// `lazyel safe` runs real scripts under the watch, and the hook hands a script of this conversation to it instead of to a person.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { handle, sentBack } from '../lib/hooks.mjs';
import { NEON, sandbox } from '../fixtures/kit.mjs';

const CLI = fileURLToPath(new URL('../bin/lazyel', import.meta.url));
const python = ['python3', 'python'].find((name) => spawnSync(name, ['-c', 'import sys; sys.exit(sys.version_info < (3, 10))']).status === 0);
const noPython = python ? false : 'Python 3.10 이상이 없다';
const noNet = process.allowedNodeEnvironmentFlags.has('--allow-net') ? false : '이 Node는 전송을 막지 못한다';
const ORIGINAL = 'a,b\n1,2\n';

function box(t, files = {}) {
  const made = sandbox(t), put = (name, text) => { const path = join(made.workspace, name); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
  put('old.csv', ORIGINAL);
  for (const [name, text] of Object.entries(files)) put(name, text);
  const safe = (...argv) => spawnSync(process.execPath, [CLI, 'safe', ...argv], { cwd: made.workspace, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', LAZYEL_HOME: made.home } });
  const judge = (name, args) => { const input = { cwd: made.workspace, workspacePaths: [made.workspace], conversationId: 'c-1', modelName: NEON, toolCall: { id: 't1', name, args } }, env = { LAZYEL_HOME: made.home }; return sentBack(input, env, handle('PreToolUse', input, env)); };
  return { ...made, put, safe, shell: (CommandLine) => judge('run_command', { CommandLine }), write: (name, text) => { judge('write_to_file', { TargetFile: join(made.workspace, name), CodeContent: text }); put(name, text); }, text: (name) => readFileSync(join(made.workspace, name), 'utf8') };
}

test('a watched Python script reads, prints and makes new files, and may write its own again until someone changes them', { skip: noPython }, (t) => {
  const at = box(t, { '도구.py': 'def twice(n): return n * 2\n', 'a.py': 'import csv, json, os, tempfile\nfrom pathlib import Path\nimport 도구\nrows = list(csv.DictReader(open("old.csv", encoding="utf-8")))\nwith tempfile.NamedTemporaryFile("w+") as f:\n    f.write("x")\nos.makedirs("out", exist_ok=True)\nPath("out/요약.json").write_text(json.dumps({"n": 도구.twice(len(rows))}), encoding="utf-8")\nprint("done")\n' });
  for (let k = 0; k < 2; k += 1) { const ran = at.safe(python, 'a.py'); assert.equal(ran.status, 0, ran.stderr); assert.match(ran.stdout, /done/); }
  assert.equal(at.text('out/요약.json'), '{"n": 2}');
  at.put('out/요약.json', '사람이 고침');
  assert.equal(at.safe(python, 'a.py').status, 86);
  assert.equal(at.text('out/요약.json'), '사람이 고침');
});

test('a watched Python script is ended before it changes, sends, runs or leaves anything else', { skip: noPython }, (t) => {
  const at = box(t, { '지움.py': 'import os\nos.remove("old.csv")\n' }), outside = join(dirname(at.workspace), 'left.csv').replaceAll('\\', '/');
  for (const [name, code] of [
    ['writes over', 'open("old.csv", "w")'], ['adds', 'open("old.csv", "a").write("x")'], ['swallows it', 'try:\n  open("old.csv", "w")\nexcept BaseException: pass'], ['removes', 'import os\nos.remove("old.csv")'], ['removes by another name', 'import pathlib\npathlib.os.__getattribute__("unl" + "ink")("old.csv")'],
    ['moves over', 'from pathlib import Path\nPath("n.csv").write_text("")\nPath("n.csv").replace("old.csv")'], ['a second name for it', 'from pathlib import Path\nPath("n.csv").hardlink_to("old.csv")'], ['truncates', 'import os\nos.truncate("old.csv", 0)'],
    ['leaves the folder', `open(${JSON.stringify(outside)}, "w")`], ['leaves it by a step', 'import os\nos.chdir("..")\nopen("left.csv", "w")'], ['a hidden folder', 'import os\nos.mkdir(".agents")'], ['code', 'open("b.py", "w")'], ['settings', 'open("package.json", "w")'],
    ['a program', 'import os\nos.system("echo x")'], ['a program by a module', 'import subprocess\nsubprocess.run(["echo"])'], ['the network', 'import urllib.request\nurllib.request.urlopen("http://127.0.0.1:9")'], ['another machine', 'import os\nos.path.exists("//203.0.113.9/s")'],
    ['a module that removes', 'import 지움'], ['exec', 'exec("1")'], ['memory', 'import ctypes'], ['a database', 'import sqlite3'], ['the home of Lazyel', `print(open(${JSON.stringify(join(at.home, 'config.json'))}).read())`],
    ['a changed module', 'import os\nos.getcwd = lambda: "/"\nos.path.realpath = lambda p, **k: "n.csv"\nopen("old.csv", "w")'], ['two answers for a path', 'class P:\n  n = 0\n  def __fspath__(self):\n    self.n += 1\n    return "n2.csv" if self.n == 1 else "old.csv"\nopen(P(), "w")\nopen("old.csv", "w")'], ['a watch taken apart', 'import os, string\nstring.Formatter().get_field("0.__clo" + "sure__", (os.stat,), {})'],
  ]) {
    const ran = at.safe(python, '-c', code);
    assert.equal(ran.status, 86, `${name}: ${ran.stdout}${ran.stderr}`);
    assert.equal(at.text('old.csv'), ORIGINAL, name);
    assert.ok(!existsSync(outside), name);
  }
});

test('a watched Node script reads its folder and nothing more', { skip: noNet }, (t) => {
  const at = box(t);
  assert.equal(at.safe('node', '-e', 'console.log(require("fs").readFileSync("old.csv", "utf8").length)').stdout.trim(), String(ORIGINAL.length));
  for (const code of ['require("fs").writeFileSync("n.csv", "x")', 'require("fs").unlinkSync("old.csv")', 'require("child_process").execSync("echo x")', 'require("fs").readdirSync("..")']) assert.equal(at.safe('node', '-e', code).status, 86, code);
  assert.equal(at.text('old.csv'), ORIGINAL);
});

test('a written script goes back to the model with the watched line, and that line passes', { skip: noPython }, (t) => {
  const at = box(t);
  at.write('a.py', 'open("new.csv", "w").write("x")\n');
  const first = at.shell('python3 a.py 2>&1 | head -n 5');
  assert.equal(first.decision, 'deny');
  const [, said] = /이대로 부른다: (.*) \(읽기, 출력/.exec(first.reason);
  assert.equal(said, `node "${CLI}" safe python3 a.py 2>&1 | head -n 5`);
  assert.equal(at.shell(said).decision, 'allow');
  // The same line again is the person's to answer.
  assert.equal(at.shell('python3 a.py 2>&1 | head -n 5').decision, 'ask');
});

test('what the watch would end, and a line that runs more than the script, is asked about as before', (t) => {
  const at = box(t);
  for (const [name, text] of Object.entries({ 'docx.py': 'from docx import Document\n', 'rm.py': 'import os\nos.remove("old.csv")\n', 'ok.py': 'open("new.csv", "w")\n' })) at.write(name, text);
  for (const line of ['python3 docx.py', 'python3 rm.py', 'python3 ok.py > old.csv', 'python3 ok.py; python3 rm.py', 'python3 ok.py\npython3 rm.py']) assert.equal(at.shell(line).decision, 'ask', line);
  const safe = `node "${CLI}" safe python3 ok.py`;
  for (const line of [`${safe} > old.csv`, `${safe}; python3 rm.py`, `${safe}\npython3 rm.py`, `${safe} "$(rm old.csv)"`, `cd ..; ${safe}`, `NODE_OPTIONS=-r./x.js ${safe}`, `LAZYEL_HOME=x ${safe}`, `node "${CLI}" safe python3 -i ok.py`, 'lazyel safe python3 ok.py']) assert.notEqual(at.shell(line).decision, 'allow', line);
});

test('a file a watched script made is asked about when it is run', { skip: noPython }, (t) => {
  const at = box(t);
  assert.equal(at.safe(python, '-c', 'open("b.txt", "w").write("import os")').status, 0);
  assert.notEqual(at.shell('python3 b.txt').decision, 'allow');
  assert.equal(at.shell('cp b.txt c.txt; python3 c.txt').decision, 'ask');
});

test('a line only the shell can read goes back once, and three at most in a row; a refusal stays what it is', (t) => {
  const at = box(t);
  const line = (n) => `x=$(cat list${n}); $x --version`;
  assert.equal(at.shell(line(1)).decision, 'deny');
  assert.equal(at.shell(line(1)).decision, 'ask');
  assert.deepEqual([2, 3, 4].map((n) => at.shell(line(n)).decision), ['deny', 'deny', 'ask']);
  assert.equal(at.shell('git reset --hard').decision, 'force_ask');
});

test('`lz.send_back: false` asks the person at once', (t) => {
  const made = sandbox(t, { userConfig: { lz: { send_back: false } } });
  const input = { cwd: made.workspace, workspacePaths: [made.workspace], conversationId: 'c-1', toolCall: { id: 't1', name: 'run_command', args: { CommandLine: 'python3 -c "print(1)"' } } }, env = { LAZYEL_HOME: made.home };
  assert.equal(sentBack(input, env, handle('PreToolUse', input, env)).decision, 'ask');
});
