// `lazyel evidence`: the evidence ids of the running conversation, for writing markers
// (docs/evidence-markers.md), and with `lines` the claim check's verdict on each report line.
// Read-only: it reads the host's transcript and writes nothing. It prints ids, grades, scopes,
// column names, line numbers and rule ids, never a cell of the data.

import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { APP_DATA, snapshot } from '../command-transcript.mjs';
import { SEEN_FILE, sessionDigest } from '../hook-observation.mjs';
import { claimLines } from '../hooks.mjs';
import { ClaimBudgetError } from '../guards/claim-checks.mjs';
import { UsageError, lazyelHome, oneLine } from '../util.mjs';
import { evidenceStore } from './store.mjs';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const RECENT = 8;
const SHOWN = 60;

export const GUIDE = [
  '쓰는 법: 사실 줄 끝에 표지를 단다 (자세히: docs/evidence-markers.md)',
  '표지는 아래 [fact …] 글 자체다. /lz-evidence나 lazyel evidence 같은 명령 이름은 표지가 아니다: 줄에 적지 않는다.',
  '- 값: `- 2번 이체는 120,000원 [fact src=E3 key=id:2 field=amount value=120000]`',
  '- 개수: `- A-2210에서 나간 이체 3건 [fact op=count src=E3 where="from_acct=A-2210" value=3]`',
  '- 없음: `- \'선급금\'이 나온 줄은 없다 [fact op=absence src=E5 where="line~선급금"]`',
  '줄에 적는 수·날짜·이름은 표지의 값이거나 표지가 고른 행의 값이어야 한다. 수는 쉼표 없이 적는다.',
  '가공·실패·옛 판 근거는 쓰지 못한다. 좁힌 근거로 개수·없음·전체를 말하려면 그 조건을 where에 그대로 적는다.',
  '확인하지 못한 것은 "확인하지 못했다"고 쓴다. 동일·원본·조작 같은 결론은 근거가 보여 주는 만큼만 쓴다.',
].join('\n');

// Conversations of this user in every app folder (Antigravity CLI, App, IDE), newest first.
function recent(home) {
  const out = [];
  for (const app of APP_DATA) {
    const dir = join(home, '.gemini', app, 'brain');
    let names;
    try { names = readdirSync(dir); } catch { continue; }
    for (const id of names) {
      if (!UUID.test(id)) continue;
      try { out.push({ id, at: lstatSync(join(dir, id, '.system_generated', 'logs', 'transcript.jsonl')).mtimeMs }); } catch { /* no transcript yet */ }
    }
  }
  return out.sort((a, b) => b.at - a.at).slice(0, RECENT);
}

function load(home, id, workspace) {
  try {
    const data = snapshot(home, id);
    return data ? evidenceStore(data, { workspace }) : null;
  } catch { return null; }
}

// The conversation whose tool call the hook saw last in this folder, as the hook keeps it (a
// digest of its id): the call that runs this very command. Null when the hook saw nothing recent.
const HOOK_FRESH_MS = 10 * 60 * 1000;
function hookSession(env, cwd) {
  try {
    const seen = JSON.parse(readFileSync(join(lazyelHome(env), SEEN_FILE), 'utf8')).PreToolUse;
    const age = Date.now() - Date.parse(seen.at);
    return age >= -5000 && age <= HOOK_FRESH_MS && seen.workspace === realpathSync(cwd) && typeof seen.session === 'string' ? seen.session : null;
  } catch { return null; }
}

// A path as this folder is compared with it: forward slashes, no trailing slash, and on Windows
// one case (`C:\Work` and `c:/work/` are the same folder).
const sameCase = process.platform === 'win32' ? (path) => path.toLowerCase() : (path) => path;
const folderOf = (path) => sameCase(String(path ?? '').replaceAll('\\', '/').replace(/\/+$/, ''));

// The conversation that is running this very command: the one the host names to its shell (its
// sandbox lets no folder be listed), else the one the hook just saw here, else one
// whose last call is `lazyel evidence`, else the newest one working in this folder.
function running(env, home, cwd) {
  const named = env.ANTIGRAVITY_CONVERSATION_ID;
  if (UUID.test(named ?? '')) {
    const store = load(home, named, cwd.replaceAll('\\', '/'));
    if (store) return { id: named, store };
  }
  const workspace = folderOf(cwd);
  let real = workspace;
  try { real = folderOf(realpathSync(cwd)); } catch { /* keep as given */ }
  const hooked = hookSession(env, cwd);
  let fallback = null;
  for (const { id } of recent(home)) {
    const store = load(home, id, cwd.replaceAll('\\', '/'));
    if (!store) continue;
    if (hooked && sessionDigest(id) === hooked) return { id, store };
    const inside = (path) => { const at = folderOf(path); return at === workspace || at === real || at.startsWith(`${workspace}/`) || at.startsWith(`${real}/`); };
    const here = store.items.some((item) => inside(item.cwd) || inside(item.path));
    const last = store.items.at(-1);
    if (here && last?.tool === 'command' && /\blazyel\b["']?\s+evidence\b/.test(last.command)) return { id, store };
    if (here) fallback ??= { id, store };
  }
  return fallback;
}

const GRADE = { primary: '원본', typed: '직접 적은 값(근거 불가)', processed: '가공(다시 계산 못 함, 참고 표시)', failed: '실패(근거 불가)' };
const STANDING = { superseded: '옛 판(근거 불가): 다시 실행됨', stale: '옛 판(근거 불가): 그 뒤 파일이 바뀜' };

function scope(table) {
  const narrow = table.narrow ?? [];
  if (!narrow.length) return '전체';
  const said = [], closed = [];
  for (const n of narrow) {
    if (n.kind === 'where' && n.conditions) said.push(...n.conditions.map((c) => `where="${c}"`));
    else if (n.kind === 'grep' && n.pattern) said.push(`where="line~${n.pattern}"`);
    else closed.push(n.kind);
  }
  if (closed.length) return `부분(${[...new Set(closed)].join('·')}): 값 옮기기만 됨`;
  return `부분: 개수·없음·전체에는 ${said.join(' ')} 필요`;
}

function describe(store, item) {
  const name = item.tool === 'read' ? item.path.split('/').pop() : oneLine(item.tool === 'command' ? item.command : `검색 ${item.query}`, 72);
  const standing = store.standing(item);
  const grade = item.status === null ? '실행 중' : item.grade !== 'primary' ? `${GRADE[item.grade]}: ${item.why}` : STANDING[standing] ?? GRADE.primary;
  const lines = [`${item.id} ${grade} · ${name}`];
  if (item.grade !== 'primary' || standing !== 'current') return lines;
  const tables = store.tablesOf(item);
  for (const [k, table] of tables.entries()) {
    const id = tables.length > 1 ? `${item.id}.${k + 1}` : item.id;
    const label = table.label ? ` "${oneLine(table.label, 24)}"` : '';
    lines.push(`  ${id}${label} ${table.rows.length}행 [${oneLine((table.header ?? []).join(','), 120)}] · ${scope(table)}`);
  }
  if (!tables.length) lines.push(`  ${item.id} 0행 · ${scope({ narrow: item.tool === 'command' ? [...item.info.narrow, ...item.info.queries.flatMap((q) => q.narrow ?? [])] : [] })}`);
  return lines;
}

const VERDICT_WORD = { block: '막기', unverifiable: '판정불가', advisory: '참고', unmarked: '근거 미표시', verified: '표지 확인' };
const SAID = ['block', 'unverifiable', 'advisory', 'unmarked'];
const reportName = (entry) => entry.report ?? '최종 답';

// A line that states something a person can check against the files: a number or date, a quoted
// or capitalised name, or a conclusion word. Among these, one with a value no observed output holds
// verbatim (`unseen`) comes first: a value that changed on the way into the report.
const CONCRETE = /\d|["“”‘’「」]|[A-Z][A-Za-z]+|조작|위조|변조|날조|합성|원본|동일|같은 파일|일치|결론|판정|단정|확실|틀림없|tamper|forg|manipulat|identical|original|genuine|fake/;
const RANK = (line) => (line.verdict === 'block' ? 0 : line.unseen?.length ? 1 : CONCRETE.test(line.excerpt) ? 2 : 3);
const judged = (line) => `L${line.line}${line.excerpt ? ` ${line.excerpt}` : ''} — ${line.reason}${line.unseen?.length ? ` · 출력에 없음: ${line.unseen.slice(0, 3).join(', ')}` : ''}`;

// For each report file: how many lines a machine stood behind (a marker recomputed, values in one
// output row, a sum worked out: lib/evidence/judge.mjs), how many a person has to judge and how
// many Stop sent back, then the lines to judge grouped by reason: sent back first, then values no
// output shows, then concrete ones. A reason shows three lines and `같은 이유 N줄 더`; past `shown`
// entries, `…외 N줄`. It never asks for a rewrite. Only report files: a final answer is where this
// list is shown. `gap` puts a blank line before each file. The report is read as it stands when the
// command runs, also while the answer is still being written, and the last line says so.
const PER_REASON = 3;
const AS_OF = '(이 명령을 돌린 때 저장된 보고서를 본 것이다. 뒤에 고친 줄은 들어 있지 않다. 사람이 판단할 목록이니 보고서는 고치지 않는다. 전체: lazyel evidence lines)';
const NOT_IN_TIME = '근거 확인 — 시간 안에 끝내지 못해 검사하지 못했다';
// Where the list is empty: reports that were read and hold nothing to list are not "no report".
function nothingListed(entries) {
  const read = entries.filter((entry) => entry.report !== null).map((entry) => entry.report);
  return read.length ? [`근거 확인 — ${read.slice(0, 5).join(', ')}${read.length > 5 ? ` 외 ${read.length - 5}개` : ''}: 표지가 붙은 줄도 사람이 판단할 줄도 없다`, AS_OF]
    : ['근거 확인 — 이 대화가 지금까지 쓴 보고서 파일(.md·.txt·.rst·.adoc)을 기록에서 찾지 못했다. 검사한 것이 없다'];
}
function judgeList(entries, { shown, gap }) {
  const files = entries.filter((entry) => entry.report !== null && (entry.unread || entry.lines.some((line) => line.reason || line.verdict === 'verified')));
  const room = typeof shown === 'function' ? shown(files.length) : shown;
  const parts = [];
  for (const entry of files) {
    if (gap) parts.push('');
    // A report that could not be read was not checked at all: said, not passed over.
    if (entry.unread) {
      parts.push(`근거 확인 — ${entry.report}: 읽지 못해 판정불가 (${entry.unread})`);
      continue;
    }
    const listed = entry.lines.filter((line) => line.reason && !line.check).sort((a, b) => RANK(a) - RANK(b) || a.line - b.line);
    const machine = entry.counts.verified + entry.lines.filter((line) => line.check === 'row' || line.check === 'derived').length;
    const { block } = entry.counts;
    parts.push(`근거 확인 — 기계 확인 ${machine}줄 · 판단 필요 ${listed.length - block}줄 · 막음 ${block}줄${files.length > 1 ? ` (${entry.report})` : ''}`);
    const groups = new Map();
    for (const line of listed) {
      const key = line.verdict === 'block' ? 'block' : `${line.reason}|${line.unseen?.length ? 1 : 0}`;
      groups.set(key, [...(groups.get(key) ?? []), line]);
    }
    const rows = [];
    for (const [key, group] of groups) {
      const cap = key === 'block' ? Infinity : PER_REASON;
      for (const line of group.slice(0, cap)) rows.push({ text: judged(line), lines: 1 });
      const more = group.slice(cap).sort((a, b) => a.line - b.line);
      if (more.length) rows.push({ text: `같은 이유 ${more.length}줄 더: ${more.slice(0, 8).map((line) => `L${line.line}`).join(', ')}${more.length > 8 ? ' …' : ''}`, lines: more.length });
    }
    for (const row of rows.slice(0, room)) parts.push(`- ${row.text}`);
    const left = rows.slice(room).reduce((n, row) => n + row.lines, 0);
    if (left) parts.push(`- …외 ${left}줄`);
  }
  return parts.length ? [...parts, AS_OF] : [];
}

// The section `lazyel finish`/`report` adds to the receipt the model relays unchanged. `expected`:
// the run asked for a report with markers, so that finding nothing, or no time to look, is said; to
// any other run it adds nothing.
export function receiptSection({ env, cwd, conversationId, budget = 3000, shown = 15, expected = false }) {
  try {
    const entries = claimLines({ conversationId, cwd, workspacePaths: [cwd] }, env, { budget, everywhere: true });
    const list = judgeList(entries, { shown, gap: true });
    return list.length || !expected ? list : ['', ...nothingListed(entries)];
  } catch {
    return expected ? ['', NOT_IN_TIME] : [];
  }
}

// `evidence lines --summary`: the same list in at most 15 lines, for a model outside a /lz run
// (/lz-evidence) to paste unchanged as the last lines of its final answer.
const SUMMARY_LINES = 15;
const summaryRoom = (files) => Math.max(1, Math.floor((SUMMARY_LINES - 1 - 2 * files) / files));

// `evidence lines [<report>]`: what the Stop claim check makes of each line of this conversation's
// reports and final answer, whether or not Stop said anything (lib/hooks.mjs claimLines).
function linesCommand({ env, cwd, id, only, flags, say }) {
  let entries;
  try {
    entries = claimLines({ conversationId: id, cwd, workspacePaths: [cwd] }, env, { everywhere: true });
  } catch (error) {
    if (!(error instanceof ClaimBudgetError)) throw error;
    say(NOT_IN_TIME);
    return flags.summary ? 0 : 1;
  }
  if (only !== undefined) {
    const path = resolve(cwd, only);
    const rel = relative(cwd, path);
    const name = rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.replaceAll('\\', '/') : basename(path);
    // The file itself where it is one of them; a bare name also finds a report in another folder.
    let real = path;
    try { real = realpathSync.native(path); } catch { /* not there, or not under this name */ }
    const exact = entries.filter((entry) => entry.file === real);
    entries = exact.length ? exact : entries.filter((entry) => entry.report === name);
    if (!entries.length) {
      say(`대화 ${id.slice(0, 8)}의 기록에 ${name}을(를) 쓴 일이 지금까지 없다. 검사하지 않았다`);
      return 1;
    }
  }
  if (flags.summary) {
    const list = judgeList(entries, { shown: summaryRoom, gap: false });
    say((list.length ? list : nothingListed(entries)).join('\n'));
    return 0;
  }
  if (flags.json) say(JSON.stringify({ conversation: id, reports: entries }));
  else if (!entries.length) say(`대화 ${id.slice(0, 8)}: 검사한 보고서나 최종 답이 없다`);
  for (const entry of flags.json ? [] : entries) {
    if (entry.unread) { say(`${reportName(entry)}: 읽지 못해 판정불가 — ${entry.unread}`); continue; }
    say(`${reportName(entry)} (${entry.total}줄): ${[...SAID, 'verified'].map((verdict) => `${VERDICT_WORD[verdict]} ${entry.counts[verdict]}`).join(' · ')}`);
    for (const line of entry.lines) if (line.reason && !line.check) say(`  ${judged(line)} (${line.rules.join(', ')})`);
  }
  return entries.some((entry) => entry.counts.block) ? 1 : 0;
}

export function evidenceCommand({ env, cwd, positional = [], flags, say }) {
  const home = env.HOME || env.USERPROFILE;
  const lines = positional[0] === 'lines';
  if (lines ? positional.length > 2 : positional.length > 1 || (positional.length && positional[0] !== 'guide')) {
    throw new UsageError('evidence [guide | lines [<보고서>] [--summary]] [--conversation <대화 ID>] [--json]');
  }
  if (positional[0] === 'guide') return say(GUIDE);
  if (!home) throw new UsageError('evidence: 홈 폴더를 알 수 없다');
  const workspace = cwd.replaceAll('\\', '/');
  let found;
  if (flags.conversation !== undefined) {
    if (typeof flags.conversation !== 'string' || !UUID.test(flags.conversation)) throw new UsageError('evidence --conversation <대화 ID>');
    const store = load(home, flags.conversation, workspace);
    found = store && { id: flags.conversation, store };
  } else found = running(env, home, cwd);
  if (lines) {
    if (!found && flags.summary) return say('근거 확인 — 이 대화의 기록을 찾지 못해 검사하지 못했다 (--conversation <대화 ID>로 대화를 줄 수 있다)');
    if (!found) throw new UsageError('evidence lines: 이 폴더에서 돈 대화의 기록을 찾지 못했다. --conversation <대화 ID>를 준다');
    return linesCommand({ env, cwd, id: found.id, only: positional[1], flags, say });
  }
  if (!found) {
    say('이 폴더에서 도는 대화의 기록을 읽지 못했다. 근거 ID는 읽기·명령·검색 호출을 처음부터 센 번호다(E1, E2 …). 읽은 파일은 src=파일이름으로 적어도 된다.');
    say(GUIDE);
    return 1;
  }
  const { id, store } = found;
  if (flags.json) {
    return say(JSON.stringify({ conversation: id, evidence: store.items.map((item) => ({
      id: item.id, check: item.hash, tool: item.tool, grade: item.grade, standing: store.standing(item), why: item.why,
      tables: item.grade === 'primary' ? store.tablesOf(item).map((t) => ({ rows: t.rows.length, columns: t.header ?? [], narrow: (t.narrow ?? []).map((n) => n.kind) })) : [],
    })) }));
  }
  say(`대화 ${id.slice(0, 8)}의 근거 ${store.items.length}개${store.items.length > SHOWN ? ` (최근 ${SHOWN}개만)` : ''}`);
  for (const item of store.items.slice(-SHOWN)) for (const line of describe(store, item)) say(line);
  say(GUIDE);
  return 0;
}
