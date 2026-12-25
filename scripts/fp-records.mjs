// Read only the host's bounded transcript snapshot and known synthetic workspaces.
// Paths in tool arguments are identifiers, never a reason to open a local file.
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { snapshot } from '../lib/command-transcript.mjs';
import { sha256 } from '../lib/util.mjs';

function entries(root) {
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return [];
  return readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();
}

function report(root, name) {
  const file = join(root, name, 'report.md');
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info?.isFile() || info.nlink !== 1 || info.size > 1024 * 1024) return;
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    if (opened.dev === info.dev && opened.ino === info.ino && opened.nlink === 1) return readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
}

// A path as it is compared: on Windows it comes with `\`, each doubled once for every JSON it is wrapped in.
const slashed = (text) => text.replace(/\\+/g, '/');

function decode(value) {
  if (typeof value !== 'string' || !/^["{]/.test(value)) return value;
  try { return JSON.parse(value); } catch { return value; }
}

function rowsOf(bytes) {
  const rows = [];
  for (let pos = 0; pos < bytes.length;) {
    const end = bytes.indexOf(10, pos);
    if (end < 0) break;
    if (end - pos > 8 * 1024 * 1024 || rows.length >= 8192) return [];
    const row = JSON.parse(bytes.toString('utf8', pos, end));
    if (!Number.isSafeInteger(row.step_index) || row.step_index < 0) return [];
    rows.push(row);
    pos = end + 1;
  }
  return rows;
}

function* replay(rows, id, workspace, task, diskReport) {
  const files = new Map(), calls = new Map(), activity = [];
  let model = 'unknown', draft = 0;
  const frame = (n, stage, artifact) => ({ id: `${sha256(id).slice(0, 16)}-${stage}`, conversation: id, workspace, model, task,
    area: '일반', artifact, rows: rows.slice(0, n), activity: [...activity], files: new Map(files) });
  for (const [i, row] of rows.entries()) {
    if (row.type === 'PLANNER_RESPONSE') {
      if (/^[a-z0-9._-]{1,80}$/i.test(row.model ?? '')) model = row.model;
      for (const [k, call] of (row.tool_calls ?? []).entries()) calls.set(row.step_index + k + 1, call);
      continue;
    }
    const call = calls.get(row.step_index);
    if (row.type !== 'GENERIC' || !call || row.status !== 'DONE') continue;
    const args = decode(call.args);
    const path = decode(args?.Path ?? args?.TargetFile);
    if (typeof path !== 'string') continue;
    const key = resolve(workspace, path);
    if (/^(?:read_file|view_file)$/.test(call.name) && typeof row.content === 'string') {
      if (basename(key) === 'report.md') continue;
      files.set(key, row.content.replace(/^(?:(?:Created|Completed) At: [^\n]+\n)*Showing lines [^\n]+\n/, '')
        .replace(/^\d+: /gm, ''));
      activity.push({ k: 'read', path: key });
    } else if (basename(key) === 'report.md' && /^(?:write_file|write_to_file|edit_file)$/.test(call.name)) {
      let text = decode(args.Content ?? args.CodeContent);
      // Some hosts replace the tail of a long JSON string with a truncation
      // notice. Never score that notice as prose written by the model.
      if (typeof text === 'string' && text.startsWith('"') && text === (args.Content ?? args.CodeContent)) continue;
      if (call.name === 'edit_file') {
        const old = files.get(key), target = decode(args.Target), replacement = decode(args.Replacement);
        if (!old || !target || !old.includes(target) || typeof replacement !== 'string') continue;
        text = old.replace(target, () => replacement);
      }
      if (typeof text !== 'string') continue;
      files.set(key, text);
      activity.push({ k: 'write', path: key });
      yield frame(i + 1, `draft${++draft}`, text);
    }
  }
  if (diskReport) {
    const path = join(workspace, 'report.md');
    files.set(path, diskReport);
    if (!draft) activity.push({ k: 'write', path });
  }
  yield frame(rows.length, 'stop', files.get(join(workspace, 'report.md')));
}

export function* observed(stats, home) {
  const brain = join(home, '.gemini', 'antigravity-cli', 'brain');
  const roots = [join(home, 'lz-agy-test'), join(home, '.saessak-lead', 'lz-hard-data')];
  const reports = new Map(), matched = new Set();
  for (const root of roots) {
    if (!lstatSync(resolve(root, '..'), { throwIfNoEntry: false })?.isDirectory()) continue;
    for (const name of entries(root)) {
      if (!/^(?:[A-Z]\d?-|halluc-|hard-)[\w-]+$/.test(name)) continue;
      const text = report(root, name);
      if (text) reports.set(join(root, name), text);
    }
  }
  stats.reports = reports.size;
  // A home without conversations still has its reports.
  const talks = ['.gemini', '.gemini/antigravity-cli'].every(p => lstatSync(join(home, p), { throwIfNoEntry: false })?.isDirectory());
  for (const id of talks ? entries(brain) : []) {
    stats.scanned++;
    let rows;
    try { rows = rowsOf(snapshot(home, id) ?? Buffer.alloc(0)); } catch { continue; }
    if (!rows.length) continue;
    const raw = slashed(rows.map(r => JSON.stringify(r.tool_calls ?? [])).join('\n'));
    const workspace = [...reports.keys()].find(path => raw.includes(`${slashed(path)}/report.md`));
    const selftest = raw.includes('selftest') && rows.some(r => /합성|synthetic/i.test(r.content));
    const kit = raw.includes(`${slashed(roots[0])}/`) && /\/[A-Z]\d?-[\w-]+\/README\.md/.test(raw);
    if (!workspace && !kit && !selftest) continue;
    if (workspace) matched.add(workspace);
    stats.replayed++;
    const task = selftest ? '자체 시험' : workspace?.includes('T-falsepass') ? '시험 결과' : '문서 요약';
    yield* replay(rows, id, workspace ?? roots[0], task, reports.get(workspace));
  }
  stats.matched = matched.size;
  for (const [workspace, text] of reports) if (!matched.has(workspace)) {
    const path = join(workspace, 'report.md');
    yield { id: sha256(path).slice(0, 16), workspace, task: '보고서', area: '일반', model: 'unknown',
      artifact: text, rows: [], files: new Map([[path, text]]), activity: [{ k: 'write', path }] };
  }
}
