import {UsageError, oneLine} from './util.mjs';

// Infer only a closed, path-only list. A sentence that merely mentions a
// folder (or mixes a path and prose) does not authorize a guessed scope.
function listedPaths(scope) {
  const line = scope.trim();
  const match = /^(?:only\s+(.+)|(.+?)\s+only|(.+?)만(?:\s*(?:수정|변경|편집))?)$/i.exec(line);
  if (!match) return null;
  const parts = (match[1] ?? match[2] ?? match[3]).split(/\s*[,·]\s*|\s+(?:및|and)\s+|(?:와|과)\s+/i);
  const paths = [];
  for (const part of parts) {
    const item = part.trim().replace(/^`([^`]+)`$/, '$1');
    if (!/^[\p{L}\p{N}_./-]+$/u.test(item) || !/[./]/.test(item)) return null;
    paths.push(item.replace(/^\.\//, '').replace(/\/$/, ''));
  }
  return paths;
}

export function scopePaths(scope) {
  if (!scope?.trim()) return null;
  let paths;
  if (scope.trimStart().startsWith('paths:')) {
    try { paths = JSON.parse(scope.trimStart().slice(6)); } catch { /* diagnosed below */ }
  } else {
    paths = listedPaths(scope);
    if (!paths) return null;
  }
  if (!Array.isArray(paths) || !paths.length || paths.some(p => typeof p !== 'string' || p !== p.trim()
      || /[\\:\x00-\x1f\x7f]/u.test(p) || p.split('/').some(s => ['', '.', '..', '.git', '.lazyel'].includes(s)))) {
    throw new UsageError('경로 범위는 paths:["상대경로",…] 형식이다. 빈 목록·절대 경로·상위 경로·관리 폴더는 받지 않는다');
  }
  return paths;
}

export function sealScope(input, previous) {
  const paths = scopePaths(input);
  const text = paths ? 'paths:' + JSON.stringify(paths) : oneLine(input);
  if (scopePaths(previous) && text !== previous) throw new UsageError('확정한 경로 범위는 브리프에서 바꾸지 않는다');
  return text;
}

export function outsideScope(paths, touched) {
  if (!touched) return '시작 상태와 현재 작업 폴더를 대조하지 못했다';
  const sample = [];
  let count = 0;
  for (const file of touched) {
    if (paths.some(path => file === path || file.startsWith(path + '/'))) continue;
    if (++count <= 10) sample.push(JSON.stringify(file));
  }
  return count ? `${count}개: ${sample.join(', ')}${count > sample.length ? ' …' : ''}` : null;
}

// Compare explicit multi-item change requests, not word counts or synonyms.
// A test/report can account for an item that the short goal left out.
function requestedItems(task) {
  const items = new Set();
  for (const raw of task.split(/\r?\n/)) {
    const line = raw.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim().replace(/[.!?]+$/, '');
    if (/제외|말고|하지\s*마|예시|\b(?:not|never|except|example)\b/i.test(line)) continue;
    const request = /^(?:please\s+)?(?:fix|add|implement|update|change|remove)\s+(.+)$/i.exec(line)
      ?? /^(.+?)(?:을|를)?\s+(?:고쳐|수정|구현|추가|변경|삭제|만들어)(?:해|해\s*줘|해\s*주세요|\s*줘|\s*주세요)?$/.exec(line);
    if (!request) continue;
    for (const part of request[1].split(/\s*[,·]\s*|\s+(?:및|and|그리고)\s+|(?:와|과)\s+/i)) {
      const item = part.trim().replace(/^`([^`]+)`$/, '$1');
      if (/^[\p{L}\p{N}_./-]{1,80}$/u.test(item)) items.add(item);
    }
  }
  return items;
}

export function missingGoals(task, brief, did = []) {
  if (!brief) return [];
  const items = requestedItems(task);
  if (items.size < 2) return [];
  const evidence = [brief.goal, ...brief.done.map(check => check.cmd), ...did].join('\n');
  return [...items].filter(item => {
    const literal = item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return !new RegExp(`(?<![a-z0-9_-])${literal}(?![a-z0-9_-])`, 'iu').test(evidence);
  });
}

// Look only at the opening and closing manifests. No user-named source is
// opened here, and a name by itself is not evidence of an input role.
export function newInputs(task, before, after) {
  if (!before || !after) return [];
  const added = new Set();
  const file = /(?<![\w./~:\\-])(?:\.\/)?([\w가-힣-]+(?:\/[\w가-힣.-]+)*\.[a-z0-9]{1,12})(?![\w/\\-]|\.[\w-])/gi;
  for (const match of task.matchAll(file)) {
    const path = match[1];
    if (!Object.hasOwn(after, path) || after[path] === 'absent' || (Object.hasOwn(before, path) && before[path] !== 'absent')) continue;
    const left = task.slice(Math.max(0, match.index - 60), match.index);
    const right = task.slice(match.index + match[0].length, match.index + match[0].length + 60);
    if (/^[`"']?(?:을|를)?\s*(?:생성|작성|만들)/.test(right) || /\b(?:create|generate|write|save)\s+(?:the\s+)?[`"']?$/i.test(left)) continue;
    if (/(?:\b(?:read|using|from|summari[sz]e|analy[sz]e)\s+|(?:입력(?:\s*파일)?|원문|원본|input|source)\s*[:：]\s*)[`"']?$/i.test(left)
        || /^[`"']?(?:을|를)?\s*(?:읽고|읽어|참고|바탕으로|분석|요약|에서\s*(?:추출|찾|읽))/.test(right)) added.add(path);
  }
  return [...added];
}
