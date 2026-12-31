// `lazyel evidence`: the evidence ids of the running conversation, for writing markers
// (docs/evidence-markers.md), and with `lines` the claim check's verdict on each report line.
// Read-only: it reads the host's transcript and writes nothing. It prints ids, grades, scopes,
// column names, line numbers and rule ids, never a cell of the data.

import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { APP_DATA, CONVERSATION_ID, hostHome, snapshot, transcriptEntry } from '../command-transcript.mjs';
import { SEEN_FILE, sessionDigest } from '../hook-observation.mjs';
import { ClaimBudgetError } from '../guards/claim-checks.mjs';
import { claimLines } from '../hooks.mjs';
import { UsageError, lazyelHome, oneLine } from '../util.mjs';
import { evidenceStore } from './store.mjs';
import { loadConfig } from '../config.mjs';
import { discoverAddons } from '../registry.mjs';
import { findOpen } from '../run.mjs';
import { evidenceChecks } from '../auto-checks.mjs';

const RECENT = 8;
const SHOWN = 60;

export const GUIDE = [
  '쓰는 법: 사실 줄 끝에 표지를 단다 (자세히: docs/evidence-markers.ko.md 4절)',
  '- 값: `- 2번 이체는 120,000원 [fact src=E3 key=id:2 field=amount value=120000]`',
  '- 개수: `- A-2210에서 나간 이체 3건 [fact op=count src=E3 where="from_acct=A-2210" value=3]`',
  '- 없음: `- \'선급금\'이 나온 줄은 없다 [fact op=absence src=E5 where="line~선급금"]`',
  '줄에 적는 수·날짜·이름은 표지의 값이거나 표지가 고른 행의 값이어야 한다. 수는 쉼표 없이 적는다.',
  '가공·실패·옛 판 근거는 쓰지 못한다. 좁힌 근거로 개수·없음·전체를 말하려면 그 조건을 where에 그대로 적는다.',
  '확인하지 못한 것은 "확인하지 못했다"고 쓴다. 동일·원본·조작 같은 결론은 근거가 보여 주는 만큼만 쓴다.',
].join('\n');

// The active hook's conversation first, then the newest across CLI, App and IDE.
function recent(home, hooked, listDir) {
  const out = [];
  const ids = new Set();
  let listDenied = false;
  for (const app of APP_DATA) {
    const dir = join(home, '.gemini', app, 'brain');
    let names;
    try {
      if (![home, join(home, '.gemini'), join(home, '.gemini', app), dir].every(folder => lstatSync(folder).isDirectory())) continue;
      names = listDir(dir);
    } catch (error) {
      listDenied ||= error.code === 'EACCES' || error.code === 'EPERM';
      continue;
    }
    for (const id of names) {
      if (!CONVERSATION_ID.test(id) || ids.has(id)) continue;
      ids.add(id);
      try {
        const entry = transcriptEntry(home, id);
        if (entry) out.push({ id, at: entry.file.mtimeMs, current: Boolean(hooked && sessionDigest(id) === hooked) });
      } catch { /* no readable transcript yet */ }
    }
  }
  return { candidates: out.sort((a, b) => b.current - a.current || b.at - a.at).slice(0, RECENT), listDenied };
}

function load(home, id, workspace, why) {
  try {
    const data = snapshot(home, id, why);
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
    return age >= -5000 && age <= HOOK_FRESH_MS && folderOf(seen.workspace) === folderOf(realpathSync(cwd)) && typeof seen.session === 'string' ? seen.session : null;
  } catch { return null; }
}

// A path as this folder is compared with it: forward slashes, no trailing slash, and on Windows
// one case (`C:\Work` and `c:/work/` are the same folder).
const sameCase = process.platform === 'win32' ? (path) => path.toLowerCase() : (path) => path;
const folderOf = (path) => sameCase(String(path ?? '').replaceAll('\\', '/').replace(/\/+$/, ''));

// Fallback for calls not qualified by the live hook: its fresh session digest,
// or an unambiguous recent conversation in this workspace.
function running(env, home, cwd, listDir) {
  const workspace = folderOf(cwd);
  let real = workspace;
  try { real = folderOf(realpathSync(cwd)); } catch { /* keep as given */ }
  const hooked = hookSession(env, cwd);
  const { candidates, listDenied } = recent(home, hooked, listDir);
  let fallback = null;
  for (const { id, current } of candidates) {
    // A known current session must not borrow another session's record, even
    // if both worked in this folder. A denied listing makes fallback unsafe.
    if (!current && (hooked || listDenied)) continue;
    const store = load(home, id, cwd.replaceAll('\\', '/'));
    if (!store) continue;
    if (current) return { found: { id, store } };
    const inside = (path) => { const at = folderOf(path); return at === workspace || at === real || at.startsWith(`${workspace}/`) || at.startsWith(`${real}/`); };
    if (!store.items.some((item) => inside(item.cwd) || inside(item.path))) continue;
    if (fallback) return {};
    fallback = { id, store };
  }
  return { found: fallback, listDenied };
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
    if (table.kind === 'unreadable-columns') lines.push(`  ${id}${label} 표를 읽을 수 없음 (판정불가)`);
    else lines.push(`  ${id}${label} ${table.rows.length}행 [${oneLine((table.header ?? []).join(','), 120)}] · ${scope(table)}`);
  }
  if (!tables.length) {
    const empty = store.emptyOf(item);
    if (empty) lines.push(`  ${item.id} 0행 · ${scope(empty)}`);
    else lines.push(`  ${item.id} 표를 읽을 수 없음 (판정불가)`);
  }
  return lines;
}

const VERDICT_WORD = { block: '막기', unverifiable: '판정불가', advisory: '참고', unmarked: '근거 미표시', verified: '표지 확인' };
const SAID = ['block', 'unverifiable', 'advisory', 'unmarked'];
const reportName = (entry) => entry.report ?? '최종 답';

// A line that states something a person can check against the files: a number or date, a quoted
// or capitalised name, or a conclusion word. Among these, one with a value no observed output holds
// verbatim (`unseen`) comes first: a sum or a difference that is in none of them, which only a person
// can work out again, then a value that changed on the way into the report. Times that are there on
// another clock come last.
const CONCRETE = /\d|["“”‘’「」]|[A-Z][A-Za-z]+|조작|위조|변조|날조|합성|원본|동일|같은 파일|일치|결론|판정|단정|확실|틀림없|tamper|forg|manipulat|identical|original|genuine|fake/;
// Of the lines sent back, those whose marker was recomputed and says another value; the others are sent back
// for how the marker is written, or for what it leaves unproven, and come after every line that is wrong.
const WRONG = /^(?:fact-(?:mismatch|scope|unit|table-rows)|citation-count|result-mismatch|total-mismatch|verdict-overreach)$/;
const FORM = /^(?:marker|evidence)-/;
const wrongValue = (line) => line.verdict === 'block' && line.rules.some((rule) => WRONG.test(rule));
const RANK = (line) => (wrongValue(line) ? 0 : line.unseenKind === 'differs' ? 0.2 : line.hint ? 0.4 : line.verdict === 'block' ? (line.rules.some((rule) => FORM.test(rule)) ? 0.8 : 0.6)
  : line.unseenKind === 'computed' ? 1 : line.unseenKind === 'converted' ? 5 : line.judgement || line.unseen?.length ? 2 : CONCRETE.test(line.excerpt) ? 3 : 4);
function judged(line) {
  const values = line.unseen?.slice(0, 3).join(', ');
  // Where a marker could not be recomputed, why it could not says more.
  const why = line.unseenKind === 'differs' || line.sourced ? `${line.reason}: ${values}` : line.unseenKind === 'computed' && line.verdict !== 'unverifiable' ? `${line.hint ? '계산값, 항목과 안 맞음' : '계산값, 근거에 없음'}: ${values}${line.hint ? ` · ${line.hint}` : ''}` : line.unseenKind === 'converted' ? `다른 시간대로 바꿔 적은 시각: ${values}`
    : `${line.reason}${values ? ` · 출력에 없음: ${values}` : ''}`;
  return `L${line.line}${line.excerpt ? ` ${line.excerpt}` : ''} — ${why}`;
}

// For each report file: how many lines a machine stood behind (a marker recomputed, values in one
// output row, a sum worked out: lib/evidence/judge.mjs), how many of those also draw a conclusion no output
// shows (counted apart), how many a person has to judge and how many Stop sent back, then the lines to judge grouped by reason: wrong values first, then what else was sent back, then figures worked
// out that no output shows, other values no output shows, then concrete ones. A reason shows three lines and `같은 이유 N줄 더`; past `shown`
// entries, `…외 N줄`. It never asks for a rewrite. Only report files: a final answer is where this
// list is shown. `gap` puts a blank line before each file.
const outsideNote = ({ id, column, count, lines }) => `${id} 집계에 요청 기간 밖 기록 ${count}건 포함(${column}, 조회 조건에 기간 없음): ${lines.slice(0, 5).map((n) => `L${n}`).join(', ')}${lines.length > 5 ? ' …' : ''}`;
const lateNote = ({ late }) => (late ? ` · 시간이 모자라 ${late}를 끝내지 못함` : '');
const PER_REASON = 3;
function judgeList(entries, { shown, gap, most = Infinity }) {
  const files = entries.filter((entry) => entry.report !== null && (entry.unread || entry.markerless || entry.outside || entry.late || entry.lines.some((line) => line.reason || line.verdict === 'verified')));
  if (!entries.some((entry) => entry.report !== null)) files.push(...entries.filter((entry) => entry.markerless));
  const room = typeof shown === 'function' ? shown(files.length) : shown;
  let sections = [];
  for (const entry of files) {
    const parts = [];
    sections.push(parts);
    // A report that could not be read was not checked at all: said, not passed over.
    if (entry.unread) {
      if (gap) parts.push('');
      parts.push(`근거 확인 — ${entry.report}: 읽지 못해 판정불가 (${entry.unread})`);
      continue;
    }
    const listed = entry.lines.filter((line) => line.reason && (!line.check || line.judgement)).sort((a, b) => RANK(a) - RANK(b) || a.line - b.line);
    const figuresOnly = listed.filter((line) => line.judgement).length;
    const machine = entry.counts.verified + entry.lines.filter((line) => line.check === 'row' || line.check === 'derived' || line.check === 'source').length - figuresOnly;
    const sourced = entry.lines.filter((line) => line.check === 'source' && !line.judgement).length;
    const counted = entry.lines.filter((line) => line.check === 'script');
    const { block } = entry.counts;
    if (gap) parts.push('');
    const status = entry.markerless ? `표지 없음, 확인 안 됨${sourced ? ` · 원본 줄과 맞음 ${sourced}줄` : ''}` : `기계 확인 ${machine}줄${figuresOnly ? ` · 숫자만 확인 ${figuresOnly}줄(결론은 사람이)` : ''}`;
    parts.push(`근거 확인 — ${status} · 판단 필요 ${listed.length - block - figuresOnly}줄 · 막음 ${block}줄${lateNote(entry)}${files.length > 1 ? ` (${entry.report})` : ''}`);
    for (const note of entry.outside ?? []) parts.push(`- ${outsideNote(note)}`);
    const groups = new Map();
    for (const line of listed) {
      const rank = RANK(line), key = rank < 0.8 ? `told ${rank}` : rank < 1 ? 'form' : line.unseenKind ?? `${line.reason}|${line.unseen?.length ? 1 : 0}`;
      groups.set(key, [...(groups.get(key) ?? []), line]);
    }
    const rows = [];
    for (const [key, group] of groups) {
      const cap = key.startsWith('told') ? Infinity : PER_REASON;
      for (const line of group.slice(0, cap)) rows.push({ text: judged(line), lines: 1 });
      const more = group.slice(cap).sort((a, b) => a.line - b.line);
      if (more.length) rows.push({ text: `같은 이유 ${more.length}줄 더: ${more.slice(0, 8).map((line) => `L${line.line}`).join(', ')}${more.length > 8 ? ' …' : ''}`, lines: more.length });
    }
    const space = Math.max(1, room - (entry.outside?.length ?? 0) - (counted.length ? 1 : 0));
    for (const row of rows.slice(0, space)) parts.push(`- ${row.text}`);
    const left = rows.slice(space).reduce((n, row) => n + row.lines, 0);
    if (left) parts.push(`- …외 ${left}줄`);
    if (counted.length) parts.push(`- 스크립트가 센 값 ${counted.length}줄: ${counted.slice(0, 8).map((line) => `L${line.line}`).join(', ')}${counted.length > 8 ? ' …' : ''}`);
  }
  // Too many reports for `most` lines (claimLines looks at eight): of each what its heading counts, and its worst line while there is room.
  if (sections.flat().length >= most) sections = sections.map((parts) => parts.slice(0, Math.max(1, Math.floor((most - 1) / sections.length))));
  return sections.length ? [...sections.flat(), '(사람이 판단할 목록이다. 보고서는 고치지 않는다. 전체: lazyel evidence lines)'] : [];
}

// The section `lazyel finish`/`report` adds to the receipt the model relays unchanged. A check
// that there was no time for says so.
const NO_TIME = '근거 확인 — 시간이 모자라 검사하지 못했다';
export function receiptSection({ env, cwd, conversationId, budget = 3000, shown = 15 }) {
  let entries;
  try {
    entries = claimLines({ conversationId, cwd, workspacePaths: [cwd] }, env, { budget });
  } catch (error) {
    return error instanceof ClaimBudgetError ? ['', NO_TIME] : [];
  }
  return judgeList(entries, { shown, gap: true });
}

// `evidence lines --summary`: the same list in at most 15 lines, for a model outside a /lz run
// (/lz-evidence) to paste unchanged as the last lines of its final answer.
const UNCHANGED = '보고서를 고치지 말고, 바로 위 문장을 최종 답에 그대로 전한다.';
const SUMMARY_LINES = 15;
const summaryRoom = (files) => Math.max(1, Math.floor((SUMMARY_LINES - 1 - 2 * files) / files));

// `evidence lines [<report>]`: what the Stop claim check makes of each line of this conversation's
// reports and final answer, whether or not Stop said anything (lib/hooks.mjs claimLines).
function linesCommand({ env, cwd, id, only, flags, say }) {
  let entries;
  try {
    entries = claimLines({ conversationId: id, cwd, workspacePaths: [cwd] }, env);
  } catch (error) {
    if (!(error instanceof ClaimBudgetError)) throw error;
    if (flags.json) say(JSON.stringify({ conversation: id, reports: [], late: true })); else say(flags.summary ? `${NO_TIME}\n${UNCHANGED}` : NO_TIME);
    return flags.summary ? 0 : 1;
  }
  if (only !== undefined) {
    const path = resolve(cwd, only);
    const rel = relative(cwd, path);
    const name = rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.replaceAll('\\', '/') : basename(path);
    entries = entries.filter((entry) => entry.report === name);
    if (!entries.length) {
      say(`대화 ${id.slice(0, 8)}에서 검사한 보고서 중 ${name}이(가) 없다`);
      return 1;
    }
  }
  if (flags.summary) {
    const started = performance.now();
    const home = lazyelHome(env);
    const config = loadConfig({ home });
    const open = findOpen({ workspace: cwd, home, cleanup: false });
    // This conversation's open run owns its checks, not a run in another workspace.
    const mine = open?.workspace === cwd && (!open.run.conversationId || open.run.conversationId === id);
    let notes = [];
    if (!mine && config.ok && config.lz.auto_checks) {
      const registry = discoverAddons({ elements: config.elements, env });
      notes = evidenceChecks({ config, home, workspace: cwd, env, registry }, id, only && entries[0].report, started);
    }
    const list = judgeList(entries, { shown: summaryRoom, gap: false, most: SUMMARY_LINES - notes.length });
    say([...(list.length ? list : ['근거 확인 — 검사한 보고서 파일이 없어 확인 안 됨']), ...notes].join('\n'));
    return 0;
  }
  if (flags.json) say(JSON.stringify({ conversation: id, reports: entries }));
  else if (!entries.length) say(`대화 ${id.slice(0, 8)}: 검사한 보고서나 최종 답이 없다`);
  for (const entry of flags.json ? [] : entries) {
    if (entry.unread) { say(`${reportName(entry)}: 읽지 못해 판정불가 — ${entry.unread}`); continue; }
    say(`${reportName(entry)} (${entry.total}줄): ${[...SAID, 'verified'].map((verdict) => `${VERDICT_WORD[verdict]} ${entry.counts[verdict]}`).join(' · ')}${lateNote(entry)}`);
    for (const note of entry.outside ?? []) say(`  ${outsideNote(note)}`);
    for (const line of entry.lines) if (line.reason && (!line.check || line.judgement)) say(`  ${judged(line)}${line.rules.length ? ` (${line.rules.join(', ')})` : ''}`);
  }
  return entries.some((entry) => entry.counts.block) ? 1 : 0;
}

export function evidenceCommand({ env, cwd, positional = [], flags, say, listDir = readdirSync }) {
  const home = hostHome(env, flags.conversation);
  const lines = positional[0] === 'lines';
  if (lines ? positional.length > 2 : positional.length > 1 || (positional.length && positional[0] !== 'guide')) {
    throw new UsageError('evidence [guide | lines [<보고서>] [--summary]] [--conversation <대화 ID>] [--json]');
  }
  if (positional[0] === 'guide') return say(GUIDE);
  if (!home) throw new UsageError('evidence: 홈 폴더를 알 수 없다');
  const workspace = cwd.replaceAll('\\', '/');
  let found, listDenied;
  const why = {};
  if (flags.conversation !== undefined) {
    if (typeof flags.conversation !== 'string' || !CONVERSATION_ID.test(flags.conversation)) throw new UsageError('evidence --conversation <대화 ID>');
    const store = load(home, flags.conversation, workspace, why);
    found = store && { id: flags.conversation, store };
  } else ({ found, listDenied } = running(env, home, cwd, listDir));
  const missing = listDenied ? '대화 목록을 열 수 없어 검사하지 못했다' : why.reason && !/찾지 못함$/.test(why.reason) ? `표지 검사 못 함: ${why.reason}` : '이 대화의 기록을 찾지 못해 검사하지 못했다';
  if (lines) {
    if (!found && flags.summary) return say(`근거 확인 — ${missing}\n${UNCHANGED}`);
    if (!found) throw new UsageError(`evidence lines: ${missing}. 현재 대화 ID를 알면 --conversation <대화 ID>를 준다`);
    return linesCommand({ env, cwd, id: found.id, only: positional[1], flags, say });
  }
  if (!found) {
    say(listDenied ? `${missing}. 현재 대화 ID를 알면 --conversation <대화 ID>를 준다.`
      : '이 폴더에서 도는 대화의 기록을 읽지 못했다. 근거 ID는 읽기·명령·검색 호출을 처음부터 센 번호다(E1, E2 …). 읽은 파일은 src=파일이름으로 적어도 된다.');
    say(GUIDE);
    return 1;
  }
  const { id, store } = found;
  if (flags.json) {
    return say(JSON.stringify({ conversation: id, evidence: store.items.map((item) => ({
      id: item.id, check: item.hash, tool: item.tool, grade: item.grade, standing: store.standing(item), why: item.why,
      tables: item.grade === 'primary' ? store.tablesOf(item).map((t) => t.kind === 'unreadable-columns'
        ? { unreadable: true, columns: t.header ?? [], narrow: (t.narrow ?? []).map((n) => n.kind) }
        : { rows: t.rows.length, columns: t.header ?? [], narrow: (t.narrow ?? []).map((n) => n.kind) }) : [],
    })) }));
  }
  say(`대화 ${id.slice(0, 8)}의 근거 ${store.items.length}개${store.items.length > SHOWN ? ` (최근 ${SHOWN}개만)` : ''}`);
  for (const item of store.items.slice(-SHOWN)) for (const line of describe(store, item)) say(line);
  say(GUIDE);
  return 0;
}
