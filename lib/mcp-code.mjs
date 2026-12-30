// What code in another language than the shell's does to files and what it hands a shell, as far as it says so in plain
// text: `os.system("…")`, `rmSync("/data")`, `open("a.sh", "w")`, `!cmd` of a notebook. The code is searched for such
// calls and never read as a shell line: in one, `click("Shutdown")` or a backtick in a comment means something else.
// What only running it would tell (a path from a variable) is left alone. One pass over the text, whatever its length.

import { runningCode } from './guards/destructive.mjs';

const HOME = /^(?:process\.env\.(?:HOME|USERPROFILE)|process\.env\[["']HOME["']\]|os\.environ\[["']HOME["']\]|os\.environ\.get\(["']HOME["']\)|os\.getenv\(["']HOME["']\)|os\.Getenv\("HOME"\)|(?:os\.)?homedir\(\)|(?:pathlib\.)?Path\.home\(\)|ENV\[["']HOME["']\]|Dir\.home\b)/;
const LITERAL = /^([rbfu]{0,2})("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'|`(?:[^`\\]|\\[\s\S])*`)/i;
const ESCAPES = { n: '\n', t: '\t', r: '\r', 0: '\0' };
// `'D:\work\a'`: Python keeps a backslash it knows no escape for, so a path of Windows typed with single ones is that path.
const TYPED_PATH = /^(?:[A-Za-z]:|~)\\(?!\\)/;
const SPACE = /^\s*/;
const REACH = 4096;

function literal(source, names) {
  const found = LITERAL.exec(source);
  if (!found) return null;
  const [whole, prefix, body] = found, width = /^(?:"""|''')/.test(body) ? 3 : 1;
  let value = body.slice(width, -width);
  if (!/r/i.test(prefix) && !TYPED_PATH.test(value)) value = value.replace(/\\([\s\S])/g, (_, c) => ESCAPES[c] ?? c);
  // What is filled in later is some word.
  if (body[0] === '`') value = value.replace(/\$\{([^}]*)\}/g, (_, inner) => filled(inner, names));
  else if (/f/i.test(prefix)) value = value.replace(/\{([^{}]*)\}/g, (_, inner) => filled(inner, names));
  return { value, end: whole.length };
}

const filled = (inner, names) => (HOME.test(inner.trim()) ? '~' : names?.get(inner.trim()) ?? '_');

// The text an expression at the start of `source` stands for, when it says so itself, and where it ends.
function valueOf(source, names, depth = 0) {
  let at = SPACE.exec(source)[0].length, value;
  const rest = () => source.slice(at);
  const wrapped = /^(?:str|String|(?:pathlib\.)?Path|(?:os\.)?path\.(?:expanduser|join|resolve|abspath)|(?:File\.)?expand_path)\s*\(/.exec(rest());
  const home = HOME.exec(rest()), text = home ? null : literal(rest(), names);
  if (home) [value, at] = ['~', at + home[0].length];
  else if (text) [value, at] = [text.value, at + text.end];
  else if (wrapped && depth < 4) {
    at += wrapped[0].length;
    for (;;) {
      const part = valueOf(rest(), names, depth + 1);
      if (!part) return null;
      value = value === undefined || /^(?:\/|[A-Za-z]:[\\/])/.test(part.value) ? part.value : `${value}/${part.value}`;
      at += part.end;
      const next = /^\s*([,)])/.exec(rest());
      if (!next) return null;
      at += next[0].length;
      if (next[1] === ')') break;
    }
  } else {
    const name = /^\$?[A-Za-z_]\w*(?![\w.([])/.exec(rest())?.[0];
    if (!name || typeof names.get(name) !== 'string') return null;
    [value, at] = [names.get(name), at + name.length];
  }
  for (let more; depth < 8 && (more = /^\s*(\+|\/(?![/*]))/.exec(rest()));) {
    const part = valueOf(rest().slice(more[0].length).replace(SPACE, ''), names, 8);
    if (!part) return null;
    value += more[1] === '/' ? `/${part.value}` : part.value;
    at = source.length - rest().slice(more[0].length).replace(SPACE, '').length + part.end;
  }
  return { value, end: at };
}

// `["rm", "-rf", x]`: the words, with `_` for one the code works out.
function words(source, names) {
  let at = /^\s*\[/.exec(source)?.[0].length;
  if (!at) return null;
  const list = [];
  while (at < source.length && list.length < 200) {
    const end = /^[\s,]*\]/.exec(source.slice(at));
    if (end) return list;
    at += /^[\s,]*/.exec(source.slice(at))[0].length;
    const one = valueOf(source.slice(at), names);
    if (one) { list.push(one.value); at += one.end; } else {
      const skipped = /^[^,\]]+/.exec(source.slice(at))?.[0].length;
      if (!skipped) return null;
      list.push('_');
      at += skipped;
    }
  }
  return null;
}

const SHELL_CALL = /\b(?:os\.(?:system|popen|execute)|io\.popen|subprocess\.(?:run|call|Popen|check_call|check_output|getoutput|getstatusoutput)|Process\.Start)\s*\(|\b(?:execSync|execFileSync|spawnSync|execFile|shell_exec|passthru|execaCommand|execa)\s*\(|(?:\b(?:child_process|cp|os)["']?\)?\.|(?<![\w.$]))(?:exec|spawn|system|popen)\s*\(|\b(?:run|exec|execute|spawn|invoke)_?\w*(?:[Cc]ommand|[Ss]hell|[Cc]md)\s*\(|\bdo (?:shell )?script\s/g;
const SUBPROCESS = /(?<![\w.])(?:sp\.)?(?:run|call|Popen|check_call|check_output)\s*\(/g;
const REMOVE = /\b(rmtree|remove_dir_all|fs::remove_(?:file|dir)|os\.(?:remove|unlink|rmdir|removedirs|RemoveAll|Remove)|(?:fs|fsp|promises)\.(?:rm|rmdir|unlink)|rmSync|rmdirSync|unlinkSync|removeSync|FileUtils\.(?:rm|rm_f|rm_r|rm_rf|remove_dir)|File\.[dD]elete|Directory\.Delete|(?<![\w.])unlink)\s*\(/g;
// `import { rm } from "node:fs/promises"`: the bare name deletes.
const FS_IMPORT = /\b(?:from|require\()\s*["'](?:node:)?fs(?:\/promises)?["']/, FS_REMOVE = /(?<![\w.])(rm|rmdir|unlink)\s*\(/g;
const TREE = /tree|RemoveAll|rm$|rmSync|rmdirSync|removeSync|rm_r|remove_dir|Directory/;
const WRITE = /(?<![\w.])(?:io\.)?open\s*\((?:\s*file\s*=)?|\b(?:writeFileSync|appendFileSync|writeFile|appendFile|file_put_contents|File\.write|File\.(?:WriteAllText|AppendAllText))\s*\(/g;
// The second path of these is the one written.
const CARRY = /\b(?:shutil\.(?:copy\w*|move)|os\.(?:rename|replace)|(?:fs|fsp|promises)\.(?:copyFile|rename)|copyFileSync|renameSync)\s*\(/g;
const PATH_CALL = /(?<![\w.])(?:pathlib\.)?Path\s*\(/g;
const NAMED = /(?:^|[;\n])[ \t]*(?:(?:const|let|var|local|final)[ \t]+)?(\$?[A-Za-z_]\w*)[ \t]*=(?![=>])[ \t]*/g;

// `lines`: shell lines the code runs. `shell`: the same, typed as they are (`!cmd`, `%%bash`). `removed` and `written`: files.
export function codeEffects(given, language) {
  const out = { lines: [], shell: [], removed: [], written: [] };
  const cell = /^\s*(?:#[^\n]*\n\s*)*%%(?:bash|sh|zsh|script\s+(?:ba|z)?sh)\b[^\n]*\n([\s\S]*)$/.exec(given);
  if (cell) return { ...out, shell: [cell[1]] };
  // `%cd ~` holds for the lines below it.
  const moves = [...given.matchAll(/^[ \t]*%cd[ \t]+(\S[^\n]*)$/gm)];
  const shell = (line, at) => out.shell.push([...moves.filter((move) => move.index < at).map((move) => `cd ${move[1]}`), line].join(' && '));
  for (const { 1: line, index } of given.matchAll(/^[ \t]*(?:[\w, ]+=[ \t]*)?(?:!{1,2}|%(?:sx|system)[ \t])[ \t]*((?:~|\.{0,2}\/)?[A-Za-z][\w./-]*(?:[ \t][^\n]*)?)$/gm)) shell(line, index);
  for (const { 1: line, index } of given.matchAll(/^[ \t]*%((?:rm|mv|cp)[ \t][^\n]*)$/gm)) shell(line, index);
  const code = runningCode(given, language);
  let names = null;
  // Read only when something is found: most code has none of these calls.
  const known = () => {
    if (names) return names;
    names = new Map();
    for (const match of code.matchAll(NAMED)) {
      const value = names.has(match[1]) ? null : valueOf(code.slice(match.index + match[0].length, match.index + match[0].length + REACH), names);
      names.set(match[1], value?.value ?? null);
    }
    return names;
  };
  const after = (match) => code.slice(match.index + match[0].length, match.index + match[0].length + REACH);
  const ends = (rest) => /^\s*(?:[,)\]]|$)/.test(rest);
  for (const call of [SHELL_CALL, ...(/\bsubprocess\b/.test(code) ? [SUBPROCESS] : [])]) {
    for (const match of code.matchAll(call)) {
      const rest = after(match), list = words(rest, known());
      if (list) { if (list.length) out.lines.push(list); continue; }
      const first = valueOf(rest, known()) ?? literal(rest.replace(SPACE, ''));
      if (!first) continue;
      const more = /^\s*,\s*(?=\[)/.exec(rest.slice(first.end));
      const args = more && words(rest.slice(first.end + more[0].length), known());
      // C#: `Process.Start("/bin/rm", "-rf /data")`.
      const tail = /^Process/.test(match[0]) && /^\s*,/.test(rest.slice(first.end)) ? valueOf(rest.slice(first.end).replace(/^\s*,/, ''), known()) : null;
      out.lines.push(args ? [first.value, ...args] : tail ? `${first.value} ${tail.value}` : first.value);
    }
  }
  for (const match of [...code.matchAll(REMOVE), ...(FS_IMPORT.test(code) ? code.matchAll(FS_REMOVE) : [])]) {
    const rest = after(match), path = valueOf(rest, known());
    if (path && ends(rest.slice(path.end))) out.removed.push({ path: path.value, tree: TREE.test(match[1]) });
  }
  for (const match of code.matchAll(WRITE)) {
    const rest = after(match), path = valueOf(rest, known());
    if (!path) continue;
    const next = rest.slice(path.end), opens = /open\s*\(/.test(match[0]);
    if (opens ? /^\s*,\s*(?:mode\s*=\s*)?["'][rb]*[wax+]/.test(next) : /^\s*,/.test(next)) out.written.push({ path: path.value, whole: !/append/i.test(match[0]) && !/^\s*,\s*(?:mode\s*=\s*)?["'][^"']*a/.test(next) });
  }
  for (const match of code.matchAll(CARRY)) {
    const rest = after(match), comma = /^(?:[^,()]|\([^()]*\))*,/.exec(rest);
    const to = comma && valueOf(rest.slice(comma[0].length), known());
    if (to) out.written.push({ path: to.value, whole: false });
  }
  for (const match of code.matchAll(PATH_CALL)) {
    const rest = after(match), path = valueOf(rest, known());
    const verb = path && /^\s*\)\s*\.\s*(unlink|rmdir|write_text|write_bytes|open(?=\s*\(\s*(?:mode\s*=\s*)?["'][wax]))\s*\(/.exec(rest.slice(path.end))?.[1];
    if (verb) (/^(?:write|open)/.test(verb) ? out.written : out.removed).push({ path: path.value, tree: false, whole: true });
  }
  return out;
}
