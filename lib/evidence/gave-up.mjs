// Lines where a report says it could not count or read something that a program gets past: the reading
// tool showed only a part, a script was refused, or a count of the files at hand was not worked out.
// So is a photo at hand that nobody opened. What the material does not hold (a missing receipt, who made an edit) is a real answer and is left alone.
import { withoutMarkers } from './judge.mjs';

const NOT_DONE = /(?:하|되|읽|세|보)지\s*(?:는|를)?\s*못|되지\s*않|(?:할|셀|읽을|볼)\s*수\s*없|불가|못\s?(?:함|했)|미(?:확인|집계|산출|계산)|\b(?:could\s?n[o'’]t|could not|unable to|not able to)\b/iu;
const TOOL = /(?:사진|이미지|그림|픽셀|화소|스캔)[^.;]{0,40}(?:도구|뷰어|기능)[^.;]{0,8}(?:미사용|쓰지\s*않|사용하지\s*않)|(?:사진|이미지|그림|스캔)[^.;]{0,20}(?:열어|직접)\s*보지\s*(?:않|못)|(?:바이트|길이|출력|도구|화면|조회)\s*(?:수\s*)?(?:제한|한도)|파일이?\s*(?:너무\s*)?(?:길어|커)서?|(?:스크립트|코드|파이썬|python3?)\s*(?:실행)?(?:이|가|은|는|을|를)?\s*(?:차단|거절|거부|막혀|막힘|막혔)|(?:출력|결과|내용)(?:이|가)?\s*잘(?:려|린|림)|(?:output|result)s? (?:was|is|were) truncated|script (?:was |execution )?(?:was )?(?:blocked|denied)/iu;
const REST = /(?:파일|대화|로그|본문)[^.,;]{0,16}(?:뒷부분|나머지\s*(?:줄|행|부분))/u;
// The things counted are the lines and messages of the files at hand; an amount may lack its receipt.
const COUNTED = /(?:발화|메시지|줄|행|레코드|로그|최종|합집합|교차\s*검산표?|단어별|방별|발신자별)[^.,;()]{0,30}(?:건수|개수|수|검산표|집계)(?:(?:은|는|을|를|이|가)\s[^.,;()]{0,14}|\s*)$/u;
// `확인하지 못한 항목은 없다`: nothing was left undone. What was deleted cannot be counted by any program.
const NONE_LEFT = /(?:못\s?(?:한|했던|하는)|않은|않는|없는|없었던|불가(?:한|능한)|미(?:확인|집계|산출|계산)(?:된|한|인)?)(?=\s)[^.,;]{0,40}(?:없(?:다|음|었|습)|0\s?(?:건|개|명|줄|행|곳))|\bno\b[^.,;]{0,40}\b(?:unverified|uncounted|unread|left)\b/iu;
const GONE = /삭제(?:된|한|되|돼)|지워진|복구|\b(?:deleted|erased|recover\w*)\b/iu;
// The count was made after all, or something other than counting did not work out.
const OTHER = /만큼|(?:이|주어진|받은|현)\s*자료(?:로|만으로|에서)|다른\s*(?:단톡방|단체방|채팅방|방|파일|기간|대화)|그\s*(?:밖|외)의?\s*(?:방|파일|기간|대화)|(?:일치|비교|재생|업로드|전송)\s*(?:하지|할|되지|될)|다시\s*(?:셌|세었|읽었|집계했)|원본\s*자체/u;
// Who or why is not something to count.
const WHO = /(?:\p{L}자|사람|누가|이름|사유|이유|까닭)(?:를|은|는|가|이|인지는?)?\s*(?:확인|알)/u;
const LINE_MAX = 4000;
const LACKS = /없(?:어|으므로|기\s*때문|는\s*자료)|미제공|제공되지|비어\s*있|받지\s*못|누락|훼손|손상|진술|not provided|missing|at the source/iu;

export function gaveUp(text, { deadline = Infinity } = {}) {
  const out = [];
  let fenced = false;
  for (const [i, raw] of text.split('\n').entries()) {
    if (/^\s*(?:```|~~~)/.test(raw)) { fenced = !fenced; continue; }
    if (fenced || /^\s*>/.test(raw)) continue;
    const line = withoutMarkers(raw).replace(/\*\*|__|`/g, '');
    if (line.length > LINE_MAX || LACKS.test(line)) continue;
    if (Date.now() > deadline) break;
    const undone = line.split(/(?<=[.;])\s/).some((part) => {
      const at = part.search(NOT_DONE);
      return at !== -1 && !NONE_LEFT.test(part) && !GONE.test(part) && !WHO.test(part) && !OTHER.test(part) && (TOOL.test(part) || REST.test(part) || COUNTED.test(part.slice(0, at)));
    });
    if (undone) out.push(i + 1);
  }
  return out;
}
