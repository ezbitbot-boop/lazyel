// The files a command of a line would write over with another file's content, and those it empties by reading
// the very file it writes (`sort a > a`). What a program prints into a file (`>`, Set-Content, Out-File) is not
// among them: a result made again and an original written over look the same from here.

const COPIES = /^(?:cp|copy|copy-item|cpi|mv|move|move-item|mi)$/;
// Without a word for it these leave a file that is there alone.
const FORCED = /^(?:move|move-item|mi)$/;
const VALUED = /^-(?:erroraction|ea|errorvariable|ev|s|-suffix)$/i;
// Nothing is replaced, a copy is kept, a person is asked, or which files it takes is not in the words.
const SPARES = /^(?:--(?:no-clobber|interactive|backup.*|update=none.*)|-(?:whatif|wi|confirm|cf|filter|include|exclude|credential|tosession|fromsession)(?::.*)?|\/-y)$/i;
const PARAMETER = /^-(?:path|literalpath|lp|destination|force|recurse|passthru|verbose|container)(?::.*)?$/i;
const READS = /^(?:cat|tac|head|tail|sort|uniq|cut|sed|g?awk|grep|egrep|fgrep|rg|jq|yq|nl|tr|column|fold|fmt|iconv|paste|join|comm|base64|xmllint|get-content|gc|type)$/;
// Commands before this one on the line that leave the files it names as they are, unless they name them too.
const QUIET = /^(?:cd|chdir|pushd|set-location|sl|echo|printf|ls|dir|pwd|cat|head|wc|true|:|date|export|mkdir|write-host|write-output)$/;
const BRANCHES = new Set(['if', 'then', 'elif', 'else', 'for', 'foreach', 'while', 'until', 'do', 'case', '!']);

// Commands of a line and sources of a copy that are looked at.
const MANY = 50;

const lastName = (word) => word.replace(/[\\/]+$/, '').split(/[\\/]/).pop().toLowerCase();

// `simple(item)`: the name and the words of a command without its wrappers. `place(word)`: the path a word
// stands for, or null. Returns `[{ over: true, path, by }]`: `by` are the files that would take the place of
// the one at `path`, or land in the folder there; none for a file emptied before it is read.
export function overwrites(commands, index, simple, place) {
  if (index >= MANY) return [];
  const item = commands[index], [name, ...args] = simple(item);
  if (item.before === '||' || commands.slice(0, index + 1).some(({ argv }) => BRANCHES.has(argv[0]))) return [];
  const untouched = (upto, words) => commands.slice(0, upto).every((one) => {
    const [head, ...rest] = simple(one), names = words.map(lastName);
    return (!head || QUIET.test(head) || COPIES.test(head)) && ![...rest, ...one.redirs.map(({ target }) => target)].some((word) => names.includes(lastName(word)));
  });

  let from = index;
  while (from > 0 && commands[from].before === '|') from -= 1;
  for (const { op, target } of item.redirs) {
    if (op !== '>' && op !== '>|') continue;
    const reads = commands.slice(from, index + 1).some((one) => {
      const [head, ...rest] = simple(one), given = [...rest.filter((word) => !word.startsWith('-')), ...one.redirs.filter((redir) => redir.op === '<').map((redir) => redir.target)];
      return READS.test(head ?? '') && given.some((word) => lastName(word) === lastName(target) && place(word) !== null && place(word) === place(target));
    });
    if (reads && untouched(from, [target])) return [{ over: true, path: place(target), by: [] }];
  }

  if (!COPIES.test(name ?? '')) return [];
  const switches = args.filter((arg) => /^\/-?[a-z]$/i.test(arg) && /^(?:copy|move)$/.test(name)), forced = args.some((arg) => /^(?:-f\w*|\/y)$/i.test(arg));
  if (args.some((arg) => SPARES.test(arg) || /^-[A-Za-z]*[nib]/.test(arg) && !PARAMETER.test(arg) && /^(?:cp|mv)$/.test(name)) || (FORCED.test(name) && !forced)) return [];
  const words = [], sources = [];
  let into;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i], [, bound, value] = /^(-t|--target-directory|-dest\w*|-path|-literalpath|-lp)(?:[:=](.+))?$/i.exec(arg) ?? [];
    if (bound) { const given = value ?? args[(i += 1)]; if (/^-(?:path|l)/i.test(bound)) sources.push(given); else into = given; }
    else if (VALUED.test(arg)) i += 1;
    else if (!arg.startsWith('-') && !switches.includes(arg)) words.push(arg);
  }
  into ??= words.pop();
  sources.push(...words);
  const given = /^(?:cp|mv)$/.test(name) ? sources : sources.flatMap((word) => word?.split(',') ?? []);
  if (!into || !given.length || given.length > MANY || given.some((word) => !word || (name === 'copy' && word.includes('+'))) || !untouched(index, [into, ...given])) return [];
  const path = place(into), by = given.map(place).filter(Boolean);
  return path && by.length ? [{ over: true, path, by }] : [];
}
