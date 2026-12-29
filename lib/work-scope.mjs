import {UsageError, oneLine} from './util.mjs';
import {isTestFile} from './guards/tests-audit.mjs';

// macOS keeps a file name in the Unicode form it was made with; a typed path is composed.
const nfc = text => text.normalize('NFC');

// 와 follows an open syllable and 과 a closed one; anything else is the end of a noun (효과, 사과),
// and so are the few common nouns that end in 과 after a closed one (결과, 성과, 학과, 통과, 경과).
// `X와 같이` compares or accompanies, it does not list.
const NOT_LIST = '(?!같|함께|달리|다르|다른|비슷|동일|똑같|마찬가지|관련)';
const particle = new RegExp(`([가-힣])([와과])\\s+${NOT_LIST}`, 'g');
const separator = new RegExp(`\\s*[,·]\\s*|\\s+(?:및|and|그리고)\\s+|(?<=[^\\s가-힣])[와과]\\s+${NOT_LIST}`, 'i');
function listParts(text) {
  return text.replace(particle, (all, last, word) => {
    const closed = (last.charCodeAt(0) - 0xac00) % 28 > 0;
    return closed === (word === '과') && !(closed && '결성학통경'.includes(last)) ? `${last},` : all;
  }).split(separator);
}

// Infer only a closed, path-only list. A sentence that merely mentions a
// folder (or mixes a path and prose) does not authorize a guessed scope.
function listedPaths(scope) {
  const line = scope.trim().replace(/[.!?;]+$/, '');
  const match = /^(?:only\s+(.+)|(.+?)\s+only|(.+?)만(?:\s*(?:수정|변경|편집))?)$/i.exec(line);
  if (!match) return null;
  return pathList(match[1] ?? match[2] ?? match[3]);
}

function pathList(text) {
  const parts = listParts(text);
  const paths = [];
  for (const part of parts) {
    // `src/app.js 파일`, `test/ 폴더` name the path before the noun; `.md 파일` names a kind of file.
    const [, named, noun] = /^(.+?)((?:\s+|(?<=[`\w]))(?:파일|폴더|디렉터리|디렉토리))?$/s.exec(part.trim()) ?? [];
    const item = (named ?? '').replace(/^`([^`]+)`$/, '$1');
    if (!/^[\p{L}\p{N}_./-]+$/u.test(item) || !/[./]/.test(item) || (noun && /^\.\w+$/.test(item))) return null;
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

const taskLine = raw => raw.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim().replace(/[.!?;]+$/, '');

// Only explicit, standalone change instructions count. Never treat every
// file mentioned in a task (examples, inputs, documentation) as a target.
export function taskScopeIssue(task, touched) {
  const allowed = [], excluded = [];
  let tests = false;
  for (const raw of task.split(/\r?\n|[.!?;]\s+/)) {
    const line = taskLine(raw).replace(/^only\s+(edit|fix|modify|change|update)\s+/i, '$1 only ');
    const deny = /^(?:do not|don't|never)\s+(?:edit|change|touch|modify)\s+(.+)$/i.exec(line)
      ?? /^(.+?)(?:은|는|을|를)?\s+(?:건드리|수정하|바꾸|변경하)지\s*(?:마(?:세요|라|십시오)?|말(?:아(?:\s*(?:줘|주세요|주십시오|라))?|\s*것))$/.exec(line);
    const only = /^(?:edit|fix|modify|change|update)\s+(only\s+.+|.+\s+only)$/i.exec(line)
      ?? /^(.+?만)\s*(?:수정|변경|편집|고쳐)(?:해)?(?:\s*줘|\s*주세요)?$/.exec(line);
    if (deny) excluded.push(...(pathList(deny[1]) ?? []));
    else if (only) allowed.push(...(listedPaths(only[1]) ?? []));
    // `Fix only a.js. Add a regression test.` asks for the test file as well.
    else if (!/하지\s*(?:마|말)|말고|\b(?:not|never|don't)\b/i.test(line)
      && /(?:시험|테스트)(?!\s*(?:개?수|건수|횟수|시간|결과|기록|보고서?|현황|통계|통과율|계획|문서|이름|목록))\S*\s+(?:\S+\s+)?(?:추가|작성|만들)|\b(?:add|write|create|include)\s+(?:(?!(?:number|count|results?|report|summary|names?|list|log|output|time|status|plan)\b)[\w-]+\s+){0,3}tests?\b(?!\s+(?:counts?|results?|reports?|summary|names?|list|logs?|output|times?|status|plans?|numbers?)\b)/i.test(line)) tests = true;
  }
  if (!allowed.length && !excluded.length) return null;
  return outsideScope(allowed, touched, excluded, file => tests && isTestFile(file));
}

export function outsideScope(paths, touched, excluded = [], also = () => false) {
  if (!touched) return '시작 상태와 현재 작업 폴더를 대조하지 못했다';
  const sample = [];
  let count = 0;
  for (const file of touched) {
    const name = nfc(file), matches = path => name === nfc(path) || name.startsWith(nfc(path) + '/');
    if ((!paths.length || paths.some(matches) || also(name)) && !excluded.some(matches)) continue;
    if (++count <= 10) sample.push(JSON.stringify(file));
  }
  return count ? `${count}개: ${sample.join(', ')}${count > sample.length ? ' …' : ''}` : null;
}

// Compare explicit multi-item change requests, not word counts or synonyms.
// A test/report can account for an item that the short goal left out.
function requestedItems(task) {
  const items = new Set();
  for (const raw of task.split(/\r?\n/)) {
    const line = taskLine(raw);
    if (/제외|말고|하지\s*마|예시|\b(?:not|never|except|example)\b/i.test(line)) continue;
    const request = /^(?:please\s+)?(?:fix|add|implement|update|change|remove)\s+(.+)$/i.exec(line)
      ?? /^(.+?)(?:을|를)?\s+(?:고쳐|수정|구현|추가|변경|삭제|만들어)(?:해|해\s*줘|해\s*주세요|\s*줘|\s*주세요)?$/.exec(line);
    if (!request) continue;
    for (const part of listParts(request[1])) {
      const item = part.trim().replace(/^`([^`]+)`$/, '$1');
      if (/^[\p{L}\p{N}_./-]{1,80}$/u.test(item)) items.add(item);
    }
  }
  return items;
}

export function missingGoals(task, brief, did = []) {
  if (!brief) return [];
  const items = requestedItems(nfc(task));
  if (items.size < 2) return [];
  const evidence = nfc([brief.goal, ...brief.done.map(check => check.cmd), ...did].join('\n'));
  return [...items].filter(item => {
    const literal = item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // A check of 정렬.js can cover the feature 정렬. For an explicit
    // filename, another extension makes it a different artifact.
    if (!item.includes('.') && !item.includes('/')) return !new RegExp(`(?<![a-z0-9_-])${literal}(?![a-z0-9_-])`, 'iu').test(evidence);
    // Keep a bare filename in a check such as ./src/foo.js usable unless
    // the request distinguishes that path from foo.js itself.
    const longer = [...items].filter(other => other.endsWith('/' + item));
    const prefix = longer.map(other => other.slice(0,-item.length).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
    const left = `(?<![\\p{L}\\p{M}\\p{N}_.-]${prefix.map(p=>'|'+p).join('')})`;
    const end = '(?![a-z0-9_/-]|\\.[\\p{L}\\p{N}_-])';
    return !new RegExp(left + literal + end, 'iu').test(evidence.replaceAll('\\','/'));
  });
}

// Look only at the opening and closing manifests. No user-named source is
// opened here, and a name by itself is not evidence of an input role.
export function newInputs(task, before, after) {
  if (!before || !after) return [];
  const added = new Set(), made = new Set();
  const composed = tree => Object.fromEntries(Object.entries(tree).map(([path, id]) => [nfc(path), id]));
  task = nfc(task); before = composed(before); after = composed(after);
  const file = /(?<![\w./~:\\-])(?:\.\/)?([\w가-힣-][\w가-힣.-]*(?:\/[\w가-힣.-]+)*\.[a-z0-9]{1,12})(?![\w/\\-]|\.[\w-])/gi;
  for (const match of task.matchAll(file)) {
    const path = match[1];
    if (!Object.hasOwn(after, path) || Object.hasOwn(before, path)) continue;
    const left = task.slice(Math.max(0, match.index - 60), match.index);
    const right = task.slice(match.index + match[0].length, match.index + match[0].length + 60);
    if (/^[`"']?(?:(?:을|를)?\s*(?:생성|작성|만들)|(?:에|으로|로)\s*(?:(?:저장|기록|출력)[하해]|내보내))/.test(right) || /\b(?:create|generate|write|save)\s+(?:the\s+)?[`"']?$/i.test(left)) { if (!added.has(path)) made.add(path); continue; }
    if (/(?:\b(?:read|using|from|summari[sz]e|analy[sz]e)\s+|(?:입력(?:\s*파일)?|원문|원본|input|source)\s*[:：]\s*)[`"']?$/i.test(left)
        || /^[`"']?(?:을|를)?\s*(?:읽고|읽어|참고|바탕으로|분석|요약|에서\s*(?:추출|찾|읽))/.test(right)) added.add(path);
  }
  // A file the task has the run write first and then read back is its own output.
  return [...added].filter(path => !made.has(path));
}
