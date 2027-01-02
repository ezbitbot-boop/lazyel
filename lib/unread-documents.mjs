// The documents a request spoke of without a file name (asked-documents.mjs, noted down by assist.mjs before the model
// was called) that were never opened by the time the turn ends.

import { basename } from 'node:path';
import { person, stateOf, turnKey } from './assist.mjs';
import { hostHome, hostString, snapshot } from './command-transcript.mjs';
import { calledLine } from './contained.mjs';
import { transcriptRows } from './guards/transcript-text.mjs';
import { reservePrompt } from './hook-observation.mjs';
import { restoreRows } from './mask/text.mjs';
import { lazyelHome, oneLine } from './util.mjs';

const TRANSCRIPT_BYTES = 16 * 1024 * 1024;

// A call that may open files it does not name: a pattern, a folder walked through, another agent or a server.
const WALKS = /\b(?:r?glob|iterdir|listdir|scandir|walk|readdir(?:Sync)?)\b/;
const MANY = /[*?]|(?:^|\s)(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)(?=\s|$)|\b(?:rg|find|fd|xargs|Get-ChildItem)\b/;
const ELSEWHERE = /^(?:invoke_subagent|swarm|run_workflow|grep_search|search_in_file|call_mcp_tool|mcp_.*)$/;
const opensOthers = ({ name, words }) => ELSEWHERE.test(name) || WALKS.test(words) || name === 'run_command' && MANY.test(words);

// The documents a request spoke of that no call of this conversation named, as what Stop says, or ''. Silent where
// the record cannot be read, where a call may have opened them under another name, and where the answer speaks of
// the file or asks back.
export function unreadDocuments(input, env) {
  if (input.continuationActive || input.terminationReason !== 'NO_TOOL_CALL' || input.fullyIdle === false || typeof input.lastUserInput !== 'string' || !person(input)) return '';
  const home = lazyelHome(env), state = stateOf(home, input.conversationId), key = turnKey(input);
  if (state?.key !== key || !state.wanted?.length) return '';
  const data = snapshot(hostHome(env, input.conversationId), input.conversationId);
  // Names stand masked in the record where the mask is on.
  const records = data && data.length <= TRANSCRIPT_BYTES ? restoreRows(transcriptRows(data) ?? [], home, input.conversationId) : null;
  if (!records) return '';
  const calls = [];
  let answer = '';
  for (const row of records) {
    if (row.type !== 'PLANNER_RESPONSE') continue;
    if (Array.isArray(row.tool_calls) && row.tool_calls.length) {
      for (const call of row.tool_calls) calls.push({ name: String(call.name), words: (typeof call.args === 'string' ? call.args : Object.values(call.args ?? {}).map(hostString).map((v) => (typeof v === 'string' ? calledLine(v) : JSON.stringify(v))).join('\n')).normalize('NFC') });
      answer = '';
    } else if (typeof row.content === 'string') answer = row.content.normalize('NFC');
  }
  if (!answer.trim() || /[?？]\s*$/.test(answer.trim()) || calls.some(opensOthers)) return '';
  const unread = state.wanted.flatMap(({ label, paths }) => {
    const left = paths.filter((path) => { const name = basename(path).normalize('NFC'); return !answer.includes(name) && !calls.some(({ words }) => words.includes(name)); });
    return left.length ? [`‘${oneLine(label, 80)}’ ${left.map((path) => `\`${oneLine(path, 120)}\``).join(', ')}`] : [];
  });
  if (!unread.length || !reservePrompt(home, input.conversationId, `asked-${key}`)) return '';
  return oneLine(`부탁에 나온 문서로 보이는 파일을 열지 않고 끝냈다: ${unread.join('; ')}. 열어 보고 맞으면 답에 반영한다. 다른 문서를 말한 것이면 그렇다고 한 줄 적는다.`, 700);
}
