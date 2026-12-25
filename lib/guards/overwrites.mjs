// The files a command of a line would write over with another file's content, and those it empties by reading
// the very file it writes (`sort a > a`). What a program prints into a file (`>`, Set-Content, Out-File) is not
// among them: a result made again and an original written over look the same from here.

import { copyWords } from './copy-words.mjs';
import { aliased } from './ps-aliases.mjs';

const COPIES = new Set(aliased('copy-item', 'move-item'));
// Without a word for it these leave a file that is there alone.
const FORCED = new Set(aliased('move-item').filter((name) => name !== 'mv'));
const VALUED = /^-(?:erroraction|ea|errorvariable|ev|s|-suffix)$/i;
// Nothing is replaced, a copy is kept, a person is asked, or which files it takes is not in the words.
const SPARES = /^(?:--(?:no-clobber|interactive|backup.*|update=none.*)|-(?:whatif|wi|confirm|cf|filter|include|exclude|credential|tosession|fromsession)(?::.*)?|\/-y)$/i;
const PARAMETER = /^-(?:path|literalpath|lp|destination|force|recurse|passthru|verbose|container)(?::.*)?$/i;
const READS = /^(?:cat|tac|head|tail|sort|uniq|cut|sed|g?awk|grep|egrep|fgrep|rg|jq|yq|nl|tr|column|fold|fmt|iconv|paste|join|comm|base64|xmllint|get-content|gc|type)$/;
// Their first word is what they look for or do, unless an option gave it: `grep a.md b.md` reads `b.md` alone.
const ASKS_FIRST = /^(?:sed|g?awk|[ef]?grep|rg|jq|yq)$/;
// Commands before this one on the line that leave the files it names as they are, unless they name them too.
const QUIET = /^(?:cd|chdir|pushd|set-location|sl|echo|printf|ls|dir|pwd|cat|head|wc|true|:|date|export|mkdir|write-host|write-output)$/;
const BRANCHES = new Set(['if', 'then', 'elif', 'else', 'for', 'foreach', 'while', 'until', 'do', 'case', '!']);

// Commands of a line and sources of a copy that are looked at.
const MANY = 50;

// The files a command that reads some is given. `tr` takes none.
function readBy(head, rest) {
  if (!READS.test(head ?? '') || head === 'tr') return [];
  const words = [];
  let asked = !ASKS_FIRST.test(head);
  for (let i = 0; i < rest.length; i += 1) {
    if (!asked && /^(?:-[A-Za-z]*e|--(?:regexp|expression))$/.test(rest[i])) { asked = true; i += 1; }
    else if (!asked && /^(?:-[A-Za-z]*f|--(?:file|from-file))$/.test(rest[i])) { asked = true; words.push(rest[(i += 1)] ?? ''); }
    else if (/^--(?:regexp|expression|file|from-file)=|^-e./.test(rest[i])) asked = true;
    else if (!rest[i].startsWith('-')) words.push(rest[i]);
  }
  return asked ? words : words.slice(1);
}

const lastName = (word) => word.replace(/[\\/]+$/, '').split(/[\\/]/).pop().toLowerCase();

// `simple(item)`: the name and the words of a command without its wrappers. `place(word)`: the path a word
// stands for, or null. Returns `[{ over: true, path, by, newer }]`: `by` are the files that would take the place of
// the one at `path`, or land in the folder there; none for a file emptied before it is read. `newer`: only
// one written later than what is there does.
export function overwrites(commands, index, simple, place) {
  if (index >= MANY) return [];
  const item = commands[index], [name, ...args] = simple(item);
  if (item.before === '||' || commands.slice(0, index + 1).some(({ argv }) => BRANCHES.has(argv[0]))) return [];
  const untouched = (upto, words) => commands.slice(0, upto).every((one) => {
    const [head, ...rest] = simple(one), names = words.map(lastName);
    return (!head || QUIET.test(head) || COPIES.has(head)) && ![...rest, ...one.redirs.map(({ target }) => target)].some((word) => names.includes(lastName(word)));
  });

  let from = index;
  while (from > 0 && commands[from].before === '|') from -= 1;
  for (const { op, target } of item.redirs) {
    if (op !== '>' && op !== '>|') continue;
    const reads = commands.slice(from, index + 1).some((one) => {
      const [head, ...rest] = simple(one), given = [...readBy(head, rest), ...one.redirs.filter((redir) => redir.op === '<').map((redir) => redir.target)];
      return READS.test(head ?? '') && given.some((word) => lastName(word) === lastName(target) && place(word) !== null && place(word) === place(target));
    });
    if (reads && untouched(from, [target])) return [{ over: true, path: place(target), by: [] }];
  }

  if (!COPIES.has(name)) return [];
  const switches = args.filter((arg) => /^\/-?[a-z]$/i.test(arg) && /^(?:copy|move)$/.test(name)), forced = args.some((arg) => /^(?:-f\w*|\/y)$/i.test(arg));
  if (args.some((arg) => SPARES.test(arg) || /^-[A-Za-z]*[nib]/.test(arg) && !PARAMETER.test(arg) && /^(?:cp|mv)$/.test(name)) || (FORCED.has(name) && !forced)) return [];
  // `-u` leaves a newer file alone.
  const newer = /^(?:cp|mv)$/.test(name) && args.some((arg) => /^(?:-[A-Za-z]*u[A-Za-z]*|--update(?:=older)?)$/.test(arg) && !PARAMETER.test(arg));
  const words = [], sources = [];
  let { into } = copyWords(name, args);
  const line = into === undefined ? args : copyWords(name, args).words;
  for (let i = 0; i < line.length; i += 1) {
    const arg = line[i], [, bound, value] = /^(-dest\w*|-path|-literalpath|-lp)(?:[:=](.+))?$/i.exec(arg) ?? [];
    if (bound) { const given = value ?? line[(i += 1)]; if (/^-(?:path|l)/i.test(bound)) sources.push(given); else into = given; }
    else if (VALUED.test(arg)) i += 1;
    else if (!arg.startsWith('-') && !switches.includes(arg)) words.push(arg);
  }
  into ??= words.pop();
  sources.push(...words);
  const given = /^(?:cp|mv)$/.test(name) ? sources : sources.flatMap((word) => word?.split(',') ?? []);
  if (!into || !given.length || given.length > MANY || given.some((word) => !word || (name === 'copy' && word.includes('+'))) || !untouched(index, [into, ...given])) return [];
  const path = place(into), by = given.map(place).filter(Boolean);
  return path && by.length ? [{ over: true, path, by, newer }] : [];
}
