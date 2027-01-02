// Limits and patterns the transcript checks share.

// A longer line of an answer or a report is not prose to judge.
export const LINE_MAX = 8192;

// What a PostToolUse hook of this plugin adds to a result (lib/table-facts.mjs) is one line at its end. Where the
// host records the result with it, it is taken out again: it is neither a row of the file nor evidence.
export const FACTS_START = '[라젤 셈]', FACTS_END = '[/라젤 셈]';
const FACTS = /\n*\[라젤 셈\][^\n]*\[\/라젤 셈\]\s*$/u;
// What the host puts in front of a result when a hook changed the call (agy 1.6.7); the result itself follows as ever.
const NOTICE = /^((?:(?:Created|Completed) At: [^\n]+\n)*)A pre-tool hook changed the arguments of this tool call before it ran\. Changed: [^\n]*\n(?:\r?\n)?/;
function asGiven(row) {
  if (row?.type !== 'GENERIC' || typeof row.content !== 'string') return row;
  let content = row.content.replace(NOTICE, '$1');
  if (content.includes(FACTS_END)) content = content.replace(FACTS, '\n');
  return content === row.content ? row : { ...row, content };
}

// The command that asks for a report with evidence markers, at the head of what a person typed.
export const EVIDENCE_SLASH = /^\s*(?:<USER_REQUEST>\r?\n[ \t]*)?\/lz-evidence(?=\s|$)/u;

// The records of a host transcript, in order; null, with `why.reason`, where they cannot all be read.
// Bytes after the last line break are a racing append, not yet a record.
const RECORD_MAX = 8 * 1024 * 1024;
const RECORDS_MAX = 32768;
export function transcriptRows(bytes, deadline = Infinity, why = {}) {
  return parseRows(bytes, deadline, why, false);
}

// Only for non-blocking alerts. A gap cannot join a tool call on one side to a result on
// the other. Receipts, evidence IDs and Stop always require the complete record above.
export function advisoryRows(bytes) {
  return parseRows(bytes, Infinity, {}, true);
}

function parseRows(bytes, deadline, why, partial) {
  const rows = [];
  for (let pos = 0; pos < bytes.length;) {
    const end = bytes.indexOf(10, pos);
    if (end < 0) break;
    if (Date.now() > deadline) return null;
    if (rows.length === RECORDS_MAX || (!partial && end - pos > RECORD_MAX)) { why.reason = '대화 기록의 줄이 한도를 넘음'; return null; }
    try {
      rows.push(end - pos > RECORD_MAX ? null : asGiven(JSON.parse(bytes.toString('utf8', pos, end))));
    } catch {
      if (!partial) { why.reason = '대화 기록에 읽지 못하는 줄이 있음'; return null; }
      rows.push(null);
    }
    pos = end + 1;
  }
  return rows;
}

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
