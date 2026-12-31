// What the hook hands back to the model instead of a person. Two kinds of question have an answer the model can give
// itself: a line whose names and values only the shell knows can be said again with the values in it, and a Python script
// of this conversation can run under `lazyel safe`. Neither lets anything pass: the line that comes back is judged like any
// other, the same line sent a second time is put to the person as before, and so is what follows three in a row.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sessionDigest } from './hook-observation.mjs';
import { digest, refusedBefore, SCRIPT_MAX, words } from './safe-run.mjs';

// The one form a watched line may have. It is not a shell's grammar with parts taken out, but the few signs that mean the
// same to bash, zsh, PowerShell and cmd: letters, digits, `_.=-`, and a slash of either kind only in front of one of them.
const SIGN = String.raw`(?:[\p{L}\p{N}_.=-]|[\\/](?=[\p{L}\p{N}_.-]))`;
// A path from the top of a Windows disk. Whether it lies in the workspace is looked up by the hook.
const DISK = String.raw`(?:[A-Za-z]:[\\/](?=[\p{L}\p{N}_.]))?`;
// Between quotes a comma, a colon and round brackets are letters to every shell as well.
const QUOTED = String.raw`(?:${SIGN}|[,:()]| (?=[^"]))`;
const PLAIN = String.raw`(?:(?!=)${DISK}${SIGN}+|"${DISK}${QUOTED}+")`;
const FOLDER = String.raw`(?:cd[ ]+(?![-=~+]|"[-=~+ ])(${PLAIN})[ ]*(?:;|&&)[ ]*)?`;
const SCRIPT = String.raw`(?:${DISK}(?!-)[\p{L}\p{N}_.-]${SIGN}*\.py|"${DISK}(?!-)[\p{L}\p{N}_.-]${QUOTED}*\.py")(?![^ ])`;
const CODE = String.raw`"[^"$\x60\\%!^\r\n]+"`;
const OPTIONS = String.raw`(?:[ ]+(?:-3|-u|-X utf8))*`;
const RUN = String.raw`(python3?|py)(${OPTIONS})[ ]+(?:-c[ ]+(${CODE})|(${SCRIPT}))((?:[ ]+${PLAIN})*)`;
const TAIL = String.raw`((?:[ ]+2>&1)?(?:[ ]*\|[ ]*(?:Select-Object -(?:First|Last)|head -n|tail -n) \d+)?)`;
const LINE = new RegExp(String.raw`^${FOLDER}${RUN}${TAIL}$`, 'u');
// A setting of the output's letters says nothing the watched line needs: it is taken away, and `-X utf8` said instead.
const SETTING = /^(?:(?:\$env:(?:PYTHONIOENCODING|PYTHONUTF8) *= *(?:"[\w:-]*"|'[\w:-]*')|\[(?:System\.)?Console\]::OutputEncoding *= *\[(?:System\.)?Text\.Encoding\]::UTF8) *; *)+/i;
// Letters one shell or another takes for a quote, a blank or the end of a line.
const DOUBTFUL = /[\0-\x1f\x7f-\xa0\u1680\u2000-\u206f\u3000\ufeff]|[\u2018-\u201e]/;
const bare = (word = '') => (word.startsWith('"') ? word.slice(1, -1) : word);

function read(line) {
  const found = DOUBTFUL.test(line) ? null : LINE.exec(line);
  if (!found) return null;
  const [, into, program, options, code, script] = found;
  return { into: bare(into), program, options, code: code && bare(code), script: script && bare(script) };
}
// `{ into, script | code, … }` of a line that runs one Python script, or one piece of code, and nothing else, or null.
export function plainRun(line) {
  const setting = SETTING.exec(line)?.[0] ?? '', rest = line.trim().slice(setting.length), run = read(rest);
  return run && { ...run, said: (cli) => rest.replace(/((?:^|[;&] *))(python3?|py)(?= )/, (_, front, name) => `${front}node "${cli}" safe ${name}${setting && !run.options.includes('utf8') ? ' -X utf8' : ''}`) };
}
// A virtual environment has parts of its own that no other python finds: it is not swapped for another.
// The one script among the parts of a longer line (`python a.py | Out-File b.txt`, `& "C:\\…\\python.exe" a.py`), to be run by
// itself. Only a hint: the line the model makes of it is read like any other.
export function runWithin(line) {
  if (/[\r\n]|\bcd\b/i.test(line)) return null;
  const runs = line.split(/;|&&|\|/).map((part) => part.trim().replace(/^(?:& *)?"(?![^"]*env[^"\\/]*[\\/])[^"]*[\\/](python3?|py)(?:\.exe)?"(?= )/i, (_, name) => name.toLowerCase())).filter((part) => /\b(?:python3?|py|node)\b/i.test(part));
  return runs.length === 1 ? plainRun(runs[0]) : null;
}
// The same for `node "<cli>" safe python …`, where `cli` is this program by its whole path, letter for letter.
export function safeLine(line, cli) {
  const said = `node "${cli}" safe `, at = line.indexOf(said);
  if (at === -1 || line.indexOf(said, at + 1) !== -1 || /["$\x60%!^\r\n]|\\$/.test(cli)) return null;
  const front = line.slice(0, at);
  return front === '' || /^cd .*(?:;|&&) *$/.test(front) ? read(front + line.slice(at + said.length)) : null;
}
// Code that says itself that the watch will end it. Then the person is asked at once.
export const promising = (home, code) => code.length <= SCRIPT_MAX && !words.reach.test(code) && !words.needs.test(code) && !refusedBefore(home, code);

// Each line goes back once, and no more than three go back in a row: a model that does not do as it is told reaches the
// person, however slowly it tries. The row ends with a line that passes and is about what was sent back, or with the person.
const DIR = 'hook-retold', MOST = 3;
const fileOf = (home, conversationId) => { const name = sessionDigest(conversationId); return name && join(home, DIR, `${name}.json`); };
function load(file) {
  try { const { sent, row, about } = JSON.parse(readFileSync(file, 'utf8')); return Array.isArray(sent) && Number.isInteger(row) && Array.isArray(about) ? { sent, row, about } : null; } catch { return null; }
}
const save = (file, state) => writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
// The names of programs every line may share say nothing of what it is about.
const topics = (line) => [...new Set(line.replace(/\$[\w:]+/g, ' ').toLowerCase().replace(/\b(?:python[\d.]*|py|node|lazyel|safe|exe|bin|print|import|version|utf8|get-\w+|select-object|first|last|head|tail)\b/g, ' ').match(/[\p{L}\p{N}_-]{3,}/gu) ?? [])].map((word) => digest(word).slice(0, 12));
// `code`: what the line runs. A script that was mended since is another one.
export function sendBack(home, conversationId, line, code = '') {
  const file = fileOf(home, conversationId), sha = digest(`${line}\0${code}`).slice(0, 24);
  if (!file) return false;
  const state = load(file) ?? { sent: [], row: 0, about: [] };
  if (state.sent.includes(sha)) return false;
  try {
    mkdirSync(join(home, DIR), { recursive: true, mode: 0o700 });
    if (state.row >= MOST) { save(file, { ...state, row: 0 }); return false; }
    save(file, { sent: [...state.sent.slice(-500), sha], row: state.row + 1, about: topics(line) });
    return true;
  } catch { return false; }
}
// `watched`: the line is the watched form itself, which is what was asked for.
export function followed(home, conversationId, line, watched) {
  const file = fileOf(home, conversationId), state = file && load(file);
  if (!state?.row || !watched && !topics(line).some((one) => state.about.includes(one))) return;
  try { save(file, { ...state, row: 0 }); } catch { /* The person is asked a little sooner. */ }
}
