// Lines where a report says it could not count or read something that a program gets past: the reading
// tool showed only a part, a script was refused, or a count of the files at hand was not worked out.
// What the material does not hold (a missing receipt, who made an edit) is a real answer and is left alone.
import { withoutMarkers } from './judge.mjs';

const NOT_DONE = /(?:하|되|읽|세|보)지\s*(?:는|를)?\s*못|되지\s*않|(?:할|셀|읽을|볼)\s*수\s*없|불가|못\s?(?:함|했)|미(?:확인|집계|산출|계산)|\b(?:could\s?n[o'’]t|could not|unable to|not able to)\b/iu;
const TOOL = /(?:바이트|길이|출력|도구|화면|조회)\s*(?:수\s*)?(?:제한|한도)|파일이?\s*(?:너무\s*)?(?:길어|커)서?|(?:스크립트|코드|파이썬|python3?)\s*(?:실행)?(?:이|가|은|는|을|를)?\s*(?:차단|거절|거부|막혀|막힘|막혔)|(?:출력|결과|내용)(?:이|가)?\s*잘(?:려|린|림)|(?:output|result)s? (?:was|is|were) truncated|script (?:was |execution )?(?:was )?(?:blocked|denied)/iu;
const REST = /(?:파일|대화|로그|본문)[^.,;]{0,16}(?:뒷부분|나머지\s*(?:줄|행|부분))/u;
// The things counted are the lines and messages of the files at hand; an amount may lack its receipt.
const COUNTED = /(?:발화|메시지|줄|행|레코드|로그|최종|합집합|교차\s*검산표?|단어별|방별|발신자별)[^.,;()]{0,30}(?:건수|개수|수|검산표|집계)(?:(?:은|는|을|를|이|가)\s[^.,;()]{0,14}|\s*)$/u;
const LACKS = /없(?:어|으므로|기\s*때문|는\s*자료)|미제공|제공되지|비어\s*있|받지\s*못|누락|훼손|손상|진술|not provided|missing|at the source/iu;

export function gaveUp(text) {
  const out = [];
  let fenced = false;
  for (const [i, raw] of text.split('\n').entries()) {
    if (/^\s*(?:```|~~~)/.test(raw)) { fenced = !fenced; continue; }
    if (fenced || /^\s*>/.test(raw)) continue;
    const line = withoutMarkers(raw).replace(/\*\*|__|`/g, '');
    if (LACKS.test(line)) continue;
    const undone = line.split(/(?<=[.;])\s/).some((part) => {
      const at = part.search(NOT_DONE);
      return at !== -1 && (TOOL.test(part) || REST.test(part) || COUNTED.test(part.slice(0, at)));
    });
    if (undone) out.push(i + 1);
  }
  return out;
}
