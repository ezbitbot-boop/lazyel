import {UsageError, oneLine} from './util.mjs';

// Only this explicit form has machine semantics. Natural-language scope remains prose.
export function scopePaths(scope) {
  if (!scope?.trimStart().startsWith('paths:')) return null;
  let paths;
  try { paths = JSON.parse(scope.trimStart().slice(6)); } catch { /* diagnosed below */ }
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
