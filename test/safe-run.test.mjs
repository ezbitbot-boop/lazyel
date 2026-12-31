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

test('a script that goes wrong by itself shows its own error and ends as it would, and may run again', { skip: noPython }, (t) => {
  const at = box(t, { 'bug.py': 'rows = {"a": 1}\nprint(rows["금액"])\n', 'letters.py': 'print("a"\n', 'gone.py': 'open("없는 파일.csv")\n', 'part.py': 'import 없는부품\n', 'caught.py': 'import traceback\ntry:\n    1 / 0\nexcept ZeroDivisionError:\n    traceback.print_exc()\n', 'ask.py': 'import argparse\np = argparse.ArgumentParser()\np.add_argument("src")\np.parse_args()\n', 'exit.py': 'import sys\nsys.exit("끝")\n' });
  for (const [name, status, says] of [['bug', 1, /line 2[\s\S]*KeyError: '금액'/], ['letters', 1, /SyntaxError/], ['gone', 1, /FileNotFoundError/], ['part', 1, /ModuleNotFoundError/], ['caught', 0, /ZeroDivisionError/], ['ask', 2, /usage:[\s\S]*src/], ['exit', 1, /끝/]]) {
    // In UTF-8, as Python writes an error in the letters of the machine it runs on.
    const ran = at.safe(python, '-X', 'utf8', `${name}.py`);
    assert.equal(ran.status, status, `${name}: ${ran.stderr}`);
    assert.match(ran.stderr, says, name);
    assert.doesNotMatch(ran.stderr, /Lazyel|safe-run/, name);
  }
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

test('a written script goes back to the model with the watched line, and that line passes', { skip: noPython }, (t) => {
  const at = box(t);
  at.write('a.py', 'open("new.csv", "w").write("x")\n');
  const first = at.shell('python3 a.py 2>&1 | head -n 5');
  assert.equal(first.decision, 'deny');
  const [, said] = /이대로 부른다: (.*) \(읽기, 출력/.exec(first.reason);
  assert.equal(said, `node "${CLI}" safe python3 a.py 2>&1 | head -n 5`);
  assert.equal(at.shell(said).decision, 'allow');
  assert.match(at.shell('python3 a.py | tee -a log.txt').reason, /safe python3 a.py \(읽기.*나머지는/);
  // A script that was mended is another one; the same line and script again is the person's to answer.
  at.write('a.py', 'open("new2.csv", "w").write("x")\n');
  assert.equal(at.shell('python3 a.py 2>&1 | head -n 5').decision, 'deny');
  assert.equal(at.shell('python3 a.py 2>&1 | head -n 5').decision, 'ask');
});

test('what the watch would end, and a line that runs more than the script, is asked about as before', (t) => {
  const at = box(t);
  for (const [name, text] of Object.entries({ 'docx.py': 'from docx import Document\n', 'rm.py': 'import os\nos.remove("old.csv")\n', 'ok.py': 'open("new.csv", "w")\n' })) at.write(name, text);
  for (const line of ['python3 docx.py', 'python3 rm.py', 'python3 ok.py > old.csv', 'python3 ok.py; python3 rm.py', 'python3 ok.py\npython3 rm.py']) assert.equal(at.shell(line).decision, 'ask', line);
  for (const folder of ['sub', '-P', '~']) at.put(`${folder}/ok.py`, 'print(1)\n');
  at.put('bin/lazyel', '');
  const safe = `node "${CLI}" safe python3 ok.py`;
  for (const line of [safe, `cd sub; ${safe} 가-나.csv --limit 5`, `${safe} "사건 정리.csv"`, `${safe} "자료 (1).csv" C:/자료/a.csv "C:\\자료 둘\\a,b.csv" "10:30"`]) assert.equal(at.shell(line).decision, 'allow', line);
  for (const line of [`${safe} > old.csv`, `${safe}; python3 rm.py`, `${safe}\npython3 rm.py`, `${safe} "$(rm old.csv)"`, `cd ..; ${safe}`, `NODE_OPTIONS=-r./x.js ${safe}`, `LAZYEL_HOME=x ${safe}`, `node "${CLI}" safe python3 -i ok.py`, 'lazyel safe python3 ok.py',
    // Quotes two shells read differently, a program that only bears the name, a folder that is not where it says, and Node.
    `${safe} "\\" "; rm old.csv; : " "\\"`, `${safe} 'x & del ok.py & rem '`, `${safe} "a|b"`, `${safe} a%PATH%`, `cd sub; node ../bin/lazyel safe python3 ok.py`, 'node ./bin/lazyel safe python3 ok.py', `node ${CLI} safe python3 ok.py`,
    `node "${CLI}" safe "/usr/bin/python3" ok.py`, `node "${CLI}" safe ./python3 ok.py`, `cd -; ${safe}`, `cd ~; ${safe}`, `cd "~"; ${safe}`, `cd -P; ${safe}`, `cd sub/..; ${safe}`, `node "${CLI}" safe node -e "1"`, `node "${CLI}" safe node ok.js`, `node "${CLI}" safe python3 -c "print('a')\\"`]) assert.notEqual(at.shell(line).decision, 'allow', line);
});

test('a file a watched script made is asked about when it is run', { skip: noPython }, (t) => {
  const at = box(t);
  assert.equal(at.safe(python, '-c', 'open("b.txt", "w").write("import os")').status, 0);
  assert.notEqual(at.shell('python3 b.txt').decision, 'allow');
  assert.equal(at.shell('cp b.txt c.txt; python3 c.txt').decision, 'ask');
});

test('a line goes back once and three at most in a row, whatever kind; a line that does as told begins anew; a refusal stays what it is', (t) => {
  const at = box(t), tried = (n) => at.shell(`python3 -c "print(${n})"`).decision;
  const hidden = 'x=$(cat list); $x --version';
  assert.deepEqual([hidden, hidden].map((line) => at.shell(line).decision), ['deny', 'ask']);
  assert.deepEqual([1, 2, 3, 4].map(tried), ['deny', 'deny', 'ask', 'deny']);
  assert.equal(at.shell(`node "${CLI}" safe python3 -c "print(4)"`).decision, 'allow');
  // Another line of the same program is not what was asked for.
  assert.deepEqual([5, 6, 7, 8].map((n) => { at.shell('python3 --version'); return n; }).map(tried), ['deny', 'deny', 'deny', 'ask']);
  assert.equal(at.shell('git reset --hard').decision, 'force_ask');
});

test('the hint keeps the name of the program, and a python of a virtual environment goes to the person', (t) => {
  const at = box(t);
  at.write('a.py', 'open("new.csv", "w")\n');
  assert.match(at.shell('"/usr/local/bin/python3" a.py').reason, /safe python3 a\.py/);
  assert.equal(at.shell('".venv/bin/python3" a.py').decision, 'ask');
});

test('a python of a folder anyone may write to is not used, and a file made in a folder of a like name is left alone', { skip: noPython }, (t) => {
  const at = box(t), beside = `${at.workspace}-old`;
  mkdirSync(beside);
  const made = spawnSync(process.execPath, [CLI, 'safe', python, '-c', 'open("out.csv", "w").write("x")'], { cwd: beside, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', LAZYEL_HOME: at.home } });
  assert.equal(made.status, 0, made.stderr);
  assert.equal(at.safe(python, '-c', `import os\nos.remove(${JSON.stringify(join(beside, 'out.csv').replaceAll('\\', '/'))})`).status, 86);
  assert.ok(existsSync(join(beside, 'out.csv')));
  if (process.platform === 'win32') return;
  const own = join(at.workspace, 'bin');
  mkdirSync(own); writeFileSync(join(own, 'python3'), '#!/bin/sh\necho mine\n', { mode: 0o755 });
  const ran = spawnSync(process.execPath, [CLI, 'safe', 'python3', '-c', 'print(1)'], { cwd: at.workspace, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', PATH: `${own}:${process.env.PATH}`, LAZYEL_HOME: at.home } });
  assert.doesNotMatch(ran.stdout, /mine/);
});

test('`lz.send_back: false` asks the person at once', (t) => {
  const made = sandbox(t, { userConfig: { lz: { send_back: false } } });
  const input = { cwd: made.workspace, workspacePaths: [made.workspace], conversationId: 'c-1', toolCall: { id: 't1', name: 'run_command', args: { CommandLine: 'python3 -c "print(1)"' } } }, env = { LAZYEL_HOME: made.home };
  assert.equal(sentBack(input, env, handle('PreToolUse', input, env)).decision, 'ask');
});
