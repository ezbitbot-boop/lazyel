// 실패 보고를 눈가림으로 평가할 수 있게 이름을 가리고 순서를 섞는다. 입출력은 없다.
import { mulberry32, seedToInt, shuffle } from './sheet.mjs';

export const MASK = '[가림]';
const ARM_WORDS = /\/(?:lz|ulw)\b|\b(?:lz|ulw)\b|lazy[ _-]?(?:el|neon)|라젤/gi;
// 실행 ID(날짜-시각-네 글자)는 그 기록을 쓰는 비교군에만 있다.
const RUN_ID = /\b\d{8}-\d{6}-[0-9a-f]{4}\b/g;
// 어떤 스킬과 규칙을 썼는지 적는 줄은 통째로 비교군 이름이다.
const APPLIED_LINE = /^적용:.*$/gm;

// 비교군이 드러나는 명령 이름, 플러그인 이름, 실행 ID, 적용 줄을 가린다. 보고의 줄 이름과 글투는
// 가리지 못한다: 고정된 꼴로 보고하는 비교군은 꼴만으로도 보인다.
export function redact(text) {
  return text.replace(APPLIED_LINE, `적용: ${MASK}`).replace(RUN_ID, MASK).replace(ARM_WORDS, MASK);
}

// 파일 이름 목록을 섞어 001부터 번호를 매긴다. 같은 seed면 같은 순서다.
export function blindPlan(names, seed) {
  const width = Math.max(3, String(names.length).length);
  return shuffle(names.slice().sort(), mulberry32(seedToInt(seed))).map((source, index) => ({
    blind: String(index + 1).padStart(width, '0'),
    source,
  }));
}
