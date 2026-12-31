// What the hook hands back to the model instead of a person. Two kinds of question have an answer the model can give
// itself: a line whose names and values only the shell knows can be said again with the values in it, and a script of this
// conversation can run under `lazyel safe`. Neither lets anything pass: the line that comes back is judged like any other,
// and the same line sent a second time is put to the person as before.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sessionDigest } from './hook-observation.mjs';
import { digest, refusedBefore, SCRIPT_MAX, words } from './safe-run.mjs';

const WORD = String.raw`(?:"[^"$\x60\r\n]*"|'[^'\r\n]*'|[\p{L}\p{N}_.\\/:=+,-]+)`;
const SETTING = String.raw`(?:(?:\$env:(?:PYTHONIOENCODING|PYTHONUTF8)[ \t]*=[ \t]*(?:"[\w:-]*"|'[\w:-]*')|\[(?:System\.)?Console\]::OutputEncoding[ \t]*=[ \t]*\[(?:System\.)?Text\.Encoding\]::UTF8)[ \t]*;[ \t]*)*`;
const INTO = String.raw`(?:cd[ \t]+(${WORD})[ \t]*(?:;|&&)[ \t]*)?`;
const TAIL = String.raw`(?:[ \t]+2>&1)?(?:[ \t]*\|[ \t]*(?:Select-Object[ \t]+-(?:First|Last)|head[ \t]+-n|tail[ \t]+-n)[ \t]+\d+)?[ \t]*`;
const PROGRAM = String.raw`(python(?:3(?:\.\d+)?)?|py|node|&?[ \t]*"(?:[A-Za-z]:\\|/)[^"$\x60\r\n]*[\\/]python3?(?:\.exe)?")`;
const RAW = new RegExp(String.raw`^([ \t]*${SETTING}${INTO})${PROGRAM}((?:[ \t]+${WORD})+)(${TAIL})$`, 'iu');
const SAFE = new RegExp(String.raw`^[ \t]*${SETTING}${INTO}node(?:\.exe)?[ \t]+(${WORD})[ \t]+safe[ \t]+(${WORD})((?:[ \t]+${WORD})+)${TAIL}$`, 'iu');
// Letters one shell or another takes for a quote, a blank or the end of a line.
const DOUBTFUL = /[\0-\x08\n-\x1f\x7f-\xa0\u1680\u2000-\u206f\u3000\ufeff]|[\u2018-\u201e]/;
const bare = (word = '') => (/^["']/.test(word) ? word.slice(1, -1) : word);
const split = (text) => (text.match(new RegExp(WORD, 'giu')) ?? []).map(bare);

// `{ into, program, args, line }` of a line that runs one script or one piece of code and nothing else, or null.
export function plainRun(line) {
  if (DOUBTFUL.test(line)) return null;
  const found = RAW.exec(line);
  if (!found) return null;
  const [, front, into, program, args, tail] = found;
  return { into: bare(into), program: bare(program.replace(/^&[ \t]*/, '')), args: split(args), said: (cli) => `${front}node "${cli}" safe ${program.replace(/^&[ \t]*/, '')}${args}${tail}` };
}
export function safeLine(line) {
  if (DOUBTFUL.test(line)) return null;
  const found = SAFE.exec(line);
  return found && { into: bare(found[1]), cli: bare(found[2]), program: bare(found[3]), args: split(found[4]) };
}
// Code that says itself that the watch will end it. Then the person is asked at once.
export function promising(home, code, node) {
  return code.length <= SCRIPT_MAX && !words.reach.test(code) && !words.needs.test(code) && !refusedBefore(home, code)
    && (!node || (process.allowedNodeEnvironmentFlags.has('--allow-net') && !/\b(?:writeFile\w*|appendFile\w*|createWriteStream|mkdir\w*|cp|cpSync|copyFile\w*|rm|rmSync|child_process|worker_threads|https?|net|fetch|dgram|WebSocket)\b/.test(code)));
}

// Each line goes back once. Of those to be said otherwise no more than three in three minutes: a model that cannot do it
// reaches the person.
const DIR = 'hook-retold', SPAN = 180_000, MOST = 3;
export function sendBack(home, conversationId, line, otherwise, now = Date.now()) {
  const name = sessionDigest(conversationId);
  if (!name) return false;
  const file = join(home, DIR, `${name}.json`), sha = digest(line).slice(0, 24);
  let sent = [];
  try { sent = JSON.parse(readFileSync(file, 'utf8')); } catch { /* None yet. */ }
  if (!Array.isArray(sent) || sent.some((one) => one.sha === sha) || (otherwise && sent.filter((one) => one.otherwise && now - one.at < SPAN).length >= MOST)) return false;
  try {
    mkdirSync(join(home, DIR), { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify([...sent.slice(-200), { sha, at: now, otherwise }]), { mode: 0o600 });
    return true;
  } catch { return false; }
}
