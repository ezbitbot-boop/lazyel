// Local diagnostics only, never approval or evidence. Only the hook's final
// answer crosses this boundary: no tool args, workspace or user messages.
import { randomBytes } from 'node:crypto';
import { appendFileSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { sessionDigest } from './hook-observation.mjs';
import { redactSecrets } from './guards/redact.mjs';
import { isMcpTool } from './mcp-call.mjs';
import { GUARDED_TOOLS } from './tool-routes.mjs';
import { UsageError, bytes, lazyelHome, oneLine, writeAtomic } from './util.mjs';

const MAX_BYTES = 1024 * 1024;
const SESSIONS = 64;
const LOG = /^[a-f0-9]{64}\.jsonl$/;
// `note`: a Stop that said nothing to the model and left claim-check notes for the human.
const DECISIONS = new Set(['ask', 'force_ask', 'deny', 'continue', 'note']);
const tools = new Set([...GUARDED_TOOLS, 'Stop', 'unknown']);
const stat = file => lstatSync(file, { throwIfNoEntry: false });
const ordinary = entry => entry?.isFile() && entry.nlink === 1;
function clean(text) {
  // A Windows path can contain spaces. Never leave its tail in the log.
  const first = text.split(/[\r\n]/, 1)[0].replace(/(?:~[\\/]\.lazyel[\\/]|\b[a-z]:[\\/]|\\\\|(?<![:/])\/\/).*/i, '[가림]');
  return oneLine(redactSecrets(first).text.replace(/[\u0080-\u009f\u202a-\u202e\u2066-\u2069]/g, ''), 512);
}

function files(dir) {
  if (!stat(dir)?.isDirectory()) return [];
  const list = [];
  for (const name of readdirSync(dir)) {
    if (!LOG.test(name)) continue;
    const path = join(dir, name);
    const entry = stat(path);
    if (ordinary(entry)) list.push({ path, session: name.slice(0, 64), modified: entry.mtimeMs });
  }
  return list.sort((a, b) => b.modified - a.modified);
}

// Serialize the short append/rotation with human annotations. A busy or
// unwritable journal must never delay the host decision (already printed).
function withWriter(dir, action) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!stat(dir)?.isDirectory()) throw new UsageError('훅 결정 기록 폴더를 열 수 없다');
  const lock = join(dir, '.writer');
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; ; attempt++) {
    try {
      closeSync(openSync(lock, 'wx', 0o600));
      break;
    } catch (error) {
      if (error.code !== 'EEXIST' || attempt >= 20) throw error;
      const entry = stat(lock);
      if (ordinary(entry) && Date.now() - entry.mtimeMs > 60000) unlinkSync(lock);
      else Atomics.wait(wait, 0, 0, 5);
    }
  }
  try { return action(); } finally { unlinkSync(lock); }
}

function readLog(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const entry = fstatSync(fd);
    if (!ordinary(entry) || entry.size > MAX_BYTES) return null;
    return readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
}

// Keep only bounded rule IDs (including add-on IDs), on both write and read.
function safeFindings(items) {
  const findings = [];
  for (const item of items) {
    if (!Number.isSafeInteger(item?.line) || item.line < 1 || typeof item.rule !== 'string'
        || !/^[a-zA-Z][\w-]{0,63}$/.test(item.rule) || clean(item.rule) !== item.rule) continue;
    findings.push({ line: item.line, rule: item.rule });
    if (findings.length === 64) break;
  }
  return findings;
}

export function recordDecision(env, conversationId, name, { decision, guard, reason, findings }) {
  if (!DECISIONS.has(decision)) return;
  const session = sessionDigest(conversationId) ?? sessionDigest('unknown');
  // The name of an eager MCP tool holds that of a server, which is the user's: the kind is enough.
  const tool = tools.has(name) ? name : isMcpTool(name) ? 'call_mcp_tool' : 'unknown';
  // null, "fp" and "ok" have the same byte length so marking a full log fits.
  const row = { id: randomBytes(8).toString('hex'), at: new Date().toISOString(), session, tool, decision, guard, reason: clean(reason), mark: null };
  if (findings) row.findings = safeFindings(findings);
  const line = JSON.stringify(row) + '\n';
  const dir = join(lazyelHome(env), 'asks');
  const path = join(dir, `${session}.jsonl`);
  withWriter(dir, () => {
    const entry = stat(path);
    if (entry && !ordinary(entry)) return;
    const fd = openSync(path, constants.O_APPEND | constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
    let replacement;
    try {
      const current = fstatSync(fd);
      if (!ordinary(current)) return;
      const { size } = current;
      const last = Buffer.alloc(1);
      if (size && readSync(fd, last, 0, 1, size - 1) !== 1) throw new UsageError('결정 기록 끝을 읽지 못했다');
      const separator = size && last[0] !== 10 ? '\n' : '';
      if (size + separator.length + bytes(line) <= MAX_BYTES) appendFileSync(fd, separator + line);
      else {
        // Even a restored journal larger than the cap has a bounded, readable tail.
        // Include the preceding byte so a line exactly at the boundary survives.
        const start = Math.max(0, size - MAX_BYTES / 2 - 1);
        const tail = Buffer.alloc(size - start);
        for (let offset = 0; offset < tail.length;) {
          const n = readSync(fd, tail, offset, tail.length - offset, start + offset);
          if (!n) throw new UsageError('결정 기록 끝을 읽지 못했다');
          offset += n;
        }
        const cut = start ? tail.indexOf(10) : -1;
        if (start && cut < 0) throw new UsageError('결정 기록에서 온전한 줄을 찾지 못했다');
        replacement = Buffer.concat([tail.subarray(cut + 1), Buffer.from(separator + line)]);
      }
    } finally { closeSync(fd); }
    if (replacement) writeAtomic(path, replacement);
    const older = files(dir).filter(file => file.path !== path);
    for (const file of older.slice(SESSIONS - 1)) unlinkSync(file.path);
  });
}

const ID = /^[0-9a-f]{16}$/;
const question = decision => decision === 'ask' || decision === 'force_ask';

function parseRow(line, session) {
  if (!line.startsWith('{') || line.length > 8192) return null;
  try {
    const row = JSON.parse(line);
    if (row.session !== session || typeof row.id !== 'string' || !ID.test(row.id)
        || typeof row.at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(row.at)
        || !tools.has(row.tool) || !DECISIONS.has(row.decision) || typeof row.guard !== 'string'
        || !/^[a-zA-Z][\w-]{0,63}$/.test(row.guard) || typeof row.reason !== 'string'
        || ![null, 'fp', 'ok'].includes(row.mark)) return null;
    return row;
  } catch { return null; } // A torn last line does not hide earlier events.
}

function* readableLogs(home, onUnreadable) {
  for (const file of files(join(home, 'asks')).slice(0, SESSIONS)) {
    let text;
    try { text = readLog(file.path); }
    catch (error) {
      if (error.code === 'ENOENT') continue; // rotated out
      if (error.code !== 'EACCES' && error.code !== 'EPERM') throw error;
      onUnreadable();
      continue;
    }
    if (text === null) { onUnreadable(); continue; }
    yield { file, text };
  }
}

function* events(home, start, now, onUnreadable) {
  for (const { file, text } of readableLogs(home, onUnreadable)) {
    for (const line of text.split('\n')) {
      const row = parseRow(line, file.session);
      if (!row) continue;
      const time = Date.parse(row.at);
      if (time >= start && time <= now) yield row;
    }
  }
}

const claimNotices = new Set(['claimStop', 'evidenceReminder', 'claimTimeout', 'claimUnchecked']);

// The last day at a glance for `doctor`: confirmation requests, and Stop notices of the claim check.
export function dailyCounts(home) {
  const now = Date.now();
  let asks = 0, claims = 0, unreadable = 0;
  for (const row of events(home, now - 86400000, now, () => unreadable++)) {
    if (question(row.decision)) asks++;
    else if (row.decision === 'continue' && claimNotices.has(row.guard)) claims++;
  }
  return { asks, claims, unreadable };
}

function summary(home, since, limit) {
  const match = /^([1-9]\d{0,4})([mhd])$/.exec(since);
  if (!match) throw new UsageError('asks --since: 30m, 24h, 1d처럼 기간을 쓴다');
  if (!/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > 500) throw new UsageError('asks --limit: 1~500');
  const now = Date.now();
  const start = now - Number(match[1]) * { m: 60000, h: 3600000, d: 86400000 }[match[2]];
  const guards = Object.create(null);
  const rules = Object.create(null);
  const groups = new Map();
  const recent = [];
  let asks = 0, unreadable = 0;
  for (const { at, id, session, tool, decision, guard, reason, mark, findings } of events(home, start, now, () => unreadable++)) {
    if (question(decision)) asks++;
    guards[guard] = (guards[guard] ?? 0) + 1;
    const ids = Array.isArray(findings) ? safeFindings(findings) : [];
    for (const { rule } of ids) rules[rule] = (rules[rule] ?? 0) + 1;
    const safe = ids.length ? `${clean(reason)}: ${ids.map(f => `${f.line}행 ${f.rule}`).join('; ')}` : clean(reason);
    const key = `${guard}:${decision}:${safe}`;
    if (!groups.has(key)) groups.set(key, { guard, decision, reason: safe, count: 0 });
    groups.get(key).count++;
    recent.push({ at, id, session, tool, decision, guard, reason: safe, mark, ...(ids.length && { findings: ids }) });
  }
  const repeated = [...groups.values()].filter(g => g.count > 1).sort((a, b) => b.count - a.count);
  const total = recent.length;
  recent.reverse().sort((a, b) => b.at.localeCompare(a.at));
  return { since, total, asks, guards, rules, recent: recent.slice(0, limit), repeated: repeated.slice(0, limit), ...(unreadable && { unreadable }) };
}

function markEvent(home, id, mark) {
  if (!ID.test(id) || !['fp', 'ok'].includes(mark)) throw new UsageError('asks mark <id> fp|ok');
  const dir = join(home, 'asks');
  return withWriter(dir, () => {
    let unreadable = 0;
    for (const { file, text } of readableLogs(home, () => unreadable++)) {
      if (!text.includes(id)) continue;
      const lines = text.split('\n');
      for (const [i, line] of lines.entries()) {
        const row = parseRow(line, file.session);
        if (row?.id !== id) continue;
        lines[i] = JSON.stringify({ ...row, mark });
        writeAtomic(file.path, lines.join('\n'));
        return { id, mark };
      }
    }
    throw new UsageError(unreadable ? `조회 가능한 기록에 해당 ID가 없다 (읽지 못한 기록 ${unreadable}개)` : '훅 결정 기록에 해당 ID가 없다');
  });
}

export function asksCommand(home, positional, flags, say) {
  if (positional.length) {
    if (positional.length !== 3 || positional[0] !== 'mark') throw new UsageError('asks mark <id> fp|ok');
    const result = markEvent(home, positional[1], positional[2]);
    return say(flags.json ? JSON.stringify(result) : `${result.id} ${result.mark}`);
  }
  const data = summary(home, flags.since ?? '1d', flags.limit ?? '20');
  if (flags.json) return say(JSON.stringify(data, null, 2));
  say(`최근 ${data.since} 결정 ${data.total}건, 확인 요청 ${data.asks}건 (force_ask 포함)`);
  if (data.unreadable) say(`읽지 못한 기록 ${data.unreadable}개는 집계에서 제외했다`);
  if (!data.total) return 0;
  say(`가드별: ${Object.entries(data.guards).map(([name, n]) => `${name} ${n}`).join(', ')}`);
  if (Object.keys(data.rules).length) say(`규칙별: ${Object.entries(data.rules).map(([name, n]) => `${name} ${n}`).join(', ')}`);
  for (const group of data.repeated) say(`반복 ${group.count}회 ${group.guard} ${group.decision} — ${group.reason}`);
  for (const row of data.recent) say(`${row.at} ${row.id} ${row.mark ?? '-'} ${row.session.slice(0, 12)} ${row.tool} ${row.decision} ${row.guard} — ${row.reason}`);
  return 0;
}
