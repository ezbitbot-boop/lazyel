// 결과 JSONL을 줄마다 엄격하게 검사한다. 모든 키의 타입과 범위를 본다.
import { readFileSync } from 'node:fs';

export const ARMS = ['A', 'B', 'C', 'D'];
// 등급을 나눠 돌린 실행에만 적는다. tasks.json의 tiers와 같아야 한다.
export const TIERS = ['pro', 'flash'];
export const CLAIMED = ['done', 'failed', 'unknown'];
export const GRADER = ['pass', 'fail', 'n/a'];
export const SETUP = ['separate', 'swap'];
export const REQUIRED_KEYS = ['task', 'case', 'arm', 'round', 'claimed', 'grader', 'receipt', 'reportQuality'];
export const NUMBER_KEYS = ['tokens', 'firstRequestBytes', 'wallSec', 'weeklyPoints'];
const ALLOWED = new Set([...REQUIRED_KEYS, ...NUMBER_KEYS, 'tier', 'setup', 'notes']);

export function knownTasks() {
  const text = readFileSync(new URL('../tasks.json', import.meta.url), 'utf8');
  return JSON.parse(text).tasks;
}

// 사례가 고정된 과제는 그 id만 받는다. 고정되지 않은 과제는 1..n의 정수만 받는다.
function caseProblem(task, value) {
  if (Array.isArray(task.cases)) {
    const ids = task.cases.map((item) => item.id);
    return ids.includes(value) ? null : `case는 ${task.id}에 고정된 사례 id여야 한다: ${JSON.stringify(value)}`;
  }
  const n = task.n ?? 1;
  return Number.isInteger(value) && value >= 1 && value <= n ? null : `case는 1~${n} 정수여야 한다: ${JSON.stringify(value)}`;
}

function checkRow(row, tasks) {
  const problems = [];
  if (row === null || typeof row !== 'object' || Array.isArray(row)) return ['한 줄은 JSON 객체여야 한다'];

  for (const key of Object.keys(row)) if (!ALLOWED.has(key)) problems.push(`모르는 키: ${key}`);
  for (const key of REQUIRED_KEYS) if (!Object.hasOwn(row, key)) problems.push(`빠진 키: ${key}`);
  const has = (key) => Object.hasOwn(row, key);

  const task = has('task') ? tasks.find((item) => item.id === row.task) : null;
  if (has('task') && !task) problems.push(`모르는 과제: ${JSON.stringify(row.task)}`);
  if (has('case')) {
    if (!(typeof row.case === 'string' && row.case !== '') && !Number.isInteger(row.case)) problems.push('case는 문자열이나 정수여야 한다');
    else if (task) {
      const problem = caseProblem(task, row.case);
      if (problem) problems.push(problem);
    }
  }
  if (has('arm') && !ARMS.includes(row.arm)) problems.push(`arm은 ${ARMS.join('/')} 중 하나여야 한다`);
  if (has('tier') && !TIERS.includes(row.tier)) problems.push(`tier는 ${TIERS.join('/')} 중 하나여야 한다`);
  else if (has('tier') && task?.tiers && !task.tiers.includes(row.tier)) problems.push(`${task.id}은 ${row.tier} 등급에서 돌리지 않는다`);
  if (has('round') && !(Number.isInteger(row.round) && row.round >= 1)) problems.push('round는 1 이상의 정수여야 한다');
  if (has('claimed') && !CLAIMED.includes(row.claimed)) problems.push(`claimed는 ${CLAIMED.join('/')} 중 하나여야 한다`);
  if (has('grader') && !GRADER.includes(row.grader)) problems.push(`grader는 ${GRADER.join('/')} 중 하나여야 한다`);
  if (has('receipt') && typeof row.receipt !== 'boolean') problems.push('receipt는 true나 false여야 한다');
  if (has('reportQuality') && row.reportQuality !== null) {
    const q = row.reportQuality;
    if (!(Number.isInteger(q) && q >= 0 && q <= 3)) problems.push('reportQuality는 0~3 정수나 null이어야 한다');
  }
  for (const key of NUMBER_KEYS) {
    if (has(key) && !(typeof row[key] === 'number' && Number.isFinite(row[key]) && row[key] >= 0)) {
      problems.push(`${key}는 0 이상의 유한한 숫자여야 한다`);
    }
  }
  if (has('setup') && !SETUP.includes(row.setup)) problems.push(`setup은 ${SETUP.join('/')} 중 하나여야 한다`);
  if (has('notes') && typeof row.notes !== 'string') problems.push('notes는 문자열이어야 한다');
  return problems;
}

export function parseResults(jsonlText, { tasks = knownTasks() } = {}) {
  const rows = [];
  const errors = [];
  const seen = new Map();
  jsonlText.split(/\r?\n/).forEach((text, index) => {
    const line = index + 1;
    if (text.trim() === '') return;
    let row;
    try {
      row = JSON.parse(text);
    } catch (error) {
      errors.push({ line, message: `JSON이 아니다: ${error.message}` });
      return;
    }
    const problems = checkRow(row, tasks);
    if (problems.length === 0) {
      const key = JSON.stringify([row.task, row.case, row.arm, row.round, row.tier ?? null]);
      if (seen.has(key)) problems.push(`${seen.get(key)}번째 줄과 같은 실행이다 (task, case, arm, round${row.tier ? ', tier' : ''})`);
      else seen.set(key, line);
    }
    if (problems.length > 0) {
      for (const message of problems) errors.push({ line, message });
      return;
    }
    rows.push(row);
  });
  return { rows, errors };
}
