// `lazyel contract use | clear | status | check`. Choosing a contract is the operator's step: it is
// recorded in the Lazyel home, which a session cannot write, and read by the hooks at the next
// event, so Antigravity does not have to be relaunched with new environment variables.

import { lstatSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { UsageError } from '../util.mjs';
import { NOT_CHECKED, check, readContract, sealable } from './check.mjs';
import { contractStatus, pinContract, readPicked, readSelections, recordedReceipts, selection, writeSelections } from './session.mjs';

const USAGE = 'lazyel contract use <계약.json> | clear | status [--json] | check <폴더> [--spec <계약.json>] [--json]';
const EXIT = { 확인: 0, 불일치: 1 };
const short = (sha) => `${sha.slice(0, 12)}…`;
// The receipt keeps lean's issue codes; the screen says them in Korean.
const ISSUE = {
  task_unavailable: '과제 폴더 없음',
  formula_unavailable: '계약식을 계산할 수 없음',
  source_unavailable: '원본을 쓸 수 없음',
  source_missing_or_changed: '원본이 없거나 바뀜',
  source_unreadable: '원본을 읽지 못함',
  output_missing: '산출물 없음',
  output_unreadable_or_malformed: '산출물을 읽지 못했거나 JSON이 깨짐',
  scalar_required: '값이 하나의 스칼라가 아님',
  enum_mismatch: '허용된 값이 아님',
  files_changed_during_check: '검사 중 파일이 바뀜',
};

function realFolder(path) {
  try {
    const real = realpathSync.native(path);
    if (lstatSync(real).isDirectory()) return real;
  } catch {
    // Reported below.
  }
  throw new UsageError(`폴더가 없다: ${path}`);
}

function contractOf(root, spec) {
  try {
    return readContract(root, spec);
  } catch (error) {
    throw new UsageError(`값 계약을 쓸 수 없다 (${NOT_CHECKED}): ${error.message}`);
  }
}

function use(file, { env, home, workspace, say }) {
  const root = realFolder(workspace);
  const spec = resolve(workspace, file);
  const contract = contractOf(root, spec);
  const missing = contract.data.batch.map((entry) => entry.dir).filter((dir) => !lstatSync(join(root, dir), { throwIfNoEntry: false })?.isDirectory());
  if (missing.length) throw new UsageError(`이 폴더에 계약의 과제 폴더가 없다: ${missing.join(', ')}. 작업 폴더에서 실행하거나 --workspace로 준다`);
  const data = readSelections(home);
  let entry;
  try {
    entry = pinContract(home, realpathSync.native(spec), contract, root);
  } catch (error) {
    throw new UsageError(`값 계약을 고정하지 못했다: ${error.message}`);
  }
  data.workspaces[root] = entry;
  writeSelections(home, data);
  say(`값 계약: ${root} ← ${entry.spec} (sha256 ${short(contract.sha256)}, 과제 ${contract.data.batch.map((item) => item.dir).join(', ')})`);
  say('이 판을 Lazyel 홈에 고정했다. 원본 파일을 고쳐도 다시 use하기 전까지는 고정한 판으로 검사한다');
  say(`확인 기록: ${recordedReceipts(home)}`);
  try {
    sealable(root, contract);
    say('새 대화의 SessionStart(없으면 첫 도구 호출)에서 봉인한다. Antigravity를 다시 켤 필요는 없다');
  } catch (error) {
    say(`주의: 지금 상태로는 봉인되지 않는다 (${error.message}). 끝난 산출물은 lazyel contract check로만 본다`);
  }
  if (env.LAZYEL_SPEC || env.LAZYEL_RECEIPTS) say('주의: 환경변수 LAZYEL_SPEC·LAZYEL_RECEIPTS가 있으면 그것이 이 기록보다 먼저다');
  return 0;
}

function clear({ env, home, workspace, say }) {
  const root = realFolder(workspace);
  const data = readSelections(home);
  const override = env.LAZYEL_SPEC || env.LAZYEL_RECEIPTS ? '. 환경변수로 지정한 값 계약 설정은 그대로다' : '';
  if (!data.workspaces[root]) return say(`값 계약: ${root}에 고른 계약이 없다${override}`);
  delete data.workspaces[root];
  writeSelections(home, data);
  return say(`값 계약: ${root}의 선택을 지웠다 (확인 기록은 그대로 둔다)${override || `. 이후 대화는 ${NOT_CHECKED}`}`);
}

export function renderStatus(s) {
  const lines = [];
  if (s.status !== 'ready') {
    lines.push(`값 계약: ${NOT_CHECKED} — ${s.reason}${s.source ? ` (${s.source === 'env' ? '환경변수' : '기록'} ${s.spec ?? '-'})` : ''}`);
    if (!s.source) lines.push('고를 때: lazyel contract use <계약.json> (작업 폴더에서)');
    return lines;
  }
  lines.push(`값 계약 (${s.source === 'env' ? '환경변수 LAZYEL_SPEC' : 'lazyel contract use'}): ${s.spec}`);
  lines.push(`sha256 ${short(s.specSha256)} · runId ${s.runId} · 과제 ${s.tasks.join(', ')} · 확인 기록 ${s.receipts}`);
  lines.push(s.seal);
  if (s.originalChanged) lines.push(`주의: ${s.originalChanged}`);
  if (s.receiptsWarning) lines.push(`주의: ${s.receiptsWarning}`);
  if (!s.sealed.length) lines.push('이 폴더에서 봉인된 대화: 없음');
  else {
    const [last] = s.sealed;
    lines.push(`이 폴더에서 봉인된 대화: ${s.sealed.length}개. 최근 확인 기록: ${last.status ?? '아직 Stop 없음'}${last.note ? ` — ${last.note}${last.stored ? `, 확인 기록에는 ${last.stored}` : ''}` : ''}${last.at ? ` (${last.at})` : ''}, 교정 ${last.correctionUsed ? '씀' : '안 씀'}${last.seal === s.specSha256 ? '' : ', 지금 계약과 다른 판으로 봉인됨'}`);
  }
  return lines;
}

function runCheck(folder, flags, { env, home, workspace, say }) {
  const root = realFolder(resolve(workspace, folder));
  const picked = flags.spec ? null : selection(env, home, root);
  if (!flags.spec && !picked) throw new UsageError(`값 계약이 없다 (${NOT_CHECKED}): --spec <계약.json>을 주거나 lazyel contract use로 고른다`);
  let contract;
  try {
    contract = picked ? readPicked(root, picked) : readContract(root, resolve(workspace, flags.spec));
  } catch (error) {
    throw new UsageError(`값 계약을 쓸 수 없다 (${NOT_CHECKED}): ${error.message}`);
  }
  const receipt = check(root, contract);
  if (flags.json) {
    say(JSON.stringify(receipt));
    return EXIT[receipt.status] ?? 2;
  }
  say(`값 계약 검사: ${root} (계약 sha256 ${short(contract.sha256)}, runId ${contract.data.runId})`);
  for (const task of receipt.tasks ?? []) {
    for (const field of task.value.fields) say(`${field.status} ${task.dir}/${field.file} ${field.pointer}`);
    if (task.value.issue) say(`${NOT_CHECKED} ${task.dir}: ${ISSUE[task.value.issue] ?? task.value.issue}`);
    for (const issue of [...(task.structure.issues ?? []), ...(task.structure.sources ?? [])]) {
      say(`구조 ${task.dir}/${issue.file}${issue.pointer ? ` ${issue.pointer}` : ''}: ${ISSUE[issue.issue] ?? issue.issue}`);
    }
  }
  const count = receipt.mismatches?.length ?? 0;
  say(`결과: ${receipt.status}${count ? ` (포인터 ${count}개)` : ''}`);
  return EXIT[receipt.status] ?? 2;
}

export function contractCommand(positional, flags, ctx) {
  const [sub, ...rest] = positional;
  if ((sub === 'use' || sub === 'clear') && ctx.env.LAZYEL_CHECK) throw new UsageError('완료 확인 명령 안에서는 값 계약 선택을 바꾸지 않는다');
  if (sub === 'use' && rest.length === 1) return use(rest[0], ctx);
  if (sub === 'clear' && !rest.length) return clear(ctx);
  if (sub === 'status' && !rest.length) {
    const status = contractStatus(ctx);
    if (flags.json) ctx.say(JSON.stringify(status, null, 2));
    else renderStatus(status).forEach((line) => ctx.say(line));
    return 0;
  }
  if (sub === 'check' && rest.length === 1) return runCheck(rest[0], flags, ctx);
  throw new UsageError(USAGE);
}
