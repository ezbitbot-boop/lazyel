// Which words of a copy are files. An option may stand behind the destination and take a value of its own
// (`install a b -m 600`, `cp a b -S .bak`, `rsync a b -e ssh`), and `-t` may share its word (`-vtDIR`).

// The short options without a value, those with one, and the long ones with one.
const CP = { flags: 'abcdfgilnprsuvxFHLNPRTXZ', values: 'S', long: ['--suffix', '--target-directory', '--no-preserve', '--sparse'], into: true };
const OPTIONS = {
  cp: CP, mv: CP, ln: CP, gcp: CP,
  install: { flags: 'bcCDdpsTvZ', values: 'mogS', long: ['--mode', '--owner', '--group', '--suffix', '--strip-program', '--target-directory'], into: true },
  scp: { flags: '346ABCOpqRrTv', values: 'cDFiJloPSX', long: [] },
  rsync: {
    flags: '0468acdghiklmnopqrstuvxyzACDEFHIJKLNOPRSUWX', values: 'efBTM@',
    long: ['--rsh', '--rsync-path', '--exclude', '--include', '--exclude-from', '--include-from', '--files-from', '--filter', '--log-file', '--log-file-format', '--out-format', '--bwlimit', '--chmod', '--chown', '--usermap', '--groupmap',
      '--temp-dir', '--timeout', '--contimeout', '--port', '--sockopts', '--address', '--suffix', '--backup-dir', '--compare-dest', '--copy-dest', '--link-dest', '--partial-dir', '--password-file', '--max-size', '--min-size', '--max-delete', '--max-alloc',
      '--block-size', '--modify-window', '--info', '--debug', '--stop-after', '--stop-at', '--compress-choice', '--compress-level', '--checksum-choice', '--skip-compress', '--remote-option', '--protocol', '--iconv'],
  },
};
// In PowerShell `cp` and `mv` are cmdlets, and these are their parameters.
const PARAMETER = /^-(?:lit\w*|pat\w*|pas\w*|fil\w*)(?::|$)/i;

// `{ into, words }`: the folder an option names, if one does, and the words that are neither options nor the value
// of one. For a program not listed here every word that is no option.
export function copyWords(name, args) {
  const shape = OPTIONS[name], words = [];
  let into;
  if (!shape) return { into, words: args.filter((arg) => !arg.startsWith('-')) };
  const short = new RegExp(`^-[${shape.flags}]*([${shape.values}${shape.into ? 't' : ''}])([\\s\\S]*)$`);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith('-') || arg === '-') { words.push(arg); continue; }
    if (PARAMETER.test(arg)) continue;
    const [, head, glued] = /^(--[a-z-]+)(?:=([\s\S]*))?$/.exec(arg) ?? [];
    // The GNU tools take any start of a long option that fits only one.
    const long = head && shape.long.find((full) => full === head || (shape.into && head.length > 2 && full.startsWith(head)));
    const [, letter, rest] = (!head && short.exec(arg)) || [];
    if (!long && !letter) continue;
    const value = long ? glued ?? args[(i += 1)] : rest || args[(i += 1)];
    if (letter === 't' || long === '--target-directory') into ??= value;
  }
  return { into, words };
}
