import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const provider = 'lazyel-visual';
const capability = 'visual.observe';
const signals = [
  ['map', /\b(?:screens?|screen flows?|readback)\b|화면|재조회/i],
  ['reflow', /\b(?:html|reflow|responsive)\b|반응형|리플로/i],
  ['pixels', /\b(?:png|screenshots?|pixels?)\b|스크린샷|픽셀/i],
  ['chart', /\b(?:charts?|bar graphs?)\b|차트|막대\s*그래프/i],
];

// Called only after the host's approval gate. Discovery is not authorization to execute.
export function autoVisual(task, registry) {
  if (typeof task !== 'string') return null;
  const modes = signals.filter(([, signal]) => signal.test(task)).map(([mode]) => mode);
  if (!modes.length || registry?.providers?.[capability] !== provider) return null;
  const addon = registry.addons?.find(entry => entry.id === provider && Array.isArray(entry.provides) && entry.provides.includes(capability));
  if (!addon || registry.problems?.some(problem => problem.addon === provider && /duplicate id|wants lazyel/.test(problem.message))) return null;
  const plan = { provider, capability, modes };
  if (typeof addon.dir !== 'string' || !isAbsolute(addon.dir)) return plan;
  try {
    const dir = realpathSync(addon.dir);
    const observe = join(dir, 'bin', 'observe.mjs');
    const check = join(dir, 'bin', 'check-report.mjs');
    if ([observe, check].every(path => realpathSync(path) === path && statSync(path).isFile() && !/[\x00-\x1f\x7f]/.test(path))) plan.scripts = { observe, check };
  } catch { /* Manifest-only or inaccessible installation: no executable handoff. */ }
  return plan;
}

const quote = path => `'${path.replaceAll("'", "'\\''")}'`;

export function printVisual(plan) {
  if (!plan) return '';
  const intro = `visual.observe (${plan.modes.join(', ')}): 미검증이다. 아직 관찰을 돌리지 않았다.`;
  if (!plan.scripts) return `${intro} 검증된 애드온 진입점 bin/observe.mjs 또는 bin/check-report.mjs가 없다.`;
  return [intro,
    '명시적 승인을 받은 뒤, 믿을 수 있는 합성·비식별 로컬 파일만 쓴다. 서버, 외부 자원, 실제 사용자 탭은 쓰지 않는다.',
    'LAZYEL_VISUAL_PLAYWRIGHT에 있는 playwright-core 폴더를, LAZYEL_VISUAL_CHROMIUM에 있는 헤드리스 Chromium 실행 파일을 지정한다. 없으면 미검증으로 두고 설치하지 않는다.',
    '승인된 입력 폴더에 애드온 README대로 모드 하나와 이름 붙인 사례로 plan.json을 준비한다. 링크가 아닌 일반 로컬 파일 이름을 쓴다.',
    `node ${quote(plan.scripts.observe)} plan.json > observed.json`,
    '각 행과 그 출처를 살펴보고 ID별 상태 답을 answers.json에 적는다. 종료 코드 0은 제품 통과가 아니다.',
    `node ${quote(plan.scripts.check)} plan.json observed.json answers.json`,
  ].join('\n');
}
