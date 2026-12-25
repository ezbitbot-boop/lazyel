// How a shell reads its own command line. The one place that knows which of its options take the next word, so that
// a completion check, the hooks and the delete guard find the same script in `bash -euo pipefail -c "…"`.

const FILES = /^--?(rcfile|init-file)(?:=([\s\S]*))?$/;
// bash takes its long options behind one dash as well: the `c` of `-norc` is no `-c`.
const LONG = /^-(?:norc|noprofile|login|posix|noediting|restricted|verbose|version|help|debug|debugger|protected|wordexp)$/;

// `{ kind, text, said, at, rest, files }`: `code` with its `text` (undefined where none is given), `file` at `args[at]`,
// or `stdin`. `said`: all the code among the words, that text and what fish runs before it, before a file or before what
// it reads (`-C`, `--init-command`). `files`: those an option makes it run first. `rest`: the words the script itself gets.
export function shellCall(args, name) {
  const files = [], first = [];
  let code = false, stdin = false, text, i = 0;
  for (; /^[-+]/.test(args[i] ?? ''); i += 1) {
    const arg = args[i];
    if (arg === '-' || arg === '--') { i += 1; break; }
    const file = FILES.exec(arg);
    if (file) { files.push(file[2] ?? args[(i += 1)]); continue; }
    if (arg.startsWith('--')) {
      const given = /^--command(?:=([\s\S]*))?$/.exec(arg);
      if (given) { code = true; text = given[1]; }
      const init = name === 'fish' && /^--init-command(?:=([\s\S]*))?$/.exec(arg);
      if (init) first.push(init[1] ?? args[(i += 1)]);
      continue;
    }
    if (LONG.test(arg)) continue;
    const init = name === 'fish' && /^-[a-zNP]*C([\s\S]*)$/.exec(arg);
    if (init) { first.push(init[1] || args[(i += 1)]); continue; }
    // Every `o` of `-euo` takes one word, wherever it stands; zsh and ksh also take the name glued (`-opipefail`).
    const at = arg.search(/[oO]/), glued = at !== -1 && arg.length - at > 5;
    const letters = glued ? arg.slice(1, at) : arg.slice(1);
    if (arg[0] === '-') { code ||= letters.includes('c'); stdin ||= letters.includes('s'); }
    if (!glued) i += letters.replace(/[^oO]/g, '').length;
  }
  if (code && text === undefined) { text = args[i]; i += 1; }
  const all = [...first, text].filter((one) => one !== undefined);
  return { kind: code ? 'code' : stdin || args[i] === undefined ? 'stdin' : 'file', text, said: all.length ? all.join('\n') : undefined, at: i, rest: args.slice(i), files: files.filter((one) => one !== undefined) };
}
