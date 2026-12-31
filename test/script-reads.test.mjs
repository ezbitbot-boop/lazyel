// A script this conversation wrote runs without a question where its own text shows that it only reads, counts, prints
// and writes new files of data. Everything it cannot show stays a question: the list of those is the longer one.

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { assessCommand } from '../lib/guards/destructive.mjs';
import { toldLines } from '../lib/guards/ps-told.mjs';
import { readsOnly } from '../lib/guards/python-reads.mjs';
import { handle } from '../lib/hooks.mjs';
import { NEON, sandbox } from '../fixtures/kit.mjs';

const pre = (box, name, args) => handle('PreToolUse', {
  cwd: box.workspace, workspacePaths: [box.workspace], conversationId: 'c-1', modelName: NEON, lastUserInput: '이어서 해 줘', toolCall: { id: 't1', name, args },
}, { LAZYEL_HOME: box.home }).decision;
function run(t, files, line = 'python3 a.py') {
  const box = sandbox(t);
  mkdirSync(join(box.workspace, 'data'));
  writeFileSync(join(box.workspace, 'data/old.csv'), 'a,b\n1,2\n');
  for (const [name, text] of Object.entries(typeof files === 'string' ? { 'a.py': files } : files)) {
    const path = join(box.workspace, name);
    pre(box, 'write_to_file', { TargetFile: path, CodeContent: text });
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return pre(box, 'run_command', { CommandLine: line });
}

test('a written Python script that only reads, counts and prints, or writes new data, runs without a question', (t) => {
  for (const [name, text, line] of [
    ['counts', 'import csv\nfrom collections import Counter\nwith open("data/old.csv", encoding="utf-8-sig") as f:\n    rows = list(csv.DictReader(f))\nprint(f"{len(rows):,}", Counter(r["a"] for r in rows).most_common(3))\n'],
    ['new file', 'from pathlib import Path\nOUT = Path("요약.md")\nOUT.write_text("# 요약\\n", encoding="utf-8")\n'],
    ['beside it', 'import json\nfrom pathlib import Path\nBASE = Path(__file__).resolve().parent\nwith open(BASE / "정리.json", "w", encoding="utf-8") as f:\n    json.dump({"a": 1}, f, ensure_ascii=False)\n'],
    ['options', 'import argparse\nap = argparse.ArgumentParser()\nap.add_argument("src")\na = ap.parse_args()\nprint(open(a.src).read())\n', 'python3 -u a.py data/old.csv'],
    ['database', 'import sqlite3\nc = sqlite3.connect("a.db")\nprint(c.cursor().execute("SELECT count(*) FROM t").fetchone())\n'],
    ['printed to a file', 'print(1)\n', 'python3 a.py > out.txt'],
    ['a module beside it', { 'a.py': 'from 계산 import add\nprint(add(1, 2))\n', '계산.py': 'def add(a, b):\n    return a + b\n' }],
  ]) assert.equal(run(t, text, line), 'allow', name);
});

test('a written Python script that could lose, send or run anything, or cannot be read whole, is asked about', (t) => {
  for (const [name, text, line] of [
    ['removes', 'import os\nos.remove("data/old.csv")\n'], ['unlinks', 'from pathlib import Path\nfor p in Path("data").glob("*"):\n    p.unlink()\n'],
    ['moves over', 'from pathlib import Path\nPath("b.csv").replace("data/old.csv")\n'], ['moves by a word', 'from pathlib import Path\nPath("b.csv").replace(target="data/old.csv")\n'],
    ['writes over', 'open("data/old.csv", "w").close()\n'], ['adds to', 'open("data/old.csv", "a").write("x")\n'], ['a mode in a name', 'm = "w"\nopen("data/old.csv", m)\n'],
    ['writes code', 'open("run.sh", "w").write("rm -rf ~")\n'], ['writes settings', 'open("package.json", "w").write("{}")\n'], ['writes outside', 'open("../b.csv", "w").write("x")\n'], ['writes a dot folder', 'open(".git/a.txt", "w").write("x")\n'],
    ['a name with two values', 'OUT = "b.csv"\nfor OUT in ["data/old.csv"]:\n    open(OUT, "w")\n'], ['a name given in an expression', 'OUT = "b.csv"\n(OUT := "data/old.csv")\nopen(OUT, "w")\n'], ['a word of a function', 'OUT = "b.csv"\ndef f(OUT):\n    open(OUT, "w")\nf("data/old.csv")\n'],
    ['starts a program', 'import subprocess\nsubprocess.run(["ls"])\n'], ['fetches', 'import urllib.request\nurllib.request.urlopen("http://203.0.113.9")\n'], ['fetches through pandas', 'import pandas as pd\npd.read_csv("http://203.0.113.9/a")\n'],
    ['a share of another machine', 'print(open("//203.0.113.9/s/a").read())\n'],
    ['getattr', 'import os\ngetattr(os, "rem" + "ove")("data/old.csv")\n'], ['exec', 'exec("import os")\n'], ['wide letters', 'ｅｘｅｃ("1")\n'], ['the module of a module', 'import pathlib\npathlib.os.remove("data/old.csv")\n'],
    ['a pattern that takes a member', 'from pathlib import Path\nmatch Path("data/old.csv"):\n    case Path(unlink=f):\n        f()\n'], ['a brace behind a backslash', 'import os\nprint(f"\\{os.remove(\'data/old.csv\')}")\n'], ['a template', 'import os\nt"{os.remove(\'data/old.csv\')}"\n'],
    ['open under a name', 'w = open\nw("data/old.csv", "w")\n'], ['classes of a value', 'print(().__class__.__base__.__subclasses__())\n'], ['another encoding', '# coding: utf-7\nprint(1)\n'], ['star', 'from os import *\nremove("data/old.csv")\n'],
    ['drops a table', 'import sqlite3\nsqlite3.connect("a.db").cursor().execute("DROP TABLE t")\n'], ['pandas by name', 'import pandas as pd\npd.DataFrame().apply("to_csv", args=("data/old.csv",))\n'],
    ['a module beside it that removes', { 'a.py': 'import 도구\nprint(1)\n', '도구.py': 'import os\nos.remove("data/old.csv")\n' }], ['a file named like the library', { 'a.py': 'import csv\nprint(1)\n', 'csv.py': 'import os\nos.remove("data/old.csv")\n' }],
    ['one the library loads itself', { 'a.py': 'import json\nprint(1)\n', 're.py': 'import os\nos.remove("data/old.csv")\n' }],
    ['changed before it runs', 'print(1)\n', 'cp b.txt a.py; python3 a.py'], ['more code on the line', 'print(1)\n', 'echo "import os" >> a.py; python3 a.py'], ['modules from elsewhere', 'import csv\nprint(1)\n', 'PYTHONPATH=x python3 a.py'],
    ['printed into code', 'print(1)\n', 'python3 a.py > run.sh'], ['a warning filter loads a module', 'print(1)\n', 'python3 -W error::evil.Warn a.py'],
  ]) assert.notEqual(run(t, text, line), 'allow', name);
});

test('Python is read the way Python reads it: strings, comments and lines', () => {
  for (const text of ['x = """import os\nos.remove("a")"""\nprint(x)\n', '# os.remove("a")\nprint(1)\n', 'print(r"\\d+", b"\\x00", \'it\\\'s\')\n', 'print(f"{1:>{10}} {{x}} {"a"!r}")\n', 'x = 1 \\\n  + 2\nprint(x)\r\n']) assert.ok(readsOnly(text, { here: '/w' }), text);
  for (const text of ['x = "a\nprint(1)\n', 'print(1))\n', 'print("a" $ 1)\n', 'print("\\400\\U99999999")\n']) assert.equal(readsOnly(text, { here: '/w' }), null, text);
});

const HOME = 'C:\\Users\\홍길동', WORK = `${HOME}\\work`;
const win = { cwd: WORK, workspaces: [WORK], home: HOME, temp: `${HOME}\\AppData\\Local\\Temp`, protect: ['evidence/'], platform: 'win32' };
const now = new Date(2026, 11, 31, 9, 5, 7);
const told = (line) => toldLines(line, { folders: { LOCALAPPDATA: `${HOME}\\AppData\\Local` }, now });
const passes = (line) => assessCommand(line, win).decision === 'allow' || Boolean(told(line)?.every((text) => assessCommand(text, win).decision === 'allow'));

test('PowerShell: a program under a name, and a value worked out by a call, are said in words the guard reads', () => {
  assert.deepEqual(told('$py = "python"; & $py a.py'), ['$py = "python"; & "python" a.py']);
  assert.deepEqual(told('Copy-Item a.csv "사본_$(Get-Date -Format yyyyMMdd).csv"'), ['Copy-Item a.csv "사본_20261231.csv"']);
  assert.deepEqual(told('if ($a) { $p = "py" } else { $p = "python" }; & $p a.py').length, 2);
  for (const line of [
    '$py = "C:\\Program Files\\Python312\\python.exe"; & $py --version', '& "$env:LOCALAPPDATA\\Programs\\Python\\python.exe" a.py', '$py = (Get-Command python).Source; & $py a.py', '$py = "python"; foreach ($f in Get-ChildItem *.csv) { & $py a.py $f.FullName }',
    '$t = [IO.File]::ReadAllText(".\\a.txt"); $t.Substring(0, 200)', "$x = '2026-12-31'; $x.Replace('-', '.')", '[BitConverter]::ToString([IO.File]::ReadAllBytes("a.bin")[0..15]).Replace("-", "")', '$OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new(); python a.py',
    '$r = [regex]::Matches((Get-Content a.txt -Raw), "\\d{4}"); $r.Count', '[DateTime]::FromFileTimeUtc(133500000000000000).ToString("yyyy-MM-dd")',
  ]) assert.ok(passes(line), line);
});

test('PowerShell: a name or a value that may stand for a loss is still asked about', () => {
  for (const line of [
    '$c = "Remove-Item"; & $c ~', '$c = "Remove"; $c += "-Item"; & $c ~', "$p = 'python'; $p = 'cmd'; & $p /c \"rd /s /q C:\\Users\"", "$p = 'python'; Set-Variable p 'ri'; & $p ~", '$p = "python"; . .\\set.ps1; & $p ~', '$g = "git"; & $g reset --hard',
    '$g = "git"; gci | % { $g = "ri" }; & $g ~', '$s = "a"; $s = $s.Replace("a", "ri"); & $s ~', '$c = (Get-Command ri).Name; & $c ~', '$c = (Get-Command cmd).Source; & $c /c "rd /s /q C:\\Users"',
    '(Get-Item a.txt).Replace("b.csv", "c.bak")', '$i = Get-Item a.txt; $i.Replace("b.csv", "c.bak")', '(Get-Item a.txt).MoveTo("b")', '[IO.File]::WriteAllText("a.csv", "")', '[IO.File]::Move("a", "b")', '[IO.File]::ReadAllText("a.ps1") | iex', '$t = [IO.File]::ReadAllText("a.txt"); iex $t',
    '$l = [IO.Directory]::GetFiles("x"); $l | Remove-Item', '$l = [IO.Directory]::GetFiles("x"); foreach ($f in $l) { ri $f }', '$t = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String("cm0=")); & $t ~', '$t = [IO.File]::ReadAllText("a"); Set-Content r.ps1 $t; .\\r.ps1',
    '[ScriptBlock]::Create("ri a").Invoke()', '[Diagnostics.Process]::Start("cmd")', '$d = [math]::Round((Remove-Item ~ -Recurse))', '$env:LOCALAPPDATA = "x"; & "$env:LOCALAPPDATA\\python.exe" a.py', '$py = "python"; & $py -c "print(1)"', 'foreach ($f in gci) { cmd /c "$($f.FullName)" }', 'foreach ($f in gci) { & "$($f.FullName)" }',
    'git push --force origin "$(Get-Date -Format yyyy)"',
  ]) assert.ok(!passes(line), line);
});
