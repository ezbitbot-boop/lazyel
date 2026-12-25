// Which words of a copy are files. An option may stand behind the destination and take a value of its own
// (`install a b -m 600`, `cp a b -S .bak`, `rsync a b -e ssh`), and `-t` may share its word (`-vtDIR`).

// The short options without a value, those with one, and the long ones with one.
const CP = { flags: 'abcdfgilnprsuvxFHLNPRTXZ', values: 'S', long: ['--suffix', '--target-directory', '--no-preserve', '--sparse'], into: true };
const OPTIONS = {
  cp: CP, mv: CP, ln: CP, gcp: CP,
  install: { flags: 'bcCDdpsTvZ', values: 'mogS', bare: ['--strip'], long: ['--mode', '--owner', '--group', '--suffix', '--strip-program', '--target-directory'], into: true },
  scp: { flags: '346ABCOpqRrTv', values: 'cDFiJloPSX', long: [] },
  rsync: {
    flags: '0468acdghiklmnopqrstuvxyzACDEFHIJKLNOPRSUWX', values: 'efBTM@',
    long: ['--rsh', '--rsync-path', '--exclude', '--include', '--exclude-from', '--include-from', '--files-from', '--filter', '--log-file', '--log-file-format', '--out-format', '--bwlimit', '--chmod', '--chown', '--usermap', '--groupmap',
      '--temp-dir', '--timeout', '--contimeout', '--port', '--sockopts', '--address', '--suffix', '--backup-dir', '--compare-dest', '--copy-dest', '--link-dest', '--partial-dir', '--password-file', '--max-size', '--min-size', '--max-delete', '--max-alloc',
      '--block-size', '--modify-window', '--info', '--debug', '--stop-after', '--stop-at', '--compress-choice', '--compress-level', '--checksum-choice', '--skip-compress', '--remote-option', '--protocol', '--iconv',
      '--write-batch', '--only-write-batch', '--read-batch', '--outbuf', '--copy-as', '--checksum-seed', '--early-input', '--log-format', '--stderr', '--cc', '--zc', '--zl', '--config', '--dparam'],
  },
};
// The same tools as macOS and BSD have them: there `-S` takes no value, and `install` has others that do.
const BSD = {
  cp: { flags: `${CP.flags}S`, values: '', long: [] },
  install: { flags: 'bCcdpSsUv', values: 'BDfghlMmoT', long: [] },
};
// In PowerShell `cp` and `mv` are cmdlets, and these are their parameters.
const PARAMETER = /^-(?:lit\w*|pat\w*|pas\w*|fil\w*)(?::|$)/i;

// `{ into, words }`: the folder an option names, if one does, and the words that are neither options nor the value
// of one. For a program not listed here every word that is no option.
export const copyWords = (name, args) => wordsBy(OPTIONS[name], args);
// The same for each system the line may run on, the GNU one first: `cp -S a b` copies `a` on a Mac.
export function copyReadings(name, args) {
  const gnu = copyWords(name, args);
  return BSD[name] && gnu.into === undefined ? [gnu, wordsBy(BSD[name], args)] : [gnu];
}
function wordsBy(shape, args) {
  const words = [];
  let into;
  if (!shape) return { into, words: args.filter((arg) => !arg.startsWith('-')) };
  const valued = `${shape.values}${shape.into ? 't' : ''}`, short = valued ? new RegExp(`^-[${shape.flags}]*([${valued}])([\\s\\S]*)$`) : null;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith('-') || arg === '-') { words.push(arg); continue; }
    if (PARAMETER.test(arg)) continue;
    const [, head, glued] = /^(--[a-z-]+)(?:=([\s\S]*))?$/.exec(arg) ?? [];
    // The GNU tools take any start of a long option that fits only one.
    const long = head && !shape.bare?.includes(head) && shape.long.find((full) => full === head || (shape.into && head.length > 2 && full.startsWith(head)));
    const [, letter, rest] = (!head && short?.exec(arg)) || [];
    if (!long && !letter) continue;
    const value = long ? glued ?? args[(i += 1)] : rest || args[(i += 1)];
    if (letter === 't' || long === '--target-directory') into ??= value;
  }
  return { into, words };
}
