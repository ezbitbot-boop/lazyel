// `lazyel evidence`: the evidence ids of the running conversation, for writing markers
// (docs/evidence-markers.md), and with `lines` the claim check's verdict on each report line.
// Read-only: it reads the host's transcript and writes nothing. It prints ids, grades, scopes,
// column names, line numbers and rule ids, never a cell of the data.

import { lstatSync, readdirSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { snapshot } from '../command-transcript.mjs';
import { claimLines } from '../hooks.mjs';
import { UsageError, oneLine } from '../util.mjs';
import { evidenceStore } from './store.mjs';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const RECENT = 8;
const SHOWN = 60;

export const GUIDE = [
  '쓰는 법: 사실 줄 끝에 표지를 단다 (자세히: docs/evidence-markers.md)',
  '- 값: `- 2번 이체는 120,000원 [fact src=E3 key=id:2 field=amount value=120000]`',
  '- 개수: `- A-2210에서 나간 이체 3건 [fact op=count src=E3 where="from_acct=A-2210" value=3]`',
  '- 없음: `- \'선급금\'이 나온 줄은 없다 [fact op=absence src=E5 where="line~선급금"]`',
  '줄에 적는 수·날짜·이름은 표지의 값이거나 표지가 고른 행의 값이어야 한다. 수는 쉼표 없이 적는다.',
  '가공·실패·옛 판 근거는 쓰지 못한다. 좁힌 근거로 개수·없음·전체를 말하려면 그 조건을 where에 그대로 적는다.',
  '확인하지 못한 것은 "확인하지 못했다"고 쓴다. 동일·원본·조작 같은 결론은 근거가 보여 주는 만큼만 쓴다.',
].join('\n');

// Conversations of this user, newest first.
function recent(home) {
  const dir = join(home, '.gemini', 'antigravity-cli', 'brain');
  let names;
  try { names = readdirSync(dir); } catch { return []; }
  const out = [];
  for (const id of names) {
    if (!UUID.test(id)) continue;
    try { out.push({ id, at: lstatSync(join(dir, id, '.system_generated', 'logs', 'transcript.jsonl')).mtimeMs }); } catch { /* no transcript yet */ }
  }
  return out.sort((a, b) => b.at - a.at).slice(0, RECENT);
}

function load(home, id, workspace) {
  try {
    const data = snapshot(home, id);
    return data ? evidenceStore(data, { workspace }) : null;
  } catch { return null; }
}

// The conversation that is running this very command, else the newest one working in this folder.
function running(home, workspace) {
  let fallback = null;
  for (const { id } of recent(home)) {
    const store = load(home, id, workspace);
    if (!store) continue;
    const here = store.items.some((item) => item.cwd === workspace || (item.path ?? '').startsWith(`${workspace}/`));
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

// The section `lazyel finish`/`report` adds to the receipt the model relays unchanged, so the
// person who reads it sees the report lines Stop keeps quiet about: one line per report file with
// such lines, or nothing. It names lines and never asks for a rewrite. Only report files: the final
// answer is this very receipt. A check that cannot finish in time adds nothing.
export function receiptSection({ env, cwd, conversationId, budget = 3000, shown = 20 }) {
  let entries;
  try {
    entries = claimLines({ conversationId, cwd, workspacePaths: [cwd] }, env, { budget });
  } catch {
    return [];
  }
  const parts = [];
  for (const entry of entries) {
    if (entry.report === null) continue;
    const said = SAID.flatMap((verdict) => {
      const at = entry.lines.filter((line) => line.verdict === verdict).map((line) => `L${line.line}`);
      if (!at.length) return [];
      return [`${VERDICT_WORD[verdict]} ${at.length}줄: ${at.slice(0, shown).join(', ')}${at.length > shown ? ` 외 ${at.length - shown}줄` : ''}`];
    });
    if (said.length) parts.push(`- ${entry.report}: ${said.join(' / ')}`);
  }
  return parts.length ? ['', '근거 확인 (참고: 사람이 볼 목록이다. 보고서는 고치지 않는다. 줄별 규칙: lazyel evidence lines)', ...parts] : [];
}

// `evidence lines [<report>]`: what the Stop claim check makes of each line of this conversation's
// reports and final answer, whether or not Stop said anything (lib/hooks.mjs claimLines).
function linesCommand({ env, cwd, id, only, flags, say }) {
  let entries = claimLines({ conversationId: id, cwd, workspacePaths: [cwd] }, env);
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
  if (flags.json) say(JSON.stringify({ conversation: id, reports: entries }));
  else if (!entries.length) say(`대화 ${id.slice(0, 8)}: 검사한 보고서나 최종 답이 없다`);
  for (const entry of flags.json ? [] : entries) {
    say(`${reportName(entry)} (${entry.total}줄): ${[...SAID, 'verified'].map((verdict) => `${VERDICT_WORD[verdict]} ${entry.counts[verdict]}`).join(' · ')}`);
    for (const { line, verdict, rules } of entry.lines) if (SAID.includes(verdict)) say(`  L${line} ${VERDICT_WORD[verdict]}${rules.length ? ` (${rules.join(', ')})` : ''}`);
  }
  return entries.some((entry) => entry.counts.block) ? 1 : 0;
}

export function evidenceCommand({ env, cwd, positional = [], flags, say }) {
  const home = env.HOME || env.USERPROFILE;
  const lines = positional[0] === 'lines';
  if (lines ? positional.length > 2 : positional.length > 1 || (positional.length && positional[0] !== 'guide')) {
    throw new UsageError('evidence [guide | lines [<보고서>]] [--conversation <대화 ID>] [--json]');
  }
  if (positional[0] === 'guide') return say(GUIDE);
  if (!home) throw new UsageError('evidence: 홈 폴더를 알 수 없다');
  const workspace = cwd.replaceAll('\\', '/');
  let found;
  if (flags.conversation !== undefined) {
    if (typeof flags.conversation !== 'string' || !UUID.test(flags.conversation)) throw new UsageError('evidence --conversation <대화 ID>');
    const store = load(home, flags.conversation, workspace);
    found = store && { id: flags.conversation, store };
  } else found = running(home, workspace);
  if (lines) {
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
