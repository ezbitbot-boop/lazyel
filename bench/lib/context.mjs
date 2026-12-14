// 상시 문맥 바이트를 잰다. 파일 내용은 출력하지도 저장하지도 않고 숫자만 돌려준다.
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const FRONTMATTER_LIMIT = 65536;

function defaultExec(lazyelBin) {
  return execFileSync(process.execPath, [lazyelBin, 'budget', '--json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function measureCandidate({ lazyelBin, exec = defaultExec }) {
  try {
    const budget = JSON.parse(String(exec(lazyelBin)));
    if (typeof budget?.alwaysOn?.total !== 'number') throw new Error('alwaysOn.total 숫자가 없다');
    return { candidate: budget, error: null };
  } catch (error) {
    // 자식 프로세스의 스택 줄은 버리고 첫 줄과 Error 줄만 남긴다.
    const lines = String(error?.message ?? error).split(/\r?\n/);
    const kept = lines.filter((line, index) => index === 0 || line.startsWith('Error:'));
    return { candidate: null, error: kept.join(' | ') };
  }
}

// 파일 앞머리(--- 사이)만 읽는다. 본문은 읽지 않는다.
function readFrontmatter(file) {
  const fd = openSync(file, 'r');
  try {
    const chunk = Buffer.alloc(4096);
    let text = '';
    let position = 0;
    while (position < FRONTMATTER_LIMIT) {
      const got = readSync(fd, chunk, 0, chunk.length, position);
      if (got === 0) break;
      position += got;
      text += chunk.toString('latin1', 0, got);
      if (!/^---\r?\n/.test(text)) return null;
      const end = text.search(/\r?\n---[ \t]*(\r?\n|$)/);
      if (end !== -1) return Buffer.from(text.slice(text.indexOf('\n') + 1, end), 'latin1').toString('utf8');
    }
    return null;
  } finally {
    closeSync(fd);
  }
}

function fieldBytes(frontmatter, key) {
  const lines = frontmatter.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (start === -1) return 0;
  const parts = [lines[start].slice(key.length + 1).trim()];
  for (let i = start + 1; i < lines.length && /^\s+\S/.test(lines[i]); i++) parts.push(lines[i].trim());
  if (/^[>|][+-]?$/.test(parts[0])) parts.shift();
  const value = parts.join(' ').replace(/^(["'])(.*)\1$/, '$2');
  return Buffer.byteLength(value, 'utf8');
}

export function measureBaselineDir(dir) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`폴더가 없다: ${dir}`);
  const rulesFile = join(dir, 'rules', 'AGENTS.md');
  const rulesBytes = existsSync(rulesFile) ? statSync(rulesFile).size : 0;

  const skillsDir = join(dir, 'skills');
  let descriptionBytes = 0;
  let skillCount = 0;
  if (existsSync(skillsDir)) {
    for (const name of readdirSync(skillsDir).sort()) {
      const file = join(skillsDir, name, 'SKILL.md');
      if (!existsSync(file)) continue;
      skillCount += 1;
      const frontmatter = readFrontmatter(file);
      if (frontmatter === null) continue;
      descriptionBytes += fieldBytes(frontmatter, 'name') + fieldBytes(frontmatter, 'description');
    }
  }
  return { rulesBytes, descriptionBytes, skillCount, alwaysOnBytes: rulesBytes + descriptionBytes };
}

export function baselineFromTasks(tasksJson) {
  const { alwaysOnBytes, entryFixedBytes, source, measuredOn } = tasksJson.baseline;
  return { alwaysOnBytes, entryFixedBytes, source, measuredOn };
}
