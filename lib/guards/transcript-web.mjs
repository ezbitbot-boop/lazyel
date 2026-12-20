// Tool names, not words in arguments, establish that this turn used the web.
export const isWebTool = name => /^(?:search_web|read_url(?:_content)?|browser(?:_[a-z0-9_]+)?)$/.test(name);

const CURRENT = /오늘|최근|현재|최신|요즘|지금\s*기준|실시간|\b(?:today|current(?:ly)?|latest|recent(?:ly)?|right now|as of now)\b/i;
const REQUEST = /웹\s*검색|검색해서|출시일|시세|가격.{0,12}(?:얼마|알려|확인)|\b(?:release date|web search)\b/i;
const LOCAL = /이\s*(?:저장소|프로젝트|폴더|파일)|로컬|package\.json|첨부|제공한\s*자료|\b(?:local|this repo|attached)\b/i;
const FACT = /출시|가격|버전|시세|\b(?:released?|price|version)\b/i;
const DISCLOSED = /(?:검색|확인|조회)(?:을|를)?\s*(?:안\s*(?:했|함|돌)|못|하지\s*(?:않|못)|할\s*수\s*없|없이|불가)|미확인|추정(?:치|입니다|이다|합|했|한|하|됨|상|으로|[\s.,)]|$)|\b(?:did not|didn't|could not|couldn't|cannot|can't)\s+(?:search|browse|verify|confirm)|\b(?:unverified|estimate[d]?)\b/i;

export function currentFinding(lines, { request, usedWeb }) {
  if (usedWeb || !request || LOCAL.test(request) || !(CURRENT.test(request) || REQUEST.test(request))) return;
  let finding;
  for (const [i, line] of lines.entries()) {
    if (!line || line.length > 8192) continue;
    const prose = line.replace(/https?:\/\/\S+/gi, '').replace(/^\s*(?:[-*]|\d+[.)])\s+/, '');
    if (DISCLOSED.test(prose)) return;
    if (finding || !/\d/.test(prose) || /[?？]|예시|예를 들|가정하면|확인하겠|\b(?:example|suppose)\b/i.test(prose)) continue;
    if (CURRENT.test(prose) || FACT.test(prose)) finding = { line: i + 1, kind: 'current-claim', rule: 'current-without-web' };
  }
  return finding;
}
