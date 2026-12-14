// 실행 하나의 작업 폴더를 새로 만든다. 고정된 자료를 복사만 하고, 셸 명령은 돌리지 않는다.
import { chmodSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { installNote, isAvailable, promptFor, runFolder } from './sheet.mjs';

// 쓰는 사람이 고칠 수 있는 잘못(없는 과제, 이미 쓴 폴더, 사라진 자료)이다.
export class PrepareError extends Error {}

function inside(base, target) {
  const rel = relative(base, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function copyTree(from, to) {
  const info = lstatSync(from);
  if (info.isSymbolicLink()) throw new PrepareError(`심볼릭 링크는 복사하지 않는다: ${from}`);
  if (info.isDirectory()) {
    mkdirSync(to, { recursive: true });
    let count = 0;
    for (const name of readdirSync(from).sort()) count += copyTree(join(from, name), join(to, name));
    return count;
  }
  if (!info.isFile()) throw new PrepareError(`파일도 폴더도 아니다: ${from}`);
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to, constants.COPYFILE_EXCL);
  return 1;
}

function target(folder, path, what) {
  const full = resolve(folder, path);
  if (isAbsolute(path) || !inside(folder, full)) throw new PrepareError(`${what} 경로가 작업 폴더를 벗어난다: ${path}`);
  return full;
}

// setup은 정해진 연산만 node fs로 한다. 모르는 연산이면 폴더를 만들기 전에 거절한다.
function checkSetup(steps) {
  for (const step of steps) {
    if (step.op !== 'mkdir') throw new PrepareError(`모르는 setup 연산: ${JSON.stringify(step.op)}`);
    if (step.mode !== undefined && !/^[0-7]{3}$/.test(step.mode)) throw new PrepareError(`setup mode는 8진수 세 자리여야 한다: ${step.mode}`);
  }
}

function runSetup(steps, folder) {
  for (const step of steps) {
    const dir = target(folder, step.path, 'setup');
    mkdirSync(dir, { recursive: true });
    if (step.mode !== undefined) chmodSync(dir, Number.parseInt(step.mode, 8));
  }
}

function readPrompt(task, item) {
  if (typeof item.prompt === 'string') return item.prompt;
  const file = join(task.corpusPath, item.promptFile ?? task.promptFile);
  let body;
  try {
    body = readFileSync(file, 'utf8').trimEnd();
  } catch (error) {
    throw new PrepareError(`과제문 파일을 읽을 수 없다: ${file} (${error.code ?? error.message})`);
  }
  return task.promptPrefix ? `${task.promptPrefix}\n\n${body}` : body;
}

export function prepareRun({ tasksJson, taskId, caseId, arm, round, root, tier = null }) {
  const task = tasksJson.tasks.find((item) => item.id === taskId);
  if (!task) throw new PrepareError(`모르는 과제: ${taskId}`);
  if (!isAvailable(task)) throw new PrepareError(`자료가 없는 과제다: ${taskId} (없는 것: ${task.missing ?? '-'})`);
  const item = task.cases.find((entry) => String(entry.id) === String(caseId));
  if (!item) throw new PrepareError(`${taskId}에 고정된 사례가 아니다: ${caseId}`);
  const armSpec = tasksJson.arms.find((entry) => entry.id === arm);
  if (!armSpec) throw new PrepareError(`모르는 비교군: ${arm}`);
  // 머리글이 빠진 채로 돌리면 그 실행은 다른 비교군(plain)이 된다.
  if (armSpec.preambleFile && !armSpec.preamble) throw new PrepareError(`${arm}의 머리글(${armSpec.preambleFile})을 읽지 않은 채로는 준비하지 않는다`);
  if (!Number.isInteger(round) || round < 1) throw new PrepareError('round는 1 이상의 정수여야 한다');
  const tierSpec = tier === null ? null : (tasksJson.tiers ?? []).find((entry) => entry.id === tier);
  if (tier !== null && !tierSpec) throw new PrepareError(`모르는 등급: ${tier}`);
  if (tier !== null && task.tiers && !task.tiers.includes(tier)) throw new PrepareError(`${taskId}은 ${tier} 등급에서 돌리지 않는다. ${task.tiersNote ?? ''}`.trim());

  const copies = (item.copy ?? []).map(({ from, to }) => ({ from: join(task.corpusPath, from), to }));
  for (const { from } of copies) if (!existsSync(from)) throw new PrepareError(`고정된 자료가 이 기계에 없다: ${from}`);
  const setup = item.setup ?? [];
  checkSetup(setup);
  const prompt = promptFor(arm, readPrompt(task, item), tasksJson.arms);

  const folder = resolve(root, runFolder({ taskId, caseId: item.id, arm, round, tier }));
  for (const { to } of copies) target(folder, to, 'copy');
  for (const step of setup) target(folder, step.path, 'setup');
  // 이미 쓴 폴더에는 앞 실행의 결과물이 남아 있다. 다시 쓰지 않는다.
  if (existsSync(folder) && readdirSync(folder).length > 0) throw new PrepareError(`이미 쓴 폴더다. 다시 쓰지 않는다: ${folder}`);
  mkdirSync(folder, { recursive: true });

  let files = 0;
  try {
    for (const { from, to } of copies) files += copyTree(from, resolve(folder, to));
    runSetup(setup, folder);
  } catch (error) {
    // 방금 만든 폴더다(위에서 비어 있음을 확인했다). 반쯤 채운 채로 남기지 않는다.
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }

  const command = item.graderCommand ?? task.graderCommand ?? null;
  return {
    folder,
    files,
    prompt,
    install: installNote(arm, tasksJson.arms),
    check: armSpec.check,
    model: tierSpec?.label ?? null,
    grader: command ? command.replaceAll('{corpusPath}', task.corpusPath).replaceAll('{workspace}', folder) : (task.graderManual ?? null),
    cleanup: item.cleanup ?? null,
  };
}
