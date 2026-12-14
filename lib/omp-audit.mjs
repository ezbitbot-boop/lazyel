// OMP assigns the child's UUID, not the caller. Bind the name supplied at spawn
// to that UUID via the host's parent tool call and the child's session header.
// These are host-owned ledgers, not files nominated by the model at settlement.
import { closeSync, constants, fstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, sep } from 'node:path';
import { UsageError } from './util.mjs';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const limit = 32 * 1024 * 1024;
const real = (p) => realpathSync.native(p);
const bad = () => new UsageError('발급한 감사 ID에 해당하는 검증자 원장·부모 spawn·최종 판정을 확인하지 못했다. 확인됨으로 닫지 않는다');

function ledger(path, headerOnly = false) {
  if (real(path) !== path) throw bad();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || (!headerOnly && stat.size > limit)) throw bad();
    if (!headerOnly) return readFileSync(fd, 'utf8');
    const buf = Buffer.alloc(Math.min(stat.size, 16384));
    const n = readSync(fd, buf, 0, buf.length, 0);
    return buf.toString('utf8', 0, n);
  } finally { closeSync(fd); }
}
function header(text) {
  for (const line of text.split('\n', 3)) {
    const row = JSON.parse(line);
    if (row.type === 'session') return row;
    if (row.type !== 'title') break;
  }
  throw bad();
}

export function ompAuthor(dir, workspace) {
  if (!dir || !isAbsolute(dir)) return null;
  try {
    const root = real(dir), cwd = real(workspace);
    if (root === cwd || root.startsWith(cwd + sep)) return null;
    const names = readdirSync(root).filter((name) => name.endsWith('.jsonl'));
    if (names.length !== 1) return null;
    const path = join(root, names[0]);
    const row = header(ledger(path, true));
    return !row.parentSession && UUID.test(row.id) && real(row.cwd) === cwd ? { path, id: row.id } : null;
  } catch { return null; }
}

export function ompAudit(author, draft, workspace) {
  try {
    if (!author || !/^Audit[0-9a-f]{24}$/.test(draft.auditId)) throw bad();
    const parent = ledger(author.path);
    const root = header(parent);
    const cwd = real(workspace);
    if (root.id !== author.id || root.parentSession || real(root.cwd) !== cwd) throw bad();
    const spawned = parent.split('\n').some((line) => {
      if (!line.includes(draft.auditId) || !line.includes('toolCall')) return false;
      const m = JSON.parse(line).message;
      return m?.role === 'assistant' && m.content?.some((c) => c.type === 'toolCall' && c.name === 'task'
        && c.arguments?.tasks?.some((t) => t.name === draft.auditId));
    });
    if (!spawned) throw bad();
    const child = ledger(join(author.path.slice(0, -'.jsonl'.length), `${draft.auditId}.jsonl`));
    const h = header(child);
    if (!UUID.test(h.id) || h.id === author.id || real(h.parentSession) !== author.path || real(h.cwd) !== cwd) throw bad();
    // Only accept the last actual assistant turn. A tool result, earlier answer,
    // quoted protocol, or interrupted turn is not the verifier's final decision.
    let last;
    for (const line of child.trimEnd().split('\n').reverse()) {
      const row = JSON.parse(line);
      if (row.type === 'message') { last = row.message; break; }
    }
    if (last?.role !== 'assistant' || last.stopReason !== 'stop' || last.content.some((c) => c.type === 'toolCall')) throw bad();
    const text = last.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
    const verdict = /^LZ-AUDIT (Audit[0-9a-f]{24}) ([0-9a-f]{64}) (OK|RETURN) ([^\r\n]+)$/u.exec(text);
    if (!verdict || verdict[1] !== draft.auditId || verdict[2] !== draft.digest || !verdict[4].trim()) throw bad();
    return { id: h.id, receipt: verdict[4], issues: verdict[3] === 'RETURN' ? verdict[4] : null };
  } catch { throw bad(); }
}
