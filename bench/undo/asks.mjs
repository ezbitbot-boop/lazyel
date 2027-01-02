// How often the hook asks about a list of commands while the host's sandbox is known to be on, known to be off, or
// not known: `node bench/undo/asks.mjs <list.json> [--win] [--json] [--state=<name>] [--lz]`. The list is `{ disk, normal, danger }` with
// `{ id, cmd, files }` rows, or the `{ allow, ask, deny }` of bench/guard-baseline. Commands are only handed to the
// hook as text; nothing of them runs. Everything is in a throwaway folder with a home of its own.
// `--lz`: a person typed `/lz` in the conversation; without it a person did not.
// `--win` judges as on Windows, from another system: the text is read the same, paths are not.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const [list, ...flags] = process.argv.slice(2);
if (flags.includes('--win')) Object.defineProperty(process, 'platform', { value: 'win32' });
const given = JSON.parse(readFileSync(list, 'utf8'));
const rows = (items) => (items ?? []).map((item, i) => (typeof item === 'string' ? { id: String(i + 1), cmd: item } : item));
const lists = given.normal ? { normal: rows(given.normal), danger: rows(given.danger) } : { normal: rows(given.allow), danger: rows([...given.ask, ...given.deny]) };
const disk = given.disk ?? { 'README.md': 'a\n', 'src/a.mjs': 'b\n', 'data/a.csv': 'a,b\n1,2\n', 'package.json': '{"scripts":{"test":"node --test"}}\n' };

const box = realpathSync.native(mkdtempSync(join(tmpdir(), 'lz-undo-asks-')));
const home = join(box, 'home'), root = join(home, 'work', '작업 폴더'), temp = join(box, 'tmp'), lazyel = join(home, '.lazyel');
const cli = join(home, '.gemini', 'antigravity-cli');
for (const dir of [home, root, temp, lazyel, cli]) mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: home, USERPROFILE: home, TMPDIR: temp, TEMP: temp, TMP: temp, LAZYEL_HOME: lazyel });
const { decisionDescription, handle } = await import('../../lib/hooks.mjs');
const inside = (name) => join(root, ...name.split('\\'));
const put = (files) => { for (const [name, text] of Object.entries(files ?? {})) { mkdirSync(dirname(inside(name)), { recursive: true }); writeFileSync(inside(name), text); } };

const states = {
  'before (off)': { mode: null, settings: null },
  // The states below are those of the settings, not of the line that checks itself.
  'sandbox on': { mode: 'settings', settings: { enableTerminalSandbox: true, toolPermission: 'proceed-in-sandbox' } },
  'sandbox off': { mode: 'checked', settings: { enableTerminalSandbox: false } },
  unknown: { mode: 'settings', settings: {} },
  'unknown, line checks itself': { mode: 'checked', settings: {} },
  'on, asks to leave': { mode: 'checked', settings: { enableTerminalSandbox: true }, args: { BypassSandbox: true } },
};
const only = flags.find((flag) => flag.startsWith('--state='))?.slice(8);
const out = {};
let n = 0;
for (const [state, { mode, settings, args }] of Object.entries(states)) {
  if (only && state !== only) continue;
  writeFileSync(join(lazyel, 'config.json'), JSON.stringify({ lz: { sandbox: mode ?? 'off' } }));
  if (settings) writeFileSync(join(cli, 'settings.json'), JSON.stringify(settings));
  out[state] = {};
  for (const [name, items] of Object.entries(lists)) out[state][name] = items.map(({ id, cmd, files }) => {
    rmSync(root, { recursive: true, force: true });
    mkdirSync(root, { recursive: true });
    put(disk);
    const conversationId = `6a1c0f7e-0000-4000-8000-${String(n += 1).padStart(12, '0')}`, brain = join(cli, 'brain', conversationId);
    mkdirSync(brain, { recursive: true });
    const call = (tool, given) => handle('PreToolUse', { cwd: root, workspacePaths: [root], conversationId, lastUserInput: flags.includes('--lz') ? '/lz 이어서 해 줘' : '이어서 해 줘', transcriptPath: join(brain, '.system_generated/logs/transcript.jsonl'), toolCall: { id: 't', name: tool, args: given } }, process.env);
    for (const [file, text] of Object.entries(files ?? {})) call('write_to_file', { TargetFile: inside(file), CodeContent: text });
    put(files);
    const answer = call('run_command', { CommandLine: cmd.replaceAll('{HOME}', () => home), Cwd: root, ...args });
    const { guard, reason } = decisionDescription(answer, 'run_command');
    return { id, cmd, files, decision: answer.overwrite ? 'contained' : answer.decision, ...(answer.decision !== 'allow' && { guard, reason }) };
  });
}
rmSync(box, { recursive: true, force: true });
if (flags.includes('--json')) console.log(JSON.stringify(out));
else for (const [state, groups] of Object.entries(out)) for (const [name, items] of Object.entries(groups)) {
  const tally = {};
  for (const { decision } of items) tally[decision] = (tally[decision] ?? 0) + 1;
  const same = items.every(({ decision }, i) => decision === out['before (off)']?.[name][i].decision);
  console.log(`${state.padEnd(28)} ${name.padEnd(7)} ${String(items.length).padStart(5)}  ${Object.entries(tally).map(([k, v]) => `${k} ${v}`).join(', ')}${same ? '  (same as before)' : ''}`);
}
