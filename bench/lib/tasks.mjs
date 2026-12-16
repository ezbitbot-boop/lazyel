// tasks.json을 읽는다. 비교군이 가리키는 머리글 파일(preambleFile)은 여기서 글로 바꿔 둔다.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BENCH = new URL('../', import.meta.url);

export function loadTasks() {
  const tasksJson = JSON.parse(readFileSync(new URL('tasks.json', BENCH), 'utf8'));
  for (const task of tasksJson.tasks) {
    if (task.corpusPath) task.corpusPath = resolve(fileURLToPath(BENCH), task.corpusPath);
  }
  for (const arm of tasksJson.arms) {
    if (arm.preambleFile) arm.preamble = readFileSync(fileURLToPath(new URL(arm.preambleFile, BENCH)), 'utf8').trim();
  }
  return tasksJson;
}
