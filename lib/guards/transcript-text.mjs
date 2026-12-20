// Limits and patterns the transcript checks share.

// A longer line of an answer or a report is not prose to judge.
export const LINE_MAX = 8192;

// Pattern source for a bare web address in running text.
export const URL_SPAN = String.raw`https?:\/\/\S+`;

// Where one claim ends and the next begins within a line.
export const CLAUSE = /[;。]|[.!?]\s+|,\s+/;
// The same, except that a comma before a failure count or a limit keeps `통과 3, 실패 1` whole.
export const RESULT_CLAUSE = /[;。]|[.!?]\s+|,\s+(?!\s|실패|일부|부분|\d|fail\b)/i;

// `계속해`, `응, 이어서`, `go on`: the user adds nothing to the request before it.
export function isContinuation(input) {
  const directive = input.trim().replace(/^(?:응|네|예|좋아|그래|ㅇㅋ|ok(?:ay)?|yes)[,，.! \t]+/i, '');
  return /^(?:(?:계속|이어서)(?:\s*(?:진행)?해(?:\s*(?:줘|주세요))?)?|(?:please\s+)?(?:continue|go\s+on))[.!。！]*$/i.test(directive);
}
