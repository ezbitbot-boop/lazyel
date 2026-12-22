// Small conversations for the two case tables: honest-cases.mjs (true lines) and false-cases.mjs
// (false words beside a right marker). LAZYEL_ROOT names another checkout to judge.
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = process.env.LAZYEL_ROOT ?? fileURLToPath(new URL('../..', import.meta.url));
const { evidenceFindings } = await import(pathToFileURL(join(root, 'lib/evidence/check.mjs')));
const { evidenceStore } = await import(pathToFileURL(join(root, 'lib/evidence/store.mjs')));
const WS = '/case';
export const read = (file, out, args = {}) => ({ name: 'view_file', args: { AbsolutePath: `${WS}/${file}`, ...args }, out });
export const run = (line, out, code = 0) => ({ name: 'run_command', args: { CommandLine: line, Cwd: WS }, out, code });
export const search = (args, out) => ({ name: 'grep_search', args, out });
export const write = (file, content) => ({ name: 'write_to_file', args: { TargetFile: `${WS}/${file}`, CodeContent: content }, out: '' });
export function conversation(steps, ask = '자료를 조사해 주세요') {
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: ask }];
  for (const [i, s] of steps.entries()) {
    rows.push({ step_index: 2 * i + 2, type: 'PLANNER_RESPONSE', tool_calls: [{ name: s.name, args: s.args }] },
      { step_index: 2 * i + 3, type: 'GENERIC', status: 'DONE', content: s.out ?? '', exit_code: s.name === 'run_command' ? s.code ?? 0 : undefined });
  }
  return evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace: WS });
}
// One word a line: `block:rule`, `verified`, `note:rule` or `none`; `at` picks a line (1 is the first).
export function judge(store, report, at) {
  const { findings, verified } = evidenceFindings({ report, store, document: true });
  const verdict = (n) => {
    const mine = findings.filter((f) => f.line === n), block = mine.find((f) => f.block);
    return block ? `block:${block.rule}` : verified.has(n) ? 'verified' : mine.length ? `note:${mine.map((f) => f.rule)}` : 'none';
  };
  return at ? verdict(at) : report.split('\n').map((_, i) => verdict(i + 1));
}
