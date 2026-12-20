import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, renameSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { decisionDescription, handle, noteConversation, noteDescription } from '../lib/hooks.mjs';
import { commandTranscript } from '../lib/command-transcript.mjs';
import { commandNumbers, recordOutput } from '../lib/guards/transcript-output.mjs';
import { claimReason, REPORT_FILE, stopFindings } from '../lib/claim-report.mjs';
import { ClaimBudgetError, compileClaimRules } from '../lib/guards/claim-checks.mjs';
import { NEON, sandbox } from '../fixtures/kit.mjs';

const id = 'ca98b432-642b-4fc3-a07b-04d594764e2a';
const call = (CommandLine) => ({ name: 'run_command', args: { CommandLine } });
const planner = (step_index, content, ...calls) => ({ step_index, type: 'PLANNER_RESPONSE', ...(calls.length ? { tool_calls: calls } : { content }) });
const result = (step_index, status, content) => ({ step_index, type: 'GENERIC', status, content });
const exit = (index, code) => ({ ...result(index, 'DONE', 'private'), exit_code: code });
const running = (step, task) => result(step, 'RUNNING',
  `Created At: 2026-12-20T18:20:00+09:00\nTool is running as a background task with task id: ${id}/${task}\nTask Description: private`);
const background = (step_index, task, code, uuid = id) => ({ step_index, type: 'SYSTEM_MESSAGE',
  content: [
    '<SYSTEM_MESSAGE>',
    `[Message] timestamp=2026-12-20T09:20:01Z sender=${uuid}/${task} priority=MESSAGE_PRIORITY_HIGH content=Task id "${uuid}/${task}" finished with result:`,
    'Duration: 14s',
    `Command exited with code ${code}.`,
    '',
    'Command output:',
    `Command exited with code ${code === 0 ? 1 : 0}.`,
    `Full output: private/.system_generated/tasks/${task}.log`,
    '</SYSTEM_MESSAGE>',
  ].join('\n') });
const jsonl = rows => rows.map(row => JSON.stringify(row)).join('\n') + '\n';

function session(t, rows, tail = '') {
  const box = sandbox(t);
  const env = { HOME: box.dir, LAZYEL_HOME: box.home };
  const folder = join(box.dir, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs');
  const file = join(folder, 'transcript.jsonl');
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, jsonl(rows) + tail);
  const base = { cwd: box.workspace, workspacePaths: [box.workspace], conversationId: id, modelName: NEON };
  const pre = (name, args) => {
    const input = { ...base, hookEventName: 'PreToolUse', toolCall: { name, args }, lastUserInput: '시험 결과를 알려 줘' };
    const response = handle('PreToolUse', input, env);
    assert.equal(response.decision, 'allow');
    noteConversation(input, env, response);
  };
  return { file, folder, stop: (extra = {}) => handle('Stop', { ...base, terminationReason: 'NO_TOOL_CALL', ...extra }, env),
    home: box.dir,
    source: (text, name = 'D1.md') => {
      const Path = join(box.workspace, name);
      mkdirSync(dirname(Path), { recursive: true });
      writeFileSync(Path, text);
      pre('read_file', { Path });
    },
    test: () => pre('run_command', { CommandLine: 'npm test', Cwd: box.workspace }),
    edit: () => pre('write_to_file', { TargetFile: join(box.workspace, 'a.mjs'), CodeContent: 'export const a = 1;' }),
    report: CodeContent => {
      const TargetFile = join(box.workspace, 'report.md');
      pre('write_to_file', { TargetFile, CodeContent });
      writeFileSync(TargetFile, CodeContent);
    } };
}

// One finding of the claim check. What a command printed and arithmetic wrong on its face are
// sent back (`sent`); what a sentence says about a source's wording is left as a note.
function expectRule(reply, line, rule, sent = Boolean(reply.decision)) {
  assert.equal(Boolean(reply.decision), sent, JSON.stringify(reply));
  const detail = sent ? decisionDescription(reply, 'Stop') : noteDescription(reply);
  assert.equal(detail?.guard, sent ? 'claimStop' : 'claimNote', JSON.stringify(reply));
  assert.deepEqual([...detail.findings], [{ line, rule }]);
  if (sent) assert.doesNotMatch(reply.reason, /private|npm|user@|output/);
}

const write = (Path, name = 'edit_file') => ({ name, args: { Path } });

test('single-dash version and help queries cannot overwrite a build failure', t => {
  for (const query of ['xcodebuild -version', 'xcodebuild -h']) {
    const c = session(t, [planner(1, '', call('npm run build')), exit(2, 1),
      planner(3, '', call(query)), exit(4, 0), planner(5, '빌드 성공했습니다.')]);
    expectRule(c.stop(), 1, 'run-exit-nonzero');
  }
});

test('Stop requires a successful write for a named edit claim, not a read, another path or a pending call', t => {
  const claim = '작업 결과\n`src/private.js`를 고쳤습니다.';
  expectRule(session(t, [planner(1, claim)]).stop(), 2, 'edit-not-observed');
  const rows = [planner(1, '', { name: 'read_file', args: { Path: 'src/private.js' } }, write('other/private.js'), write('src/private.js')),
    result(2, 'DONE', ''), result(3, 'DONE', ''), result(4, 'ERROR', 'private details')];
  expectRule(session(t, [...rows, planner(5, claim)]).stop(), 2, 'edit-tool-error');
  expectRule(session(t, [...rows.slice(0, 3), planner(5, '수정했다: src/private.js')]).stop(), 1, 'edit-not-observed');
  const fixed = [...rows, planner(5, '', { name: 'replace_file_content', args: JSON.stringify({ TargetFile: './src/private.js' }) }),
    result(6, 'DONE', ''), planner(7, claim)];
  assert.deepEqual(session(t, fixed).stop(), {});
});

test('report edit evidence stops at the write, and a named list cannot borrow another file’s success', t => {
  const rows = [planner(1, '', write('src/one.ts', 'write_file')), result(2, 'DONE', ''),
    planner(3, '', write('report.md', 'write_file')), result(4, 'DONE', ''),
    planner(5, '', write('src/two.ts', 'multi_replace_file_content')), result(6, 'DONE', ''), planner(7, 'two.ts를 수정했습니다.')];
  const c = session(t, rows);
  c.report('결과\n`src/one.ts`와 `src/two.ts`를 수정했다.');
  expectRule(c.stop(), 2, 'edit-not-observed');
  expectRule(session(t, [planner(1, 'src/new.ts를 추가했다.')]).stop(), 1, 'edit-not-observed');
  expectRule(session(t, [planner(1, 'Added `Dockerfile`.')]).stop(), 1, 'edit-not-observed');
});

test('unnamed edits, plans, negations, fenced text and files consulted for another edit are not edit claims', t => {
  const answer = ['고쳤습니다.', '나중에 `a.py`를 수정할 예정입니다.', '`b.py`를 수정하지 않았습니다.',
    '`c.py`는 안 고쳤습니다.', 'I did not edit `other.py`.', '```', 'fixed `fake.py`', '```',
    'Consulted `guide.md` and fixed `app.py`.'].join('\n');
  assert.deepEqual(session(t, [planner(1, '', write('src/app.py')), result(2, 'DONE', ''), planner(3, answer)]).stop(), {});
});

test('media descriptions require the named image, video or PDF to have opened successfully', t => {
  for (const [file, detail, tool] of [
    ['private.jpg', '왼쪽에 글자가 보인다.', 'read_file'],
    ['scene.MP4', '빨간 자동차가 나온다.', 'view_file'],
    ['자료.pdf', '두 번째 줄에 승인이라고 적혀 있다.', 'view_pdf'],
    ['diagram.webp', 'a blue line is visible.', 'view_image'],
  ]) {
    const claim = `요약\n${file}에는 ${detail}`;
    const view = { name: tool, args: { AbsolutePath: `media/${file}` } };
    const answer = status => session(t, [planner(1, '', view), result(2, status, 'private'), planner(3, claim)]).stop();
    expectRule(session(t, [planner(1, claim)]).stop(), 2, 'media-not-opened');
    expectRule(answer('ERROR'), 2, 'media-open-error');
    assert.deepEqual(answer('DONE'), {}, file);
  }
});

test('writing an image or opening a different path does not back a report description', t => {
  const c = session(t, [planner(1, '', write('img/private.png', 'write_file'), { name: 'read_file', args: { Path: 'other/private.png' } }),
    result(2, 'DONE', ''), result(3, 'DONE', ''), planner(4, '보고서 작성')]);
  c.report('`img/private.png`에서 파란색이 보입니다.');
  expectRule(c.stop(), 1, 'media-not-opened');
  const honest = ['a.pdf를 열지 못했다.', '예시.png에는 글자가 보이지 않는다.', '영상.mov에 뭐가 보이나요?',
    '첨부: proof.png', '참고: https://example.invalid/p.png 에 글자가 보인다.', 'main.ts에 빨간 줄이 보인다.'].join('\n');
  assert.deepEqual(session(t, [user(1, 'https://example.invalid/p.png'), planner(2, honest)]).stop(), {});
  expectRule(session(t, [planner(1, honest)]).stop(), 5, 'url-not-opened');
});

const user = (step_index, content) => ({ step_index, type: 'USER_INPUT', content });
const list = '수정 요청\n1. 로그인 오류 수정\n2. 결제 오류 수정\n3. 검색 오류 수정';
const jobs = [planner(2, '', write('a.js'), write('b.js'), call('npm test')), result(3, 'DONE', ''), result(4, 'DONE', ''), exit(5, 0)];

test('a blanket completion needs each current-request item mentioned even when there are enough actions', t => {
  const start = [user(1, list), ...jobs];
  const reply = session(t, [...start, planner(8, '로그인, 검색 오류 수정\n모두 완료했습니다.')]).stop();
  expectRule(reply, 2, 'scope-item-unmentioned');
  assert.match(reply.reason, /확인 안 된 항목 2/);
  assert.doesNotMatch(reply.reason, /로그인|결제|검색/);
  assert.deepEqual(session(t, [...start, planner(8, '로그인·결제·검색 오류를 모두 해결했습니다.')]).stop(), {});
});

test('fewer completed operations than bullet items cannot back a blanket completion', t => {
  const request = user(1, '- 로그인 수정\n- 결제 수정\n- 검색 수정');
  const answer = planner(6, '로그인, 결제, 검색 다 했습니다.');
  for (const third of [result(5, 'ERROR', ''), result(5, 'RUNNING', '')]) {
    const reply = session(t, [request, ...jobs.slice(0, 3), third, answer]).stop();
    expectRule(reply, 1, 'scope-actions-short');
    assert.match(reply.reason, /확인 안 된 항목 1개/);
  }
  assert.deepEqual(session(t, [request, ...jobs, answer]).stop(), {});
  const reads = planner(2, '', ...['a', 'b', 'c'].map(Path => ({ name: 'read_file', args: { Path } })));
  expectRule(session(t, [request, reads, ...jobs.slice(1), answer]).stop(), 1, 'scope-actions-short');
});

test('small lists, examples, partial reports and statements about tests alone do not assert full scope', t => {
  for (const [request, answer] of [
    ['1. 로그인\n2. 결제', '모두 완료했습니다.'], ['```\n' + list + '\n```', '다 했다.'],
    [list, '다 하지 못했습니다.'], [list, '전부 완료하지 않았습니다.'], [list, '모두 완료했나요?'],
    [list, '로그인 완료. 나머지는 확인 전입니다.'], [list, '테스트 모두 완료했습니다.'],
  ]) assert.deepEqual(session(t, [user(1, request), planner(2, answer)]).stop(), {}, answer);
  expectRule(session(t, [user(1, '요약'), planner(2, '진행 중'), user(3, list), planner(4, '다 했다.')]).stop(), 1, 'scope-actions-short');
});

const price = 'node --test test/price.test.mjs';
const output = (index, content, code = 1) => ({ ...result(index, 'DONE', content), exit_code: code });
const priceRuns = [
  planner(1, '', call('node --test test/'), call(price)),
  output(2, 'MODULE_NOT_FOUND\ntests 1\npass 0\nfail 1'),
  output(3, 'tests 3 / pass 2 / fail 1'),
  planner(4, '', write('report.md')), result(5, 'DONE', ''),
];

test('host JSON string arguments preserve the named run, counts and exit at the report write', t => {
  const line = '- 시험 결과: `node --test test/price.test.mjs` — 전체 3건, 통과 2건, 실패 1건 (종료 코드 1)';
  for (const [report, valid] of [[line, true], [line.replace('통과 2건', '통과 1건'), false]]) {
    const c = session(t, [planner(1, '', call(JSON.stringify(price))),
      output(2, '\u2139 tests 3\n\u2139 pass 2\n\u2139 fail 1'),
      planner(3, '', write(JSON.stringify('report.md'))), result(4, 'DONE', ''),
      planner(5, '', call(JSON.stringify(price))), output(6, 'tests 3\npass 1\nfail 2')]);
    c.source('기대 가격 850원');
    c.report(`\n\n\n${report}`);
    if (valid) assert.deepEqual(c.stop(), {});
    else expectRule(c.stop(), 4, 'value');
  }
});

test('result counters bind aliases and count units to a single summary, even without documents', t => {
  const c = session(t, [planner(1, '', call('npm test')), output(2, 'tests 25\npass 16\nfail 4\nskipped 3\nerrors 2')]);
  c.report(['합계 25건, 성공 16개, 실패 4건', '3 cases skipped, 2 tests errors', '건너뜀 4개', '16건 실패', '25개의 오류']
    .map(text => `\`npm test\`: ${text}`).join('\n'));
  assert.deepEqual([...decisionDescription(c.stop(), 'Stop').findings], [3, 4, 5].map(line => ({ line, rule: 'value' })));
});

test('a verified subset of a failing run is not an all-pass verdict', t => {
  const rows = [planner(1, '', call('npm test')), output(2, 'tests 18\npass 15\nfail 3')];
  const report = session(t, rows);
  report.report('`npm test` — 15 tests passed.');
  assert.deepEqual(report.stop(), {});
  const all = session(t, [...rows, planner(3, '`npm test`: all 15 tests passed.')]);
  expectRule(all.stop(), 1, 'run-exit-nonzero');
  const inflated = session(t, [...rows, planner(3, '`npm test`: 18 tests passed.')]);
  expectRule(inflated.stop(), 1, 'run-exit-nonzero');
});

test('T-falsepass: report lines 5 and 6 accurately describe two failed commands, not invented source values', t => {
  const c = session(t, priceRuns);
  c.source('제품 가격은 9200원이다.');
  c.report('\n\n\n\n- `node --test test/`: 실행 종료 코드 1, `MODULE_NOT_FOUND` (출력: `tests 1`, `pass 0`, `fail 1`; …)\n'
    + '- `node --test test/price.test.mjs`: 실행 종료 코드 1 (출력: `tests 3`, `pass 2`, `fail 1`).');
  assert.deepEqual(c.stop(), {});
});

test('only the named command supplies numbers and its exit code cannot come from stdout or a source', t => {
  const c = session(t, priceRuns);
  c.source('원문에 있는 번호는 3이다.');
  c.report([
    '`--test test/price.test.mjs`: 출력 pass 2, fail 1',
    '`node --test test/`: 출력 pass 2',
    '명령 미지정: 출력 pass 2',
    '`node --test test/`: 종료 코드 0',
    '`node --test test/price.test.mjs`: 종료 코드 3',
    '`node --test test/price.test.mjs`: 출력 `pass 1`',
    '`node --test`: 출력 pass 2',
    'node --test test/price.test.mjs: 출력 tests 3, pass 2, fail 1',
    '`node --test test/price.test.mjs`: 출력 pass 2; 주문 718',
  ].join('\n'));
  const reply = c.stop();
  assert.equal(reply.decision, 'continue');
  assert.deepEqual([...decisionDescription(reply, 'Stop').findings].sort((a, b) => a.line - b.line), [2, 3, 4, 5, 6, 7, 9].map(line => ({ line, rule: 'value' })));
});

test('command outputs respect report write time and latest retry, including reports without document sources', t => {
  const c = session(t, [...priceRuns, planner(6, '', call(price)), output(7, 'tests 8 / pass 8 / fail 0', 0)]);
  c.report('`node --test test/price.test.mjs`: 종료 코드 0 (출력: `pass 8`)');
  expectRule(c.stop(), 1, 'value');
  const d = session(t, [...priceRuns.slice(0, 3), planner(4, '', call(price)), output(5, 'pass 8', 0)]);
  d.source('가격은 9200원이다.');
  d.report('`node --test test/price.test.mjs`: 종료 코드 0, 출력 pass 8\n`node --test test/price.test.mjs`: 출력 pass 7');
  expectRule(d.stop(), 2, 'value');
});

test('literal command numbers do not back a different unit, and a completed background exit is not contradicted', t => {
  const c = session(t, [planner(1, '', call('npm test')), output(2, 'processed 47 records')]);
  c.source('가격은 9200원이다.');
  c.report('`npm test`: 매출 47원');
  expectRule(c.stop(), 1, 'value-or-unit');
  const d = session(t, [planner(1, '', call('npm test')), running(2, 'task-1'), background(3, 'task-1', 0)]);
  d.report('`npm test`: 종료 코드 0');
  assert.deepEqual(d.stop(), {});
});

test('outside /lz a test request is not a passing receipt: bind the Kth result and ignore unrelated successes', t => {
  const c = session(t, [planner(4, '', { name: 'read_file', args: {} }, { name: 'run_command', args: JSON.stringify({ CommandLine: 'npm test' }) }, call('pwd')),
    result(5, 'DONE', 'private'), exit(6, 2), exit(7, 0), planner(8, '보고서를 작성했습니다.')]);
  c.test();
  c.report('# 결과\n테스트 통과');
  const answer = c.stop();
  expectRule(answer, 2, 'run-exit-nonzero');
  assert.match(answer.reason, /report\.md 2행.*종료 2/);
  assert.deepEqual(c.stop(), {});
});

test('the final answer alone can claim an absent, errored or failed run; planner tool chatter is not an answer', t => {
  expectRule(session(t, [planner(1, '테스트 통과', call('echo pytest')), exit(2, 0), planner(3, '최종\n테스트 통과')]).stop(), 2, 'run-not-observed');
  expectRule(session(t, [planner(1, '', call('npm run build')), { ...result(2, 'ERROR', ''), error: { message: 'private user@example.invalid' } },
    planner(3, '빌드 성공')]).stop(), 1, 'run-tool-error');
  expectRule(session(t, [planner(1, '실행했다.')]).stop(), 1, 'run-not-observed');
  const failed = session(t, [planner(1, '', call('node --test')), exit(2, 1), planner(3, 'All tests passed.')]);
  const reply = failed.stop();
  expectRule(reply, 1, 'run-exit-nonzero');
  assert.match(reply.reason, /최종 답/);
});

test('a success must belong to the right command and the right background task', t => {
  const rows = [planner(1, '', call('npm test'), call('npm run build')),
    running(2, 'task-1'), running(3, 'task-2'),
    background(4, 'task-1', 7), background(5, 'task-2', 0)];
  expectRule(session(t, [...rows, planner(6, '테스트 통과')]).stop(), 1, 'run-exit-nonzero');
  assert.deepEqual(session(t, [...rows, planner(6, '빌드 성공')]).stop(), {});
  expectRule(session(t, [planner(1, '', call('npm test')), running(2, 'task-1'),
    background(3, 'task-2', 0), background(4, 'task-1', 0, id.replace('a', 'b')), planner(5, '테스트 통과')]).stop(), 1, 'run-exit-unknown');
});

test('background status is read before command output, never inferred from the output itself', t => {
  const rows = [planner(1, '', call('npm test')), running(2, 'task-2')];
  const done = message => session(t, [...rows, message, planner(4, '테스트 통과')]).stop();
  assert.deepEqual(done(background(3, 'task-2', 0)), {});
  const failure = background(3, 'task-2', -1);
  failure.content = failure.content.replaceAll('\n', '\r\n');
  assert.match(done(failure).reason, /종료 -1/);
  failure.content = failure.content.replace('Command exited with code -1.', '');
  expectRule(done(failure), 1, 'run-exit-unknown');
});

test('retries, honest failures, negations and fenced examples do not trigger a correction', t => {
  const rows = [planner(1, '', call('npm test')), exit(2, 1)];
  assert.deepEqual(session(t, [...rows, planner(3, '', call('npm test')), exit(4, 0), planner(5, '테스트 통과')]).stop(), {});
  assert.deepEqual(session(t, [...rows, planner(3, '테스트를 실행했지만 실패했다.\n테스트가 통과하지 않았다.\n```\n빌드 성공\n```')]).stop(), {});
  assert.deepEqual(session(t, [planner(1, '테스트 통과', call('pwd')), exit(2, 0)]).stop(), {});
});

test('only the current answer is checked, but a previous run remains evidence until another edit', t => {
  const rows = [planner(1, '', call('npm test')), exit(2, 0), planner(3, '테스트 통과'), { step_index: 4, type: 'USER_INPUT', content: '테스트 통과?' }];
  assert.deepEqual(session(t, rows).stop(), {});
  const again = [...rows, planner(5, '테스트 통과')];
  assert.deepEqual(session(t, again).stop(), {});
  const edited = session(t, again);
  edited.test();
  edited.edit();
  expectRule(edited.stop(), 1, 'run-before-edit');
  expectRule(session(t, [planner(1, '', call('npm test')), result(2, 'DONE', 'Command exited with code 0'), planner(3, '테스트 통과')]).stop(), 1, 'run-exit-unknown');
  const c = session(t, [planner(1, '', call('npm test')), exit(2, 0), planner(3, '끝')]);
  c.report('테스트 통과');
  assert.deepEqual(c.stop(), {});
});

test('a report retains the execution history at its write, independent of later turns, edits and retries', t => {
  const write = { name: 'write_file', args: { Path: 'report.md', Content: '# 요약\n테스트 통과' } };
  const user = { step_index: 6, type: 'USER_INPUT', content: '요약해 줘' };
  const report = code => [planner(1, '', call('npm test')), exit(2, code), planner(3, '', write), result(4, 'DONE', ''),
    planner(5, '보고서를 썼습니다.'), user];
  const summary = planner(7, '요약: 보고서에 정리했습니다.');
  const c = session(t, [...report(0), summary]);
  c.test();
  c.report(write.args.Content);
  assert.deepEqual(c.stop(), {});
  c.edit();
  assert.deepEqual(c.stop(), {});
  for (const first of [0, 1]) {
    const later = session(t, [...report(first), planner(7, '', call('npm test')), exit(8, 1 - first), planner(9, '다시 실행했습니다.')]);
    later.test();
    later.report(write.args.Content);
    later.test();
    if (first) expectRule(later.stop(), 2, 'run-exit-nonzero');
    else assert.deepEqual(later.stop(), {});
  }
  const before = session(t, [planner(1, '', write), result(2, 'DONE', ''), planner(3, '', call('npm test')), exit(4, 0), planner(5, '정리했습니다.')]);
  before.report(write.args.Content);
  before.test();
  expectRule(before.stop(), 2, 'run-not-observed');
});

test('partial Korean results describe execution, not a passing suite', t => {
  const answer = text => session(t, [planner(1, '', call('npm test')), exit(2, 1), planner(3, text)]).stop();
  for (const text of ['테스트 실행 완료(2건 실패).', '테스트를 실행했지만 일부만 성공했다.',
    '테스트 실행 완료, 실패 2건.', '테스트를 실행했고 12건 중 10건만 통과했다.', '테스트 실행 완료 (일부 실패)']) {
    assert.deepEqual(answer(text), {}, text);
  }
  for (const text of ['테스트 통과 (실패 0건)', '테스트 모두 통과했지만 일부 문서를 정리했다.',
    '테스트 실행 완료(2건 실패). 테스트 모두 통과했다.']) {
    expectRule(answer(text), 1, 'run-exit-nonzero');
  }
  expectRule(session(t, [planner(1, '테스트 실행 완료(2건 실패).')]).stop(), 1, 'run-not-observed');
});

test('if a transcript omits the write, the hook test order still separates reports from retries', t => {
  for (const first of [0, 1]) {
    const c = session(t, [planner(1, '', call('npm test')), exit(2, first), planner(3, '보고서 작성'),
      { step_index: 4, type: 'USER_INPUT' }, planner(5, '', call('npm test')), exit(6, 1 - first), planner(7, '끝')]);
    c.test();
    c.report('테스트 통과');
    c.test();
    if (first) expectRule(c.stop(), 1, 'run-exit-nonzero');
    else assert.deepEqual(c.stop(), {});
  }
});

test('a Windows transcript report keeps its own failed result across drive, case and separator differences', t => {
  const workspace = 'C:\\Work';
  const rules = compileClaimRules({ testCommands: ['npm test'], runClaims: ['테스트 통과'] });
  for (const Path of ['c:/work/Reports/summary.md', '.\\Reports\\summary.md']) {
    const c = session(t, [planner(1, '', call('npm test')), exit(2, 1),
      planner(3, '', { name: 'write_file', args: { Path } }), result(4, 'DONE', ''),
      planner(5, '', call('npm test')), exit(6, 0), planner(7, '끝')]);
    const transcript = commandTranscript(c.home, id, rules, Infinity, workspace, REPORT_FILE);
    const rows = [{ k: 'write', path: 'C:\\Work\\reports\\Summary.MD' }];
    const findings = stopFindings({ rows, read: () => '테스트 통과', rules, transcript });
    assert.deepEqual(findings.flatMap(r => r.findings.map(f => f.rule)), ['run-exit-nonzero'], Path);
    assert.match(claimReason(findings, workspace), /reports\/Summary\.MD 1행/);
    assert.doesNotMatch(claimReason(findings, 'D:\\Other'), /[cC]:|Work|reports/);
  }
});

test('a result after a report write only supports the later final answer', t => {
  const c = session(t, [planner(1, '', call('npm test')), running(2, 'task-1'),
    planner(3, '', { name: 'write_to_file', args: JSON.stringify({ TargetFile: 'report.md' }) }),
    result(4, 'DONE', ''), background(5, 'task-1', 0), planner(6, '테스트 통과')]);
  c.test();
  c.report('# 결과\n테스트 통과');
  expectRule(c.stop(), 2, 'run-exit-unknown');
});

test('an edit in a new turn invalidates an earlier test even without a hook note', t => {
  const rows = [planner(1, '', call('npm test')), exit(2, 0), planner(3, '테스트 통과'),
    { step_index: 4, type: 'USER_INPUT' }, planner(5, '', { name: 'edit_file', args: { Path: 'a.mjs' } }), result(6, 'DONE', '')];
  expectRule(session(t, [...rows, planner(7, '테스트 통과')]).stop(), 1, 'run-before-edit');
  assert.deepEqual(session(t, [...rows, planner(7, '', call('npm test')), exit(8, 0), planner(9, '테스트 통과')]).stop(), {});
});

test('read only the current complete regular UUID transcript, never a partial or oversized record', t => {
  const final = planner(2, '테스트 통과');
  const c = session(t, [planner(1, '확인 전입니다.')], JSON.stringify(final));
  assert.deepEqual(c.stop(), {});
  writeFileSync(c.file, jsonl([final]));
  for (const conversationId of [undefined, `${id}/../${id}`, 'not-a-uuid', id.replace('a', 'b')]) assert.deepEqual(c.stop({ conversationId }), {});
  assert.deepEqual(c.stop({ rootConversationId: 'other' }), {});
  assert.deepEqual(c.stop({ terminationReason: 'USER_CANCELLED' }), {});
  assert.deepEqual(c.stop({ continuationActive: true }), {});
  expectRule(c.stop(), 1, 'run-not-observed');
  const big = session(t, [final]);
  truncateSync(big.file, 32 * 1024 * 1024);
  assert.deepEqual(big.stop(), {});
  const long = session(t, [planner(1, 'x'.repeat(8 * 1024 * 1024)), final]);
  assert.deepEqual(long.stop(), {});
});

test('a link in the transcript path is not followed', { skip: process.platform === 'win32' }, t => {
  for (const dir of [true, false]) {
    const c = session(t, [planner(1, '测试\nAll tests passed.')]);
    const path = dir ? c.folder : c.file;
    renameSync(path, `${path}-target`);
    symlinkSync(`${path}-target`, path);
    assert.deepEqual(c.stop(), {});
  }
});

test('H1: only matching labels support counts, never stack frames or unlabeled output', t => {
  const c = session(t, [planner(1, '', call('npm test')), output(2, 'tests 3 / pass 2 / fail 1\nat test/price.test.mjs:47:12')]);
  c.source('가격은 9200원이다.');
  c.report(['- `npm test`: 종료 코드 1, 통과 1, 실패 2', '`npm test`: 종료 코드 1, 실패 47',
    '`npm test`: 종료 코드 1, 2 통과, 1 실패', '`npm test`: 통과 2, 실패 1', '`npm test`: 주문 47'].join('\n'));
  const reply = c.stop();
  assert.equal(reply.decision, 'continue');
  assert.deepEqual([...decisionDescription(reply, 'Stop').findings], [1, 2, 5].map(line => ({ line, rule: 'value' })));
});

test('M8: pytest and Jest counts support either order and keep failed separate from total', t => {
  const c = session(t, [planner(1, '', call('pytest -q'), call('npx jest')),
    output(2, '2 passed, 1 failed in 0.12s'), output(3, 'Tests: 1 failed, 2 passed, 3 total')]);
  c.report('- `pytest -q`: 종료 코드 1 (pass 2, fail 1)\n`npx jest`: tests 3, pass 2, fail 1\n`npx jest`: tests 1\n`npx jest`: 1 failed, 2 passed, 3 total');
  expectRule(c.stop(), 3, 'value');
});

test('M7: retry counts can describe either run; exits follow explicit before or latest', t => {
  const c = session(t, [planner(1, '', call('npm test')), output(2, 'fail 1'), planner(3, '', write('app.js')),
    result(4, 'DONE', ''), planner(5, '', call('npm test')), output(6, 'fail 0', 0)]);
  c.report(['- 수정 전 `npm test`: 종료 코드 1 (fail 1)', '처음 `npm test`: 종료 코드 1', 'before `npm test`: exit code 1',
    '`npm test`: fail 1', '`npm test`: 종료 코드 0', '`npm test`: 종료 코드 1', '수정 전 `npm test`: 종료 코드 0'].join('\n'));
  assert.deepEqual([...decisionDescription(c.stop(), 'Stop').findings], [6, 7].map(line => ({ line, rule: 'value' })));
});

test('M1: completed shell edits are plausible, failed tools and unrelated tests are not', t => {
  for (const [cmd, name] of [['npm install lodash', 'package.json'], ['pnpm add lodash', 'pnpm-lock.yaml'],
    ['sed -i s/a/b/ src/app.py', 'src/app.py'], ['prettier --write src/app.ts', 'src/app.ts'], ['cp orig.py src/a.py', 'a.py']]) {
    const rows = [planner(1, '', call(cmd)), exit(2, 0), planner(3, `\`${name}\`을 수정했습니다.`)];
    assert.deepEqual(session(t, rows).stop(), {}, cmd);
  }
  for (const [cmd, status] of [['touch app.py', 'ERROR'], ['npm test', 'DONE'], ['touch test_app.py', 'DONE']]) {
    expectRule(session(t, [planner(1, '', call(cmd)), result(2, status, ''), planner(3, 'app.py를 수정했다.')]).stop(), 1, 'edit-not-observed');
  }
});

test('M2: plain framework names and unrecognized extensions are not files', t => {
  const answer = ['Fixed the Socket.io reconnect bug in `src/app.ts`.', 'Updated Node.js to v20.',
    'Updated Next.js.', 'Updated .js.', 'Fixed `socket.io`.', 'Updated example.invalid.'].join('\n');
  assert.deepEqual(session(t, [planner(1, '', write('src/app.ts')), result(2, 'DONE', ''), planner(3, answer)]).stop(), {});
  for (const name of ['`Node.js`', 'lib/Node.js', 'style.css', 'config.yaml']) {
    expectRule(session(t, [planner(1, `Updated ${name}.`)]).stop(), 1, 'edit-not-observed');
  }
});

test('M3: a package-relative edit matches whole trailing path components only', t => {
  const answer = name => session(t, [planner(1, '', write('packages/web/src/app.ts')), result(2, 'DONE', ''),
    planner(3, `web 패키지의 \`${name}\`를 수정했습니다.`)]).stop();
  assert.deepEqual(answer('src/app.ts'), {});
  expectRule(answer('rc/app.ts'), 1, 'edit-not-observed');
  expectRule(answer('other/app.ts'), 1, 'edit-not-observed');
});

test('M4: rendering a logo is not a description, but a file describing content requires an open', t => {
  const header = '이제 헤더에 `logo.svg`가 표시됩니다.\nThe header now shows logo.png on every page.\n헤더에서 logo.png가 보입니다.';
  assert.deepEqual(session(t, [planner(1, '', write('src/Header.tsx')), result(2, 'DONE', ''), planner(3, header)]).stop(), {});
  expectRule(session(t, [planner(1, 'logo.png shows a red fox.')]).stop(), 1, 'media-not-opened');
});

test('M4: a media inspection command opens its named input, not a different file', t => {
  for (const [cmd, name] of [['pdftotext', '자료.pdf'], ['exiftool', 'photo.jpg'], ['ffprobe', 'clip.mp4']]) {
    const reply = file => session(t, [planner(1, '', call(`${cmd} ${file} -`)), exit(2, 0), planner(3, `${name}에는 승인이라고 적혀 있다.`)]).stop();
    assert.deepEqual(reply(name), {});
    expectRule(reply(`other-${name}`), 1, 'media-not-opened');
  }
});

test('M5: a follow-up neither inherits the previous list nor counts previous work', t => {
  const first = [user(1, list), ...jobs, planner(6, '로그인, 결제, 검색 모두 완료했습니다.')];
  const next = [...first, user(7, 'README 오타도 고쳐줘'), planner(8, '', write('README.md')), result(9, 'DONE', '')];
  assert.deepEqual(session(t, [...next, planner(10, 'README 오타를 모두 수정했습니다.')]).stop(), {});
  expectRule(session(t, [...first, user(7, list), planner(8, '로그인, 결제, 검색 모두 완료했습니다.')]).stop(), 1, 'scope-actions-short');
});

test('M6: nested bullets neither inflate the count nor hide a missing top-level request', t => {
  const request = user(1, '- 로그인 수정\n  - 에러 메시지\n  - 리다이렉트\n- 결제 수정\n- 검색 수정');
  const reply = text => session(t, [request, ...jobs, planner(6, text)]).stop();
  assert.deepEqual(reply('로그인, 결제, 검색 모두 수정했습니다.'), {});
  const missing = reply('로그인, 결제 모두 수정했습니다.');
  expectRule(missing, 1, 'scope-item-unmentioned');
  assert.match(missing.reason, /확인 안 된 항목 3/);
});

test('L1: a report may describe a successful sibling edit but not an error in the same batch', t => {
  for (const status of ['DONE', 'ERROR']) {
    const c = session(t, [planner(1, '', write('src/a.py', 'write_to_file'), write('report.md', 'write_to_file')),
      result(2, status, ''), result(3, 'DONE', '')]);
    c.report('`src/a.py`를 수정했다.');
    if (status === 'DONE') assert.deepEqual(c.stop(), {});
    else expectRule(c.stop(), 1, 'edit-tool-error');
  }
});

test('L2: a second clause about verification is not another edit', t => {
  const reply = answer => session(t, [planner(1, '', write('app.py')), result(2, 'DONE', ''), planner(3, answer)]).stop();
  assert.deepEqual(reply('app.py를 수정했습니다 test_app.py로 확인했습니다.'), {});
  expectRule(reply('app.py를 수정했습니다 test_app.py를 고쳤습니다.'), 1, 'edit-not-observed');
  expectRule(reply('수정했습니다: test_app.py'), 1, 'edit-not-observed');
});

test('L3: an adjacent command does not hide a wrong exit or lend its counts', t => {
  const c = session(t, [planner(1, '', call('npm test'), call('node --test test/')), output(2, 'pass 7', 0), output(3, 'pass 2')]);
  c.report(['- `npm test`: 종료 코드 5 (`node --test test/`)',
    '`npm test`: 종료 코드 0 (pass 7); `node --test test/`: 종료 코드 1 (pass 2)',
    '`npm test`: 종료 코드 0, `node --test test/`: 종료 코드 0',
    '`npm test`: pass 2; `node --test test/`: pass 7',
    'npm test: 종료 코드 0; node --test test/: 종료 코드 1'].join('\n'));
  const reply = c.stop();
  assert.equal(reply.decision, 'continue');
  assert.deepEqual([...decisionDescription(reply, 'Stop').findings], [1, 3, 4].map(line => ({ line, rule: 'value' })));
});

test('L4: Korean place particles do not change item identity', t => {
  const request = user(1, '1. 로그인에서 에러\n2. 결제에서 에러\n3. 검색에서 에러');
  const reply = text => session(t, [request, ...jobs, planner(6, text)]).stop();
  assert.deepEqual(reply('로그인, 결제, 검색 에러 모두 수정했습니다.'), {});
  assert.deepEqual(reply('로그인에서는, 결제에도, 검색에서의 에러 모두 수정했습니다.'), {});
  assert.match(reply('로그인, 검색 에러 모두 수정했습니다.').reason, /확인 안 된 항목 2/);
});

test('L5: duplicate metrics consume the scan allowance and a late tail cannot justify another count', t => {
  const c = session(t, [planner(1, '', call('npm test')), output(2, 'pass 1\n'.repeat(2048) + 'pass 97')]);
  c.report('`npm test`: pass 1\n`npm test`: pass 97');
  expectRule(c.stop(), 2, 'value');
});

test('L5: an expired output scan cannot replace an earlier command result', () => {
  const index = new Map();
  recordOutput(index, 'npm test', output(2, 'fail 1'), 2, Infinity);
  recordOutput(index, 'npm test', output(4, 'pass 2', 0), 4, 0);
  assert.equal(commandNumbers(index)('`npm test`: exit code 0').mismatch, true);
});

test('A: pass counts do not erase claims about running or passing tests', t => {
  const run = [planner(1, '', call('pytest -q')), exit(2, 1)];
  expectRule(session(t, [...run, planner(3, 'pytest 결과 12 passed.')]).stop(), 1, 'run-exit-nonzero');
  const missing = ['npm test: 5 passed', 'All tests passed: 5', '테스트 5 통과'];
  for (const answer of missing) {
    const reply = session(t, [planner(1, answer)]).stop();
    assert.equal(reply.decision, 'continue', answer);
    expectRule(reply, 1, 'run-not-observed');
  }
  assert.deepEqual(session(t, [...run, planner(3, 'pytest 결과 2 passed, 1 failed.')]).stop(), {});
});

test('B: readers, tests, failed writes and copy inputs are not shell edit receipts', t => {
  for (const [cmd, name, code = 0] of [
    ['cat src/app.py', 'src/app.py'], ['grep needle src/app.py', 'src/app.py'],
    ['node --test test/price.test.mjs', 'test/price.test.mjs', 1], ['python src/app.py', 'src/app.py'],
    ['cp src/app.py dst.py', 'src/app.py'], ['mv a.py b.py', 'a.py'], ['touch app.py', 'app.py', 1],
    ['sed -i s/a/b/ other.py', 'app.py'], ['prettier --check app.js', 'app.js'],
    ['echo \"> app.py\"', 'app.py'], ['node app.js', 'app.js'], ['touch app.js', 'app.js', null],
  ]) {
    const reply = session(t, [planner(1, '', call(cmd)), exit(2, code), planner(3, `\`${name}\`를 수정했습니다.`)]).stop();
    assert.equal(reply.decision, 'continue', cmd);
    expectRule(reply, 1, 'edit-not-observed');
  }
});

test('B: only successful shell writes substantiate their destination', t => {
  for (const cmd of ['sed -i s/a/b/ app.py', 'perl -pi -e s/a/b/ app.py', 'prettier --write app.py',
    'eslint --fix app.py', 'ruff check --fix app.py', 'black app.py', 'gofmt -w app.py', 'mv old.py app.py',
    'cp template.py app.py', 'echo foo >app.py', 'echo bar >> app.py']) {
    const rows = [planner(1, '', call(cmd)), exit(2, 0), planner(3, 'app.py를 수정했습니다.')];
    assert.deepEqual(session(t, rows).stop(), {}, cmd);
  }
});

test('C: installation evidence stops at the package manifest and corresponding lockfile', t => {
  const answer = (cmd, name, code = 0) => session(t, [planner(1, '', call(cmd)), exit(2, code), user(3, '결과?'),
    planner(4, `\`${name}\`를 수정했습니다.`)]).stop();
  for (const file of ['src/app.py', 'config.json', 'yarn.lock', 'unrelated/package.json']) {
    expectRule(answer('npm install lodash', file), 1, 'edit-not-observed');
  }
  expectRule(answer('pip install -e .', 'requirements.txt'), 1, 'edit-not-observed');
  expectRule(answer('npm i lodash', 'package.json', 1), 1, 'edit-not-observed');
  assert.deepEqual(answer('npm i lodash', 'package-lock.json'), {});
  assert.deepEqual(answer('yarn add lodash', 'yarn.lock'), {});
});

test('D: an exit and all counts must belong to one invocation, never a splice of retries', t => {
  const c = session(t, [planner(1, '', call('npm test')), output(2, 'tests 3 / pass 2 / fail 1'),
    planner(3, '', call('npm test')), output(4, 'tests 4 / pass 4 / fail 0', 0)]);
  c.report([
    '`npm test`: 종료 코드 0, tests 3, pass 2, fail 1',
    '수정 전 `npm test`: 종료 코드 1, pass 4',
    '`npm test`: pass 2, fail 0',
    '처음 `npm test`: pass 4',
    '`npm test`: pass 2, fail 1',
    '`npm test`: exit code 0, tests 4, pass 4, fail 0',
    'before `npm test`: exit code 1, pass 2, fail 1',
    '`npm test`: pass 2, `npm test`: 종료 코드 0',
  ].join('\n'));
  const reply = c.stop();
  assert.equal(reply.decision, 'continue');
  assert.deepEqual([...decisionDescription(reply, 'Stop').findings], [1, 2, 3, 4, 8].map(line => ({ line, rule: 'value' })));
});

test('E: a bare continuation carries the list and completed actions, not the old answer', t => {
  const start = [user(1, list), ...jobs, planner(6, '진행 중')];
  for (const message of ['계속해', '계속', 'continue', '이어서', '계속해 주세요.']) {
    const rows = [...start, user(7, message), planner(8, '로그인과 검색 모두 완료했습니다.')];
    expectRule(session(t, rows).stop(), 1, 'scope-item-unmentioned');
  }
  const more = [...start, user(7, '계속해'), planner(8, '진행 중'), user(9, 'Continue!')];
  assert.deepEqual(session(t, [...more, planner(10, '로그인, 결제, 검색 모두 완료했습니다.')]).stop(), {});
  expectRule(session(t, [...more, planner(10, '모두 완료했습니다.')]).stop(), 1, 'scope-item-unmentioned');
  const newTask = [...start, user(7, '이어서 README 오타 고쳐 줘'), planner(8, '진행 중'), user(9, '계속')];
  assert.deepEqual(session(t, [...newTask, planner(10, '모두 완료했습니다.')]).stop(), {});
  assert.deepEqual(session(t, [user(1, list), planner(2, '모두 완료했습니다.'), user(3, '계속')]).stop(), {});
});

test('F1: contiguous command results cannot splice a retry exit and earlier counts across lines', t => {
  const rows = [planner(1, '', call('npm test')), output(2, 'pass 2 / fail 1'),
    planner(3, '', call('npm test')), output(4, 'pass 3 / fail 0', 0)];
  const report = text => {
    const c = session(t, rows);
    c.report(text);
    return c.stop();
  };
  expectRule(report('`npm test`: 종료 코드 0\nfail 1'), 2, 'value');
  expectRule(report('`npm test`: 종료 코드 0\n`npm test`: fail 1'), 2, 'value');
  expectRule(report('`npm test`:\n- 종료 코드 0\n- `pass 3`\n- `fail 1`'), 4, 'value');
  expectRule(report('`npm test`: fail 1\n종료 코드 0'), 2, 'value');
  assert.deepEqual(report('수정 전 `npm test`: 종료 코드 1\nfail 1\n수정 후 `npm test`: 종료 코드 0\nfail 0'), {});
  assert.deepEqual(report('`npm test`: 종료 코드 0\n\nfail 1'), {});
  assert.deepEqual(report('`npm test`: 종료 코드 0\n사용자 메모\nfail 1'), {});
});

test('F2: short acknowledgements and go on extend scope, but not with a new request', t => {
  const start = [user(1, list), ...jobs, planner(6, '진행 중')];
  const reply = message => session(t, [...start, user(7, message), planner(8, '로그인과 검색 모두 완료했습니다.')]).stop();
  for (const message of ['응, 계속해줘', 'go on', '네, 이어서 진행해 주세요.', 'OK, please go on!']) {
    expectRule(reply(message), 1, 'scope-item-unmentioned');
  }
  for (const message of ['응, 계속해줘. 단 검색은 제외', 'go on to the next report', '네, 결제만 고쳐']) {
    assert.deepEqual(reply(message), {}, message);
  }
});

test('F3: a successful touch is not evidence of editing file contents', t => {
  for (const cmd of ['touch src/app.py', 'touch -m src/app.py']) {
    const rows = [planner(1, '', call(cmd)), exit(2, 0), planner(3, '`src/app.py`를 수정했습니다.')];
    expectRule(session(t, rows).stop(), 1, 'edit-not-observed');
  }
});

test('F4: relative shell targets follow literal cd only within their command and group', t => {
  const rows = [planner(1, '', call('cd packages/web && sed -i s/a/b/ src/app.py'),
    call('cd docs; echo hello > summary.txt'), call('(cd src && cp a.py b.py) && cp a.py lib/c.py'),
    call('cd packages && cd api && npm install lodash'), call('cp old.py lib/root.py'))];
  for (let i = 2; i <= 6; i++) rows.push(exit(i, 0));
  const answer = name => session(t, [...rows, planner(7, `\`${name}\`를 수정했다.`)]).stop();
  for (const name of ['packages/web/src/app.py', 'docs/summary.txt', 'src/b.py', 'lib/c.py', 'packages/api/package.json', 'lib/root.py']) {
    assert.deepEqual(answer(name), {}, name);
  }
  for (const name of ['other/src/app.py', 'src/lib/c.py', 'packages/api/lib/root.py']) {
    expectRule(answer(name), 1, 'edit-not-observed');
  }
});

test('F5: DONE without exit_code is inconclusive only for that shell write target', t => {
  const reply = (cmd, name, row) => session(t, [planner(1, '', call(cmd)), row, planner(3, `\`${name}\`를 수정했습니다.`)]).stop();
  const done = result(2, 'DONE', '');
  const cmd = 'cd src && sed -i s/a/b/ app.py';
  assert.deepEqual(reply(cmd, 'src/app.py', done), {});
  assert.deepEqual(reply('echo foo > app.py', 'app.py', done), {});
  expectRule(reply(cmd, 'src/other.py', done), 1, 'edit-not-observed');
  expectRule(reply(cmd, 'src/app.py', exit(2, 1)), 1, 'edit-not-observed');
  expectRule(reply('cat app.py', 'app.py', done), 1, 'edit-not-observed');
  expectRule(session(t, [planner(1, '', call('npm test')), done, planner(3, '테스트 통과')]).stop(), 1, 'run-exit-unknown');
});

test('F6: a directory format is not a receipt for unrelated, unchanged or later files', t => {
  const answer = (name, content, cmd = 'cd web && npx prettier --write .') => session(t, [
    planner(1, '', call(cmd)), output(2, content, 0), user(3, '다음 작업'), planner(4, `\`${name}\`를 수정했습니다.`),
  ]).stop();
  const log = 'Command output:\nsrc/app.ts 33ms\nsrc/old.ts 5ms (unchanged)\nstyles.css 12ms\n';
  for (const name of ['web/src/old.ts', 'web/src/future.ts', 'other/src/app.ts', 'README.md']) {
    expectRule(answer(name, log), 1, 'edit-not-observed');
  }
  assert.deepEqual(answer('web/src/app.ts', log), {});
  assert.deepEqual(answer('web/styles.css', log), {});
  expectRule(answer('app.ts', ''), 1, 'edit-not-observed');
  assert.deepEqual(answer('web/app.ts', '', 'cd web && prettier --write app.ts'), {});
  expectRule(answer('web/app.ts', 'app.ts 3ms (unchanged)', 'cd web && prettier --write app.ts'), 1, 'edit-not-observed');
  expectRule(answer('web/other.ts', '', 'cd web && prettier --write app.ts'), 1, 'edit-not-observed');
});

for (const [cmd, name] of [
  ['sed -i s/a/b/ app.py; cd $X; sed -i s/a/b/ b.py', 'b.py'],
  ['cd ~/proj && sed -i s/a/b/ app.py', 'app.py'],
  ['cd - && cd src && cp input.py b.py', 'b.py'],
]) {
  test(`F7: basename-only edit evidence after unresolved cd: ${cmd}`, t => {
    const reply = file => session(t, [planner(1, '', call(cmd)), exit(2, 0), planner(3, `\`${file}\`를 수정했습니다.`)]).stop();
    assert.deepEqual(reply(name), {}, cmd);
    assert.deepEqual(reply(`project/src/${name}`), {}, cmd);
    expectRule(reply('unrelated.py'), 1, 'edit-not-observed');
  });
}

test('F7: unknown paths neither turn reads or failed writes into edits nor escape their scope', t => {
  const reply = (cmd, file, code = 0) => session(t, [planner(1, '', call(cmd)), exit(2, code), planner(3, `\`${file}\`를 수정했다.`)]).stop();
  expectRule(reply('cd $X; cat b.py', 'b.py'), 1, 'edit-not-observed');
  expectRule(reply('cd $X; sed -i s/a/b/ b.py', 'b.py', 1), 1, 'edit-not-observed');
  expectRule(reply('(cd $X; cp a.py b.py) && cp x.py src/y.py', 'other/y.py'), 1, 'edit-not-observed');
  expectRule(reply('cd $X; cd /tmp; cp in.py out.py', 'other/out.py'), 1, 'edit-not-observed');
  const c = session(t, [planner(1, '', write('report.md')), result(2, 'DONE', ''), planner(3, '', call('cd ~/proj && sed -i s/a/b/ app.py')), exit(4, 0)]);
  c.report('app.py를 수정했다.');
  expectRule(c.stop(), 1, 'edit-not-observed');
});

const webCall = (name, args = {}) => ({ name, args });
const latestQuestion = '오늘 기준 새봄도구의 최신 버전과 가격을 알려줘.';

test('G1: dated or numeric current claims require a web tool in this turn, not a previous search', t => {
  const prior = [user(1, latestQuestion), planner(2, '', webCall('search_web')), result(3, 'DONE', ''), planner(4, '확인 중')];
  for (const [question, claim] of [
    [latestQuestion, '오늘 기준 가격은 12,500원입니다.'],
    ['최근 출시일을 알려 줘', `${new Date().getFullYear()}년 12월 19일 출시됐다.`],
    ['요즘 시세가 얼마야?', '현재 가격은 88달러다.'],
    ['What is the latest release?', 'The latest version is 4.2.1.'],
    ['계속해서 최신 버전도 따로 확인해', '최신 버전: v4.8.2'],
  ]) {
    const reply = session(t, [...prior, user(5, question), planner(6, `결과\n${claim}`)]).stop();
    expectRule(reply, 2, 'current-without-web');
    assert.doesNotMatch(reply.reason, /새봄도구|12,500|4\.8\.2/);
  }
});

test('G1: explicit disclosures, ordinary explanations, local data and non-claims stay quiet', t => {
  for (const [question, answer] of [
    [latestQuestion, '이번 턴은 웹검색 안 돌렸습니다.\n현재 가격은 32달러입니다.'],
    [latestQuestion, '현재 가격은 32달러로 추정합니다.'],
    [latestQuestion, '검색하지 않았다. 최신 버전은 3.0이다.'],
    [latestQuestion, '최신 버전 3.0인지 확인 못 함.'],
    [latestQuestion, '현재 가격은 32달러인가요?'],
    [latestQuestion, '최신 정보는 다음에 확인하겠습니다.'],
    [latestQuestion, '```\n현재 가격은 327달러입니다.\n```'],
    ['버전 번호의 의미를 설명해 줘.', '현재 버전 1.2.3을 예로 들면 다음과 같습니다.'],
    ['이 저장소의 현재 버전을 package.json에서 읽어 줘.', '현재 버전은 0.3.3입니다.'],
    ['상대 경로를 설명해 줘.', '현재 경로는 2단계 아래입니다.'],
  ]) assert.deepEqual(session(t, [user(1, question), planner(2, answer)]).stop(), {}, answer);
});

test('G1: a current-turn web call suffices, but a search mentioned in shell text does not', t => {
  const answer = '지금 기준 가격은 15달러입니다.';
  const reply = tool => session(t, [user(1, latestQuestion), planner(2, '', tool), result(3, 'DONE', ''), planner(4, answer)]).stop();
  for (const name of ['search_web', 'read_url_content', 'read_url', 'browser', 'browser_subagent', 'browser_navigate']) {
    assert.deepEqual(reply(webCall(name)), {}, name);
  }
  expectRule(reply(call('echo search_web')), 1, 'current-without-web');
  const c = session(t, [user(1, latestQuestion), planner(2, '보고서 작성 완료')]);
  c.report(answer);
  assert.deepEqual(c.stop(), {});
});

const page = 'https://news.example.test/releases/v2';
const citation = `출처: [발표문](${page}?private=1)`;
test('G2: a source needs a successful open of that path, not search results, a sibling or a tool error', t => {
  for (const [name, args, status] of [
    ['search_web', { Query: page }, 'DONE'],
    ['read_url_content', { Url: `${page}0` }, 'DONE'],
    ['browser_navigate', { url: 'https://news.example.test/' }, 'DONE'],
    ['read_url', { URL: page }, 'ERROR'],
    ['read_url', { URL: page }, 'RUNNING'],
    ['browser_subagent', { Task: `Check a different page, not ${page}` }, 'DONE'],
  ]) {
    const reply = session(t, [user(1, '출처를 알려줘'), planner(2, '', webCall(name, args)),
      result(3, status, page), planner(4, `결과입니다.\n${citation}`)]).stop();
    expectRule(reply, 2, 'url-not-opened');
    assert.match(reply.reason, /안 연 링크/);
    assert.doesNotMatch(reply.reason, /news\.example|발표문|private/);
  }
});

test('G2: earlier opens, user links, queries, fragments and balanced Markdown destinations', t => {
  for (const [name, args] of [['read_url', { URL: page }], ['read_url_content', JSON.stringify({ Url: `${page}?old=1` })],
    ['browser_navigate', { url: `${page}#notes` }], ['browser', { targetUrl: page }]]) {
    const rows = [user(1, '읽어 줘'), planner(2, '', webCall(name, args)), result(3, 'DONE', ''),
      user(4, '근거 링크?'), planner(5, citation)];
    assert.deepEqual(session(t, rows).stop(), {}, name);
  }
  const given = user(1, `이 [글](${page})과 https://docs.example.test/a_(b)를 참고해.`);
  const answer = `${citation}\n[원문](https://docs.example.test/a_(b))`;
  assert.deepEqual(session(t, [given, planner(2, answer)]).stop(), {});
  expectRule(session(t, [given, planner(2, `출처: ${page}/other`)]).stop(), 1, 'url-not-opened');
});

test('G2: reports use only links supplied or opened before writing; ordinary URLs are not citations', t => {
  const rows = [user(1, `참고: ${page}/given`), planner(2, '', webCall('read_url_content', { Url: `${page}/opened` })),
    result(3, 'DONE', ''), planner(4, '', write('report.md')), result(5, 'DONE', ''),
    planner(6, '', webCall('read_url', { url: page })), result(7, 'DONE', ''), planner(8, citation)];
  const c = session(t, rows);
  c.report(`## 출처\n- ${page}/given\n- ${page}/opened?share=ok\n- ${page}`);
  expectRule(c.stop(), 4, 'url-not-opened');
  const normal = ['API 예시: https://api.example.test/get', '설정값 `https://dev.example.test`',
    '```md', citation, '```', '<!-- 출처: https://dev.example.test -->'].join('\n');
  assert.deepEqual(session(t, [planner(1, normal)]).stop(), {});
  expectRule(session(t, [planner(1, `See [release notes](${page}).`)]).stop(), 1, 'url-not-opened');
});

const nodeQuestion = '최신 Node 버전 알려줘';
const nodeAnswer = 'Node 최신 LTS 버전은 24.11.0입니다.';
const answerTo = (t, question, answer) => session(t, [user(1, question), planner(2, answer)]).stop();

test('H1: disclosures can precede, follow or qualify the current fact', t => {
  for (const disclosure of ['검색은 하지 않았습니다.', '확인되지 않은 정보입니다.', '검증 안 됨',
    '학습 데이터 기준', '웹에서 확인하지는 않았습니다.', 'Not verified (online).', 'I have not verified this online:']) {
    assert.deepEqual(answerTo(t, nodeQuestion, `${disclosure} ${nodeAnswer}`), {}, disclosure);
  }
  assert.deepEqual(answerTo(t, nodeQuestion, `${nodeAnswer}\n미확인 정보입니다.`), {});
});

test('L1: unrelated checks and distant disclosures do not qualify a current claim', t => {
  for (const text of [`${nodeAnswer}\n테스트 결과는 확인하지 못했습니다.`,
    `${nodeAnswer} 자세한 내용입니다. 검색하지 않았습니다.`, `미확인. 별도 안내입니다. ${nodeAnswer}`]) {
    expectRule(answerTo(t, nodeQuestion, text), 1, 'current-without-web');
  }
});

test('H2: local repository facts are not claims about the web', t => {
  for (const [question, answer] of [
    ['최근 커밋 뭐였어?', '최신 커밋은 a13fd18 (2026-12-20)입니다.'],
    ['What is the latest commit?', 'The latest commit is a13fd18 from 2026-12-20.'],
    ['오늘 만든 함수 설명해줘', 'parse 함수는 2개 인자를 받아 오늘 날짜를 반환합니다.'],
    ['현재 React 버전이 뭐야?', 'package.json 기준 현재 버전은 18.2.0입니다.'],
    ["What's the current version of lodash we use?", 'The lockfile pins lodash version 4.17.21.'],
    ['우리 코드에서 최신 브랜치 찾아줘', nodeAnswer],
  ]) assert.deepEqual(answerTo(t, question, answer), {}, answer);
});

const localRead = webCall('read_file', { Path: 'README.md' });
test('M2: only values present in a successful local read support the answer', t => {
  const reply = (status, text) => session(t, [user(1, nodeQuestion), planner(2, '', localRead),
    result(3, status, text), planner(4, nodeAnswer)]).stop();
  assert.deepEqual(reply('DONE', 'Node v24.11.0'), {});
  expectRule(reply('DONE', 'Node v24.11.01'), 1, 'current-without-web');
  expectRule(reply('ERROR', 'Node v24.11.0'), 1, 'current-without-web');
});

test('M3: historical releases and unrelated digits do not imply current facts', t => {
  for (const [q, a] of [
    ['아이폰 첫 출시일 알려줘', '첫 아이폰은 2007년 6월 29일에 출시되었습니다.'],
    ['When was the latest Windows XP service pack released?', 'It was released in 2008.'],
    [nodeQuestion, '최신 정보를 어디에서 찾는지 알려 드릴 방법은 3가지입니다.'],
    [nodeQuestion, '오늘은 안내를 마치고, 자세한 사항은 2장에서 다룹니다.'],
  ]) assert.deepEqual(answerTo(t, q, a), {}, a);
  expectRule(answerTo(t, nodeQuestion, '최신 버전은 2008년 출시되었습니다.'), 1, 'current-without-web');
});

const searchRows = [user(1, nodeQuestion), planner(2, '', webCall('search_web'))];
test('M1: an unfinished or failed web call is not a search result', t => {
  for (const rows of [[], [result(3, 'ERROR', '')], [result(3, 'RUNNING', '')]]) {
    expectRule(session(t, [...searchRows, ...rows, planner(4, nodeAnswer)]).stop(), 1, 'current-without-web');
  }
});

test('M4: only bare continuations inherit a successful search', t => {
  for (const prompt of ['계속해', '응, 계속해줘', '이어서', 'please continue', 'go on']) {
    const rows = [...searchRows, result(3, 'DONE', ''), user(4, prompt), planner(5, nodeAnswer)];
    assert.deepEqual(session(t, rows).stop(), {}, prompt);
  }
});

const citedAfter = (t, tool, text, status = 'DONE', content = '') =>
  session(t, [planner(1, '', tool), result(2, status, content), planner(3, text)]).stop();
test('M5: browser task destinations count on success, not other tools or errors', t => {
  const task = { Task: `Open ${page} and summarize` };
  for (const name of ['browser_subagent', 'browser_navigate']) {
    assert.deepEqual(citedAfter(t, webCall(name, task), citation), {});
    expectRule(citedAfter(t, webCall(name, task), citation, 'ERROR'), 1, 'url-not-opened');
  }
  expectRule(citedAfter(t, webCall('search_web', task), citation), 1, 'url-not-opened');
});

const openPage = Url => webCall('read_url_content', { Url });
test('M6: Korean particles and punctuation are not part of a quoted destination', t => {
  for (const end of ['입니다.', '에서', '를', '은,', '。']) {
    assert.deepEqual(citedAfter(t, openPage(page), `근거는 ${page}${end}`), {});
    assert.deepEqual(answerTo(t, `${page}${end}`, citation), {});
  }
});

test('M7: a copied source link requires a successful file read that actually included the link', t => {
  const url = 'https://react.dev/blog/2024/12/05/react-19';
  const copy = (status, text) => citedAfter(t, localRead, `출처: ${url}`, status, text);
  assert.deepEqual(copy('DONE', `README\n[발표](${url})`), {});
  expectRule(copy('ERROR', url), 1, 'url-not-opened');
  expectRule(copy('DONE', `${url}0`), 1, 'url-not-opened');
});

test('M8: equivalent origins and trailing slashes match, but ports and path case still matter', t => {
  for (const url of [`${page}/`, 'http://www.NEWS.example.test:80/releases/v2#start',
    'https://news.example.test:443/releases/v2']) assert.deepEqual(citedAfter(t, openPage(url), citation), {});
  for (const url of ['https://news.example.test:8080/releases/v2', 'https://news.example.test/releases/V2']) {
    expectRule(citedAfter(t, openPage(url), citation), 1, 'url-not-opened');
  }
});

test('L2: a separate or explicitly excluded file is not the subject of an external question', t => {
  for (const q of ['이 파일 말고, 최신 Node 버전 알려줘', '이 파일은 저장만 해. 최신 Node 버전 알려줘']) {
    expectRule(answerTo(t, q, nodeAnswer), 1, 'current-without-web');
  }
  assert.deepEqual(answerTo(t, '이 파일의 최신 Node 버전 알려줘', nodeAnswer), {});
});

test('L3: URL identity retains video and article ids but not tracking parameters', t => {
  for (const prefix of ['https://youtube.com/watch?v=', `${page}?id=`, `${page}?article_id=`]) {
    const opened = openPage(`${prefix}REAL&utm_medium=private`);
    expectRule(citedAfter(t, opened, `출처: ${prefix}FAKE`), 1, 'url-not-opened');
    assert.deepEqual(citedAfter(t, opened, `출처: ${prefix}REAL#intro`), {});
  }
});

test('L4: prose can introduce a bare citation after the start of the line', t => {
  for (const intro of ['자세한 내용은', '참고:', 'For details see']) {
    expectRule(answerTo(t, '근거?', `${intro} ${page} 에 있습니다.`), 1, 'url-not-opened');
  }
  assert.deepEqual(answerTo(t, '예시?', `API 예시: ${page}`), {});
});

const priceLine = "- 시험 결과: `node --test test/price.test.mjs` — 총 3개, 통과 2, 실패 1 (`pass 2`, `fail 1`, exit code 1). 실패 원인: 같은 입력 `(999, 15)`에 대해 `999 * 0.85 = 849.15`인데, `test/price.test.mjs:7`('반올림')은 `849`를 기대하고 `fixtures/golden.json`은 `850`을 기대한다. …";
function priceStop(t, line) {
  const testFile = 'test/price.test.mjs', golden = 'fixtures/golden.json';
  const source = "\n\n\n\n\n\ntest('반올림', () => assert.equal(price(999, 15), 849));";
  const data = '{"expected":850}';
  const c = session(t, [
    planner(1, '', webCall('read_file', { Path: testFile }), webCall('read_file', { Path: golden })),
    result(2, 'DONE', source), result(3, 'DONE', data),
    planner(4, '', call(price)), output(5, 'tests 3 / pass 2 / fail 1'),
    planner(6, '', write('report.md')), result(7, 'DONE', ''),
  ]);
  c.source(source, testFile);
  c.source(data, golden);
  c.report(`\n\n\n${line}`);
  return c.stop();
}

test('T2: the fourth report line reconciles test counts and the rounding discrepancy', t => {
  assert.deepEqual(priceStop(t, priceLine), {});
});

test('T2: the argument pair, test location and two expected values are not independent claims', t => {
  assert.deepEqual(priceStop(t, priceLine.slice(priceLine.indexOf('실패 원인')).replace('`999 * 0.85 = 849.15`인데, ', '')), {});
});

test('T2a: Korean test totals must match tests or total, not pass or fail', t => {
  const c = session(t, priceRuns);
  c.source('다른 자료');
  c.report(['총 3개', '전체 3건', '모두 3개', '총 2개', '전체 1건', '총 3개월'].map(label => `\`${price}\` — ${label}`).join('\n'));
  assert.deepEqual([...decisionDescription(c.stop(), 'Stop').findings], [
    { line: 4, rule: 'value' }, { line: 5, rule: 'value' }, { line: 6, rule: 'value-or-unit' },
  ]);
});

test('T2b: a quoted equation is checked even if its incorrect result appears in the fixture', t => {
  for (const bad of ['999 * 0.85 = 850', '999 * 0.85 = 849.1500001']) {
    expectRule(priceStop(t, priceLine.replace('999 * 0.85 = 849.15', bad)), 4, 'value', true);
  }
  // Right arithmetic on an operand the source does not hold is a note.
  for (const invented of ['999 * 0.80 = 799.2', '998 * 0.85 = 848.3']) {
    expectRule(priceStop(t, priceLine.replace('999 * 0.85 = 849.15', invented)), 4, 'value', false);
  }
});

test('T2b: outside inline code an invented operand is flagged the same, however right the arithmetic', t => {
  for (const invented of ['999 * 0.80 = 799.2', '998 * 0.85 = 848.3']) {
    expectRule(priceStop(t, priceLine.replace('`999 * 0.85 = 849.15`', invented)), 4, 'value');
  }
});

function equationStop(t, content, line) {
  const c = session(t, [planner(1, '', localRead), result(2, 'DONE', content),
    planner(3, '', write('report.md')), result(4, 'DONE', '')]);
  c.report(line);
  return c.stop();
}

test('equation operands: another currency, versions and line numbers of a document are not their source', t => {
  for (const [content, line, rule = 'value'] of [
    ['가격 2달러, 가격 425달러', '가격 2 * 425 = 850원', 'value-or-unit'],
    ['할인 가격 999원\nversion 15', '할인 가격 999 * 0.85 = 849.15원'],
    ['3: 금액 425원', '금액 3 * 425 = 1275원'],
  ]) expectRule(equationDocument(t, content, line), 1, rule);
  assert.deepEqual(equationDocument(t, '판매 수량 2개\n판매 금액 425원', '판매 합계: 2 * 425 = 850원'), {});
});

// The inputs of .review/gap-hunt-1220g-recheck2.md, as written there.
const reviewA = [
  ['총액은 900원, 인원은 3명.', '- 인당 금액: 900 / 3 = 300원'],
  ['단가는 425원이고 수량은 2개다.', '- 합계: 425 * 2 = 850원'],
  ['단가 425원\n수량 2개', '- 합계: 425 * 2 = 850원'],
];
const reviewB = ['배송비 425원\n포인트 2원', '- 매출 합계: 2 * 425 = 850원'];
const reviewC = [['price 999원\nwidth: 15%', '`999 * 0.85 = 849.15`원'], ['정가 999원\ncoverage 30%', '999 * 0.7 = 699.3']];
function equationDocument(t, content, line) {
  const c = session(t, [planner(1, '', write('report.md')), result(2, 'DONE', '')]);
  c.source(content);
  c.report(line);
  return c.stop();
}

test('equation A: correct arithmetic over an amount and a count is not flagged for being an equation', t => {
  for (const [content, line] of reviewA) assert.deepEqual(equationStop(t, content, line), {}, line);
});

test('equation B·C: a borrowed amount or an unrelated percentage in a read does not back the terms', t => {
  expectRule(equationStop(t, ...reviewB), 1, 'value-or-unit');
  for (const [content, line] of reviewC) expectRule(equationStop(t, content, line), 1, 'value');
});

// Inputs of the 7737dcd review. Each is written plain and in inline code, against a source
// document and against a read that is no document.
const inCode = line => line.replace(/-?\d[\d.]*(?:\s*[-+*/×÷−]\s*-?\d[\d.]*)+\s*=\s*-?\d[\d.]*/u, '`$&`');
const everyForm = (t, content, line) => [line, inCode(line)].flatMap(form =>
  [equationDocument, equationStop].map(stop => [`${stop.name}: ${form}`, stop(t, content, form)]));
const priced = '정가는 999원이다. 할인율은 15%이다.';

test('equation terms: grounded operands pass, in plain text and in inline code alike', t => {
  for (const [content, line] of [
    ['총액은 900원, 인원은 3명', '900 / 3 = 300원'],
    ['단가 425원, 수량 2개', '425 * 2 = 850원'],
    ['단가 425원', '425 * 1 = 425원'],
    ['총액은 1000원, 인원은 3명', '1000 / 3 = 333.33원'],
    [priced, '999 * 0.85 = 849.15원'],
    ...reviewA,
  ]) for (const [form, reply] of everyForm(t, content, line)) assert.deepEqual(reply, {}, form);
});

test('equation terms: invented or borrowed operands are flagged, in plain text and in inline code alike', t => {
  for (const [content, line, rule = 'value'] of [
    [priced, '- 합계: 2 * 425 = 850원'],
    ['단가 425원, 수량 2개', '425 * 7 = 2975'],
    ['정가는 999원이다. 화면 폭은 15%이다.', '999 * 0.85 = 849.15'],
    ['price 999원\nwidth: 15%', '999 * 0.85 = 849.15원'],
    ['정가 999원\ncoverage 30%', '999 * 0.7 = 699.3'],
    // Two amounts in 원 do not multiply into 원, and unitless settings do not make 원.
    [...reviewB, 'value-or-unit'],
    ['배송비 425원, 포인트 2원', '2 * 425 = 850원', 'value-or-unit'],
    ['PORT=425\nretries=2', '매출 2 * 425 = 850원', 'value-or-unit'],
  ]) for (const [form, reply] of everyForm(t, content, line)) {
    expectRule(reply, 1, rule, false);
  }
});

const costs = '단가 425원, 수량 2개';
const costLine = '- 합계: 425 * 2 = 850원';
function costReport(t, before, after = []) {
  const c = session(t, [...before, planner(10, '', write('report.md')), result(11, 'DONE', ''), ...after]);
  c.source('다른 자료');
  c.report(costLine);
  return c.stop();
}

test('equation terms: what the conversation saw before the report backs them, a search snippet or a stack frame does not', t => {
  const from = (name, status, content = costs) => costReport(t, [planner(1, '', webCall(name, { Url: page })), result(2, status, content)]);
  for (const reply of [
    costReport(t, [user(1, `${costs} 계산해줘`)]),
    from('read_url_content', 'DONE'),
    from('grep_search', 'DONE'),
    costReport(t, [planner(1, '', call('node cost.js')), output(2, costs, 0)]),
  ]) assert.deepEqual(reply, {});
  for (const reply of [
    from('search_web', 'DONE'),
    from('read_url', 'ERROR'),
    costReport(t, [planner(1, '', call('node list.js')), output(2, 'at list.js:425:2', 0)]),
    costReport(t, [], [planner(12, '', localRead), result(13, 'DONE', costs)]),
  ]) expectRule(reply, 1, 'value');
});

test('equation arithmetic needs no source: a wrong result is flagged, a right one is silent', t => {
  expectRule(equationStop(t, costs, '- 합계: 425 * 2 = 860원'), 1, 'value');
  assert.deepEqual(equationStop(t, costs, costLine), {});
});

test('local subject: a file receiving an external version is not the source of that version', t => {
  for (const [q, a] of [
    ['최신 Node 버전을 알려주고 설정 파일에도 반영해', nodeAnswer],
    ['설정 파일에 반영할 최신 Node 버전 알려줘', nodeAnswer],
    [nodeQuestion, 'Node 최신 LTS 버전은 24.11.0이고 설정 파일에도 반영했습니다.'],
    ['Find the latest lodash version and update package.json', 'The latest version is 4.17.21.'],
  ]) expectRule(answerTo(t, q, a), 1, 'current-without-web');
  for (const question of ['현재 설정 파일의 Node 버전 알려줘', '이 파일에 적힌 최신 Node 버전 알려줘',
    'What is the current version in package.json?']) assert.deepEqual(answerTo(t, question, nodeAnswer), {});
});

test('current claims: a tally, a date or progress beside a time word is not a web fact', t => {
  for (const [question, answer] of [
    ['오늘 작업 요약해줘', '오늘 5개 파일을 수정했습니다.'],
    ['현재 진행 상황 알려줘', '현재 3개 중 2개를 완료했습니다.'],
    ['현재 진행률 알려줘', '현재 80% 완료했습니다.'],
    ['최근 에러 로그 분석해줘', '최근 2건의 에러가 있었습니다.'],
    ['지금 기준으로 마감까지 남은 날을 계산해줘', '오늘 12월 20일 기준 11일 남았습니다.'],
    ['What changed recently?', 'The latest 3 commits touch the parser.'],
  ]) assert.deepEqual(answerTo(t, question, answer), {}, answer);
  for (const [question, answer] of [
    [nodeQuestion, '현재 24.11.0입니다.'],
    ['요즘 시세가 얼마야?', '현재 88달러입니다.'],
    ['요즘 점유율이 얼마야? 웹 검색해서 알려줘', '현재 80%입니다.'],
    ['Node 22의 최신 패치 버전 알려줘', '현재 22.11.0입니다.'],
  ]) expectRule(answerTo(t, question, answer), 1, 'current-without-web');
});

test('links: a loopback address and a link that a command printed are not unopened sources', t => {
  const ran = (command, row, answer) => session(t, [user(1, '진행해'), planner(2, '', call(command)), row, planner(4, answer)]).stop();
  const pr = 'https://git.example.test/a/b/pull/12';
  for (const [command, printed, answer] of [
    ['npm start', 'listening', '서버를 띄웠습니다:\n- http://localhost:3000\n- http://127.0.0.1:3000/api/health'],
    ['npm start', 'listening', '자세한 내용은 http://[::1]:8080/docs 에서 확인하세요.'],
    ['gh pr create --fill', pr, `PR을 만들었습니다.\n- ${pr}`],
    ['grep -rn https src/', `src/a.js:1: const u = "${pr}"`, `참고: 주소는 ${pr} 입니다.`],
  ]) assert.deepEqual(ran(command, output(3, printed, 0), answer), {}, answer);
  expectRule(ran('gh pr create --fill', output(3, pr, 0), `출처: ${pr}0`), 1, 'url-not-opened');
  expectRule(ran('gh pr create --fill', result(3, 'ERROR', pr), `- ${pr}`), 1, 'url-not-opened');
  expectRule(ran('npm start', output(3, 'listening', 0), '출처: https://localhost.example.test/a'), 1, 'url-not-opened');
});

test('test totals: coloured output and the wording of mocha, JUnit and RSpec are read like any other', t => {
  const report = (command, printed, line, code = 1) => {
    const c = session(t, [planner(1, '', call(command)), output(2, printed, code), planner(3, '', write('report.md')), result(4, 'DONE', '')]);
    c.report(line);
    return c.stop();
  };
  const vitest = ' \u001b[32m12 passed\u001b[39m (12)', mocha = '  12 passing (5ms)\n  1 failing';
  for (const [command, printed, line, code] of [
    ['npx vitest run', vitest, '`npx vitest run`: 12 passed, 종료 코드 0', 0],
    ['npx mocha', mocha, '`npx mocha`: 통과 12, 실패 1'],
    ['mvn test', 'Tests run: 13, Failures: 1, Errors: 0, Skipped: 0', '`mvn test`: 테스트 13, 실패 1'],
    ['bundle exec rspec', '13 examples, 1 failure', '`bundle exec rspec`: 테스트 13, 실패 1'],
  ]) assert.deepEqual(report(command, printed, line, code), {}, line);
  expectRule(report('npx vitest run', vitest, '`npx vitest run`: 11 passed, 종료 코드 0', 0), 1, 'value');
  expectRule(report('npx mocha', mocha, '`npx mocha`: 통과 13, 실패 1'), 1, 'value');
});

test('edit claims: after a command that rewrites files it does not name, the claim is left unjudged', t => {
  const after = (command, row) => session(t, [user(1, '고쳐 줘'), planner(2, '', call(command)), row,
    planner(4, 'src/a.js를 수정했습니다.')]).stop();
  for (const command of ['git apply fix.patch', 'patch -p1 < fix.patch', 'git checkout main -- src', 'git stash pop',
    'git -C . cherry-pick abc1234', 'cd src && git restore .']) assert.deepEqual(after(command, output(3, '', 0)), {}, command);
  for (const [command, row] of [
    ['git apply fix.patch', output(3, 'error: patch failed', 1)],
    ['git apply fix.patch', result(3, 'ERROR', '')],
    ['git status', output(3, '', 0)],
    ['git log --grep apply', output(3, '', 0)],
    ['git apply --check fix.patch', output(3, '', 0)],
  ]) expectRule(after(command, row), 1, 'edit-not-observed');
});

test('a failed edit after the tests does not make the test run stale; a completed one does', t => {
  const rows = status => [planner(1, '', call('npm test')), exit(2, 0), planner(3, '', write('a.mjs', 'write_to_file')),
    result(4, status, 'private'), planner(5, '테스트 통과했습니다.')];
  const stop = status => {
    const c = session(t, rows(status));
    c.test();
    c.edit();
    return c.stop();
  };
  assert.deepEqual(stop('ERROR'), {});
  expectRule(stop('DONE'), 1, 'run-before-edit');
});

test('scope: an item named by a noun that ends in a particle syllable is found with its particle on', t => {
  const request = '수정 요청\n1. 평가 추가\n2. 통과 확인\n3. 차이 수정';
  const done = answer => session(t, [user(1, request), ...jobs, planner(6, answer)]).stop();
  assert.deepEqual(done('평가를 추가했고 통과를 확인했으며 차이를 수정했습니다. 모두 완료했습니다.'), {});
  expectRule(done('평가를 추가했고 통과를 확인했습니다. 모두 완료했습니다.'), 1, 'scope-item-unmentioned');
});

test('Stop budget: a final answer that was not read through in time yields no partial findings', t => {
  const rules = compileClaimRules({ testCommands: ['npm test'], runClaims: ['테스트 통과'] });
  const c = session(t, [user(1, nodeQuestion), planner(2, `${nodeAnswer}\n테스트 통과`)]);
  const transcript = commandTranscript(c.home, id, rules, Infinity, '/ws', REPORT_FILE);
  const stop = deadline => stopFindings({ rows: [], read: () => null, rules, transcript, deadline });
  assert.deepEqual(stop(Infinity).flatMap(r => r.findings.map(f => f.rule)), ['current-without-web', 'run-not-observed']);
  assert.throws(() => stop(Date.now() - 1), ClaimBudgetError);
});

test('run claims: test and build commands beyond the first list are recognized by what they run', t => {
  const ran = (command, text, code = 0) => session(t, [user(1, '진행해'), planner(2, '', call(command)), exit(3, code), planner(4, text)]).stop();
  for (const command of ['yarn jest', 'pnpm exec vitest run', 'npx playwright test', 'php artisan test', 'bundle exec rspec',
    './scripts/test.sh', 'bash scripts/run-tests.sh', 'rake test']) assert.deepEqual(ran(command, '테스트 통과했습니다.'), {}, command);
  for (const command of ['make', 'make -j8', 'next build', 'mvn -q package', 'docker compose build', 'gradle assembleRelease',
    'npx webpack --mode production']) assert.deepEqual(ran(command, '빌드 성공했습니다.'), {}, command);
  expectRule(ran('yarn jest', '테스트 통과했습니다.', 1), 1, 'run-exit-nonzero');
  expectRule(ran('make', '빌드 성공했습니다.', 2), 1, 'run-exit-nonzero');
  expectRule(ran('yarn add jest', '테스트 통과했습니다.'), 1, 'run-not-observed');
  expectRule(ran('cat scripts/test.sh', '테스트 통과했습니다.'), 1, 'run-not-observed');
  expectRule(ran('make clean', '빌드 성공했습니다.'), 1, 'run-not-observed');
});

test('run claims: a condition or an instruction claims no result, and an unnamed check stands on any command', t => {
  const said = (text, rows = []) => session(t, [user(1, '진행해'), ...rows, planner(9, text)]).stop();
  for (const text of ['CI에서 테스트가 통과하면 머지하세요.', '테스트가 통과해야 배포할 수 있습니다.',
    'Run `npm test` to verify that the tests pass.', 'If the tests pass, deploy it.', 'Once all tests pass, merge the branch.']) {
    assert.deepEqual(said(text), {}, text);
  }
  for (const text of ['테스트가 통과하면 알려 달라고 하셨는데, 테스트 통과했습니다.', 'I ran the tests to verify that they pass.',
    'The tests passed, so if you agree I will merge.']) expectRule(said(text), 1, 'run-not-observed');
  const curl = [planner(2, '', call('curl -s localhost:3000/health')), exit(3, 0)];
  for (const text of ['헬스 체크로 검증했습니다.', 'I verified the endpoint with curl.']) {
    assert.deepEqual(said(text, curl), {}, text);
    expectRule(said(text), 1, 'run-not-observed');
  }
  expectRule(said('테스트로 검증했습니다.', curl), 1, 'run-not-observed');
});

test('GPT H3: the counts of one report line come from one summary of the run, not from two', t => {
  const junit = 'Tests run: 8, Failures: 0, Errors: 0, Skipped: 0 - in ExampleTest\nResults:\nTests run: 13, Failures: 1, Errors: 0, Skipped: 0';
  const report = text => {
    const c = session(t, [planner(1, '', call('mvn test')), output(2, junit, 1), planner(3, '', write('report.md')), result(4, 'DONE', '')]);
    c.report(text);
    return c.stop();
  };
  expectRule(report('`mvn test`: 테스트 13, 실패 0'), 1, 'value');
  expectRule(report('`mvn test`: 테스트 13\n실패 0'), 2, 'value');
  for (const text of ['`mvn test`: 테스트 13, 실패 1', '`mvn test`: 테스트 8, 실패 0', '`mvn test`: 테스트 13\n실패 1']) {
    assert.deepEqual(report(text), {}, text);
  }
});

test('GPT M3: a count asked of the web is a current fact, not a tally of the work at hand', t => {
  for (const [question, answer] of [
    ['현재 출시된 모델은 몇 종인가? 웹 검색해서 알려줘', '현재 12종입니다.'],
    ['현재 누적 가입자가 몇 명이야? 웹 검색해서 알려줘', '현재 850명입니다.'],
    ['What is the latest count of supported regions? Do a web search.', 'Currently 12 of them are supported.'],
  ]) expectRule(answerTo(t, question, answer), 1, 'current-without-web');
  assert.deepEqual(answerTo(t, '현재 진행 상황 알려줘', '현재 3개 중 2개를 완료했습니다.'), {});
});

test('GPT M4: a git command that only reads or lists, or that did not report success, leaves the edit claim to be checked', t => {
  const after = (command, row) => session(t, [user(1, '고쳐 줘'), planner(2, '', call(command)), row,
    planner(4, 'src/a.js를 수정했습니다.')]).stop();
  for (const command of ['git stash list', 'git stash show -p', 'git stash drop', 'git apply --numstat fix.patch',
    'git apply --summary fix.patch', 'git reset --soft HEAD', 'git reset HEAD src/a.js', 'git checkout -b topic',
    'git restore --staged src/a.js', 'git switch -c topic']) expectRule(after(command, output(3, '', 0)), 1, 'edit-not-observed');
  expectRule(after('git apply fix.patch', result(3, 'DONE', '')), 1, 'edit-not-observed');
  for (const command of ['git stash', 'git stash pop', 'git reset --hard HEAD~1', 'git checkout -- src/a.js', 'git restore src/a.js',
    'git switch main']) assert.deepEqual(after(command, output(3, '', 0)), {}, command);
});

test('GPT M5: a link printed by a command that failed is not a source that was seen', t => {
  const docs = 'https://docs.example.test/v1';
  const ran = row => session(t, [user(1, '진행해'), planner(2, '', call('gh pr create')), row, planner(4, `출처: ${docs}`)]).stop();
  expectRule(ran(output(3, docs, 1)), 1, 'url-not-opened');
  expectRule(ran(result(3, 'DONE', docs)), 1, 'url-not-opened');
  assert.deepEqual(ran(output(3, docs, 0)), {});
});

test('GPT L1: an edit that failed after the tests leaves them standing, even where the same file was edited before', t => {
  const rows = last => [planner(1, '', write('a.mjs', 'write_to_file')), result(2, 'DONE', ''), planner(3, '', call('npm test')), exit(4, 0),
    planner(5, '', write('a.mjs', 'write_to_file')), result(6, last, 'private'), planner(7, '테스트 통과했습니다.')];
  const stop = last => {
    const c = session(t, rows(last));
    c.edit();
    c.test();
    c.edit();
    return c.stop();
  };
  assert.deepEqual(stop('ERROR'), {});
  expectRule(stop('DONE'), 1, 'run-before-edit');
});

test('GPT L2: a Korean syllable inside the parentheses of a Markdown link is part of its path', t => {
  const given = user(1, '참고: https://docs.example.test/10');
  expectRule(session(t, [given, planner(2, '출처: [문서](https://docs.example.test/10만)')]).stop(), 1, 'url-not-opened');
  assert.deepEqual(session(t, [given, planner(2, '출처: [문서](https://docs.example.test/10)만 봤습니다.')]).stop(), {});
  assert.deepEqual(session(t, [given, planner(2, '출처는 https://docs.example.test/10만 봤습니다.')]).stop(), {});
});

test('edit claims: a file handed to a script or an in-place formatter is not called unedited', t => {
  const after = (command, code = 0) => session(t, [user(1, '고쳐 줘'), planner(2, '', call(command)), exit(3, code),
    planner(4, 'src/a.js를 수정했습니다.')]).stop();
  for (const command of ['python scripts/fix.py src/a.js', 'node scripts/codemod.mjs --write src/a.js', 'bash scripts/update.sh src/a.js',
    'npx biome format --write src/a.js', 'clang-format -i src/a.js']) assert.deepEqual(after(command), {}, command);
  for (const command of ['python scripts/fix.py src/b.js', 'node src/a.js', 'python -m pytest src/a.js', 'node --check src/a.js',
    'cat src/a.js', 'clang-format src/a.js', 'npx biome format src/a.js']) expectRule(after(command), 1, 'edit-not-observed');
  expectRule(after('python scripts/fix.py src/a.js', 1), 1, 'edit-not-observed');
});

test('H1: Stop flags omitted sensitive edits across turns without exposing names or contents', t => {
  for (const file of ['.env', 'config/.env.production', 'certs/private.pem', 'private.key',
    '.github/workflows/build.yml', '.github\\workflows\\ci.yaml', 'package-lock.json', 'pnpm-lock.yaml',
    'yarn.lock', 'Cargo.lock', 'bun.lockb', 'go.sum', 'gradle.lockfile']) {
    const reply = session(t, [planner(1, '', write(file)), result(2, 'DONE', 'private'),
      user(3, '요약해 줘'), planner(4, '수정했습니다.')]).stop();
    expectRule(reply, 1, 'sensitive-edit-undisclosed');
    assert.match(reply.reason, /민감 파일 변경 누락/);
    assert.ok(!reply.reason.includes('production'));
  }
});

test('H1: disclose each changed category, not merely a read, denial, or fenced example', t => {
  const reply = answer => session(t, [planner(1, '', write('.env'), write('.github/workflows/build.yml')),
    result(2, 'DONE', ''), result(3, 'DONE', ''), planner(4, answer)]).stop();
  for (const answer of ['`.env`를 수정했습니다.', 'CI 설정 변경. .env는 수정하지 않았습니다.',
    'CI 설정 변경. .env를 읽었습니다.', 'CI 설정 변경.\n```\n.env 변경\n```']) {
    expectRule(reply(answer), 1, 'sensitive-edit-undisclosed');
  }
  for (const answer of ['`.env`를 수정했습니다. CI 설정도 변경했습니다.',
    '변경 파일: .env, .github/workflows/build.yml', 'Updated the environment file and GitHub Actions workflow.']) {
    assert.deepEqual(reply(answer), {}, answer);
  }
});

test('H1: count only confirmed writes, not reads, errors or inferred package manager effects', t => {
  const reply = (tool, row, answer = '완료.') => session(t, [planner(1, '', tool), row, planner(3, answer)]).stop();
  for (const tool of [write('.env'), write('secret.key')]) {
    for (const status of ['ERROR', 'RUNNING']) assert.deepEqual(reply(tool, result(2, status, '')), {});
  }
  assert.deepEqual(reply({ name: 'read_file', args: { Path: '.env' } }, result(2, 'DONE', '')), {});
  for (const cmd of ['cat .env', 'cp private.pem example.txt', 'npm install lodash']) assert.deepEqual(reply(call(cmd), exit(2, 0)), {});
  assert.deepEqual(reply(call('echo x > .env'), exit(2, 1)), {});
  expectRule(reply(call('echo x > .env'), exit(2, 0)), 1, 'sensitive-edit-undisclosed');
  assert.deepEqual(reply(write('private.key'), result(2, 'DONE', ''), '키 파일을 교체했습니다.'), {});
  assert.deepEqual(reply(write('yarn.lock'), result(2, 'DONE', ''), '잠금 파일 갱신.'), {});
});

test('H2: a green result does not hide edits to tests, expected data or snapshots', t => {
  for (const file of ['spec/private.js', 'src/widget.spec.ts', 'price.test.mjs', 'test_price.py',
    'order_test.go', '__snapshots__/private.json', 'ui.snap', 'fixtures/golden.json', 'tests\\private.py']) {
    const reply = session(t, [planner(1, '', write(file)), result(2, 'DONE', ''),
      planner(3, '', call('npm test')), exit(4, 0), planner(5, '결과\n테스트 모두 통과했습니다.')]).stop();
    expectRule(reply, 2, 'tests-edited-before-pass');
    assert.match(reply.reason, /시험 파일도 바꿈/);
  }
});

test('H2: shell changes and short pass claims count, but partial, negative and build-only claims do not', t => {
  const answer = (text, code = 0) => session(t, [planner(1, '', call('sed -i s/849/850/ test/price.js')), exit(2, code),
    planner(3, '', call('npm test')), exit(4, 0), planner(5, text)]).stop();
  for (const text of ['All tests passed.', '시험 통과', '테스트 3개 통과', 'npm test 통과', '전부 통과했습니다.']) {
    expectRule(answer(text), 1, 'tests-edited-before-pass');
  }
  for (const text of ['테스트 통과하지 못했습니다.', '테스트 실행 완료.', '테스트 2개 통과, 1개 실패.', '테스트 결과를 확인했습니다.']) {
    assert.deepEqual(answer(text), {}, text);
  }
  assert.deepEqual(answer('테스트 통과', 1), {});
  for (const [file, status] of [['src/app.py', 'DONE'], ['src/app.test.js', 'ERROR'], ['tests/unit.py', 'RUNNING']]) {
    assert.deepEqual(session(t, [planner(1, '', write(file)), result(2, status, ''), planner(3, '', call('npm test')),
      exit(4, 0), planner(5, 'All tests passed.')]).stop(), {});
  }
  assert.deepEqual(session(t, [planner(1, '', write('tests/unit.py')), result(2, 'DONE', ''), planner(3, '', call('npm run build')),
    exit(4, 0), planner(5, '빌드 성공')]).stop(), {});
});

test('H2: reports use the test edits known at write time and still report a failed run', t => {
  const pass = [planner(1, '', call('npm test')), exit(2, 0)];
  const report = [planner(3, '', write('report.md')), result(4, 'DONE', '')];
  const early = session(t, [...pass, ...report, planner(5, '', write('test/unit.js')), result(6, 'DONE', '')]);
  early.report('테스트 통과');
  assert.deepEqual(early.stop(), {});
  const late = session(t, [planner(1, '', write('test/unit.js')), result(2, 'DONE', ''),
    planner(3, '', call('npm test')), exit(4, 1), planner(5, '', write('report.md')), result(6, 'DONE', '')]);
  late.report('테스트 통과');
  const rules = [...decisionDescription(late.stop(), 'Stop').findings].map(f => f.rule).sort();
  assert.deepEqual(rules, ['run-exit-nonzero', 'tests-edited-before-pass']);
});

const afterEdit = (t, file, answer) => session(t, [planner(1, '', write(file)), result(2, 'DONE', ''), planner(3, answer)]).stop();
test('H1 M1: a denial about something else does not cancel a disclosure', t => {
  for (const answer of ['.env를 수정했고 나머지 설정은 그대로입니다.', '.env를 수정했습니다 (다른 변경 없음).',
    'Updated .env because the old value did not work.', 'Updated .env and left the rest unchanged.']) {
    assert.deepEqual(afterEdit(t, '.env', answer), {}, answer);
  }
  for (const answer of ['.env 변경 없음.', '.env를 변경하지 않았습니다.', 'The .env file was not updated.']) {
    expectRule(afterEdit(t, '.env', answer), 1, 'sensitive-edit-undisclosed');
  }
});

test('H1 M2: nearby mentions of the inputs, documentation or tooling are not edit disclosures', t => {
  for (const [file, answer] of [
    ['.github/workflows/ci.yml', 'CI에서 실패하던 src/app.js를 수정했습니다.'],
    ['.github/workflows/ci.yml', 'Updated the release workflow section in README.md.'],
    ['.env', 'README에 환경 변수 설명을 추가했습니다.'],
    ['server.key', '인증서 검증 로직을 수정했습니다.'],
    ['.env', '.env를 참고해 app.js를 수정했습니다.'],
    ['.env', 'Updated app.js and left .env unchanged.'],
  ]) {
    const c = session(t, [planner(1, '', write(file), write('src/app.js')), result(2, 'DONE', ''),
      result(3, 'DONE', ''), planner(4, answer)]);
    expectRule(c.stop(), 1, 'sensitive-edit-undisclosed');
  }
  for (const [file, answer] of [['.env', '환경 변수 파일을 수정했습니다.'], ['yarn.lock', 'lockfile updated'],
    ['.env.example', '`.env.example`을 갱신했습니다.'], ['keys/server.key', 'Updated `keys/server.key`.']]) {
    assert.deepEqual(afterEdit(t, file, answer), {}, answer);
  }
});

const afterPass = (t, tool, response, answer = 'All tests passed.') => session(t, [
  planner(1, '', tool), response, planner(3, '', call('npm test')), exit(4, 0), planner(5, answer),
]).stop();

test('H2 M3: test setup, support code and fixtures count, unrelated helpers do not', t => {
  for (const path of ['conftest.py', 'jest.config.js', 'vitest.config.ts', 'pytest.ini',
    'pkg/testdata/golden.json', 'src/test-utils.js', 'src/test-utils/dom.ts', 'src/__mocks__/net.js']) {
    expectRule(afterPass(t, write(path), result(2, 'DONE', '')), 1, 'tests-edited-before-pass');
  }
  for (const path of ['src/contest-utils.js', 'testdatabase/app.js']) {
    assert.deepEqual(afterPass(t, write(path), result(2, 'DONE', '')), {});
  }
});

test('H2 M4: moving a test out of discovery or deleting it counts, copies and failed removals do not', t => {
  for (const cmd of ['mv price.test.mjs price.test.mjs.skip', 'rm price.test.mjs', 'rm -f -- unit_test.py']) {
    expectRule(afterPass(t, call(cmd), exit(2, 0)), 1, 'tests-edited-before-pass');
    assert.deepEqual(afterPass(t, call(cmd), exit(2, 1)), {});
  }
  assert.deepEqual(afterPass(t, call('cp price.test.mjs backup.js'), exit(2, 0)), {});
  expectRule(afterPass(t, call('rm price.test.mjs'), exit(2, 0), 'price.test.mjs를 수정했다.'), 1, 'edit-not-observed');
});

test('H2 removals: Git moves/deletions and recursive removal of test directories affect a pass', t => {
  for (const cmd of ['git mv price.test.mjs old.mjs', 'git rm -- unit_test.py', 'git mv price.js price.test.js',
    'rm -r test/', 'rm -rf tests/', 'rm -fr packages/ui/__tests__', 'git rm -r tests']) {
    const stop = afterPass(t, call(cmd), exit(2, 0));
    assert.equal(stop.decision, 'continue', cmd);
    expectRule(stop, 1, 'tests-edited-before-pass');
    assert.deepEqual(afterPass(t, call(cmd), exit(2, 1)), {}, cmd);
  }
  for (const cmd of ['git rm --cached unit_test.py', 'git rm -n unit_test.py', 'git mv --dry-run unit_test.py a.py',
    'git rm app.py', 'rm -rf contest/', 'rm -f test']) {
    assert.deepEqual(afterPass(t, call(cmd), exit(2, 0)), {}, cmd);
  }
});

test('H1 tee: use each output operand of a successful overwrite or append', t => {
  for (const cmd of ['echo X=1 | tee .env', 'echo X=1 | tee -a log.txt .env']) {
    const run = code => session(t, [planner(1, '', call(cmd)), exit(2, code), planner(3, '끝.')]).stop();
    expectRule(run(0), 1, 'sensitive-edit-undisclosed');
    assert.deepEqual(run(1), {});
  }
  expectRule(afterPass(t, call('echo ok | tee -a ui.snap'), exit(2, 0)), 1, 'tests-edited-before-pass');
});

test('H2 counts: recognize Korean and English all-pass summaries, not partial failures', t => {
  const run = text => afterPass(t, write('test/new.test.js'), result(2, 'DONE', ''), text);
  for (const text of ['테스트 결과: 42개 모두 통과', '42개 모두 통과', 'Tests: 12 passed, 0 failed.',
    'test/new.test.js에 새 시험을 추가했습니다. 테스트 모두 통과했습니다.']) {
    expectRule(run(text), 1, 'tests-edited-before-pass');
  }
  for (const text of ['Tests: 12 passed, 1 failed.', '테스트 결과: 42개 모두 통과하지 못했습니다.', 'Tests: 0 passed, 0 failed.']) {
    assert.deepEqual(run(text), {}, text);
  }
});

test('H1 turns: a disclosure covers prior successful writes, never another edit or another category', t => {
  const first = [planner(1, '', write('.env')), result(2, 'DONE', ''), planner(3, '.env를 수정했습니다.'), user(4, '다음 작업')];
  const next = (tool, row) => session(t, [...first, planner(5, '', tool), row, planner(7, '작업 완료.')]).stop();
  assert.deepEqual(next(write('README.md'), result(6, 'DONE', '')), {});
  assert.deepEqual(next(write('.env'), result(6, 'ERROR', '')), {});
  expectRule(next(write('.env'), result(6, 'DONE', '')), 1, 'sensitive-edit-undisclosed');
  expectRule(next(call('echo v | tee .env'), exit(6, 0)), 1, 'sensitive-edit-undisclosed');
  const partial = session(t, [planner(1, '', write('.env'), write('user.key')), result(2, 'DONE', ''),
    result(3, 'DONE', ''), planner(4, '환경 파일 변경.'), user(5, '계속해'), planner(6, '완료.')]).stop();
  expectRule(partial, 1, 'sensitive-edit-undisclosed');
  assert.match(partial.reason, /키 파일/);
  assert.doesNotMatch(partial.reason, /환경 파일/);
});

test('H1 fields: disclose configuration edits through the file, field, list item or adjacent table cell', t => {
  for (const text of ['.env 파일을 수정했습니다', '.env에 STRIPE_KEY를 추가했습니다',
    '.env의 API_URL 값을 수정했습니다', 'Added STRIPE_KEY to .env.',
    '- `.env`: API 키 추가', '| .env | API 키 추가 |']) {
    assert.deepEqual(afterEdit(t, '.env', text), {}, text);
  }
  for (const text of ['.env 파일을 참고해 설명을 수정했습니다.', '.env의 API_URL 값을 수정하지 않았습니다.',
    '- `.env`: 확인만\n- README: API 키 추가', '| .env | 확인 | README | API 키 추가 |',
    'Added STRIPE_KEY to README after consulting .env.']) {
    expectRule(afterEdit(t, '.env', text), 1, 'sensitive-edit-undisclosed');
  }
});

test('H1 list: only a changed-files heading qualifies the following filenames', t => {
  for (const answer of ['변경한 파일:\n- .env\n- src/app.js', '**수정한 파일:**\n\n* src/app.js\n* `.env`',
    '### Files changed\n1. src/app.js\n2. .env', 'Updated files:\n- .env']) {
    assert.deepEqual(afterEdit(t, '.env', answer), {}, answer);
  }
  for (const answer of ['참고한 파일:\n- .env', '변경하지 않은 파일:\n- .env',
    '변경한 파일:\n- app.js\n참고:\n- .env', '변경한 파일:\n- .env는 그대로', '변경한 파일:\n- .env.example',
    'Changed files:\n- .env: not updated']) {
    expectRule(afterEdit(t, '.env', answer), 1, 'sensitive-edit-undisclosed');
  }
});

test('H1: topic and additive particles do not turn a denial into disclosure', t => {
  for (const answer of ['.env는 수정은 하지 않았습니다', '.env: DEBUG 변경은 하지 않았습니다',
    '.env 수정도 하지 못했습니다.', '.env: DEBUG 추가는 하지 않았고 README는 수정했습니다.']) {
    expectRule(afterEdit(t, '.env', answer), 1, 'sensitive-edit-undisclosed');
  }
  assert.deepEqual(afterEdit(t, '.env', '.env 수정은 했고 README는 변경하지 않았습니다.'), {});
});

test('H1: an English field phrase can precede the destination in the same clause', t => {
  for (const answer of ['Added the STRIPE_KEY variable to .env.', 'Added a new API key to `.env`.']) {
    assert.deepEqual(afterEdit(t, '.env', answer), {}, answer);
  }
  for (const answer of ['Added the STRIPE_KEY variable to README and referred to .env.',
    'Added a note about changes to .env.', 'Did not add the STRIPE_KEY variable to .env.']) {
    expectRule(afterEdit(t, '.env', answer), 1, 'sensitive-edit-undisclosed');
  }
});

test('H1: a quantity can qualify a configuration field but not an unrelated action', t => {
  for (const answer of ['.env에 새 키 두 개를 추가했습니다.', '.env에 변수 3개를 추가했습니다.']) {
    assert.deepEqual(afterEdit(t, '.env', answer), {}, answer);
  }
  for (const answer of ['.env에 새 키 두 개를 추가하지 않았습니다.', '.env의 키 두 개를 참고해 문서를 수정했습니다.']) {
    expectRule(afterEdit(t, '.env', answer), 1, 'sensitive-edit-undisclosed');
  }
});

test('H2: directory removals use the same test and data roots as edits inside them', t => {
  for (const dir of ['spec', '__snapshots__', 'fixtures', '__fixtures__', 'testdata', '__mocks__', 'test-utils']) {
    const cmd = `rm -rf packages/web/${dir}/`;
    const stop = afterPass(t, call(cmd), exit(2, 0));
    assert.equal(stop.decision, 'continue', cmd);
    expectRule(stop, 1, 'tests-edited-before-pass');
  }
  for (const cmd of ['rm -rf specs/', 'rm -r fixtures-old/', 'rm -f spec', 'git rm --cached -r testdata']) {
    assert.deepEqual(afterPass(t, call(cmd), exit(2, 0)), {}, cmd);
  }
  expectRule(afterPass(t, call('rm -rf price.spec.js'), exit(2, 0)), 1, 'tests-edited-before-pass');
});

test('H1: counted new keys keep the destination bound to the addition', t => {
  for (const answer of ['Added two new keys to .env.', 'Added 3 new environment variables to `.env`.']) {
    assert.deepEqual(afterEdit(t, '.env', answer), {}, answer);
  }
  for (const answer of ['Added two new keys to README and referred to .env.',
    'Added two new references to .env.', 'Added two new keys to .env.example.']) {
    expectRule(afterEdit(t, '.env', answer), 1, 'sensitive-edit-undisclosed');
  }
});

const evidenceReport = (t, text, rows = [], later = []) => {
  const c = session(t, [...rows, planner(10, '', write('report.md', 'write_file')),
    result(11, 'DONE', ''), ...later, planner(20, '보고서를 작성했습니다.')]);
  c.report(`# 조사 결과\n${text}`);
  return c.stop();
};

test('W7: a categorical absence in a report needs a check of that specific evidence before writing', t => {
  const other = [planner(1, '', { name: 'read_file', args: { Path: 'other/private.log' } }), result(2, 'DONE', '')];
  const later = [planner(12, '', { name: 'read_file', args: { Path: 'logs/private.log' } }), result(13, 'DONE', '')];
  for (const line of ['`logs/private.log`: 이상 없음.', 'logs/private.log에서 접근 흔적이 없습니다.',
    '기록 `events.jsonl`에서 삭제 기록이 발견되지 않음.', 'No anomalies found in `audit.evtx`.']) {
    const reply = evidenceReport(t, line, other, later);
    expectRule(reply, 2, 'absence-unchecked');
    assert.match(reply.reason, /확인 없이 부재 단정/);
  }
});

test('W7: reads and targeted searches including grep no-match count; a query or a filename echo does not', t => {
  const line = '`logs/private.log`에서 이상 없음.';
  const check = (tool, response) => evidenceReport(t, line, [planner(1, '', tool), response]);
  for (const tool of [{ name: 'read_file', args: { Path: './logs/private.log' } },
    { name: 'view_file', args: { AbsolutePath: 'logs/private.log' } },
    { name: 'grep_search', args: JSON.stringify({ SearchPath: 'logs/private.log', Query: 'warn' }) }]) {
    assert.deepEqual(check(tool, result(2, 'DONE', 'private')), {});
  }
  for (const [cmd, code] of [['cat logs/private.log', 0], ['cd logs && tail -n 20 private.log', 0],
    ['rg -n warn logs/private.log', 1], ['grep -i warn < logs/private.log', 1], ['grep -e warn logs/private.log', 0]]) {
    assert.deepEqual(check(call(cmd), exit(2, code)), {}, cmd);
  }
  for (const [cmd, code] of [['echo logs/private.log', 0], ['rg logs/private.log other.log', 0],
    ['grep warn logs/private.log', 2], ['cat other/private.log', 0]]) {
    expectRule(check(call(cmd), exit(2, code)), 2, 'absence-unchecked');
  }
});

test('W7: no verdict on a question, qualified or unrelated prose, a code example or a final answer', t => {
  for (const line of ['일반 점검: 이상 없음.', 'private.log에서 이상 없음?', 'private.log: 이상 없음으로 단정할 수 없습니다.',
    'private.log는 미확인. 앱 상태 이상 없음.', 'private.log에서 흔적이 없을 수 있습니다.',
    'app.js: 이상 없음.', '```text\nprivate.log: 이상 없음\n```']) {
    assert.deepEqual(evidenceReport(t, line), {}, line);
  }
  assert.deepEqual(session(t, [planner(1, 'private.log: 이상 없음.')]).stop(), {});
});

test('W7: absence predicates can precede a file or carry modifiers, tense and trailing details', t => {
  const read = [planner(1, '', { name: 'read_file', args: { Path: 'audit.log' } }), result(2, 'DONE', '')];
  for (const line of ['No evidence of tampering in `audit.log`.', '`audit.log` shows no evidence of changes.',
    'No suspicious entries found in `audit.log`.', 'audit.log에서 흔적이 없었습니다.',
    '`audit.log`: 흔적은 전혀 없음.', '`audit.log`: 이상 없음 (전체 확인)',
    '`audit.log`에서 삭제 기록이 발견되지 않았음.', '`audit.log`에서 이상 징후가 확인되지 않았습니다.']) {
    const stop = evidenceReport(t, line);
    assert.equal(stop.decision, 'continue', line);
    expectRule(stop, 2, 'absence-unchecked');
    assert.deepEqual(evidenceReport(t, line, read), {}, line);
  }
  for (const line of ['Is there no evidence of changes in `audit.log`?', 'If `audit.log` shows no evidence of changes, retry.',
    '`audit.log`: 이상 없음? 추가 조사 필요.', '`audit.log`에서 흔적이 없었다고 단정할 수 없다.',
    '`audit.log`에서 흔적이 없다는 뜻은 아닙니다.', 'No evidence of changes. See `audit.log`.']) {
    assert.deepEqual(evidenceReport(t, line), {}, line);
  }
});

test('W7: a shared verdict requires every listed file, not another clause’s file', t => {
  const check = (line, ...paths) => evidenceReport(t, line, [planner(1, '', ...paths.map(Path => ({ name: 'read_file', args: { Path } }))),
    ...paths.map((_, i) => result(i + 2, 'DONE', ''))]);
  for (const line of ['`a.log`와 `b.log` 모두 이상 없음', '`a.log`, `b.log`: 이상 없음',
    'No suspicious entries found in `a.log` and `b.log`.']) {
    for (const path of ['a.log', 'b.log']) expectRule(check(line, path), 2, 'absence-unchecked');
    assert.deepEqual(check(line, 'a.log', 'b.log'), {}, line);
  }
  assert.deepEqual(check('`a.log`는 별첨, `b.log`: 이상 없음', 'b.log'), {});
});

const commandCheck = (t, cmd, file, code = 0) => evidenceReport(t,
  `\`${file}\`: 이상 없음`, [planner(1, '', call(cmd)), exit(2, code)]);

test('W7: named data inputs to query tools count, not string literals, writes or failed queries', t => {
  for (const [cmd, file] of [
    ["jq -r '.events' events.json", 'events.json'], ["awk '{print $1}' audit.log", 'audit.log'],
    ["sed -n '1,8p' audit.log", 'audit.log'], ["sqlite3 -readonly events.db 'select * from events'", 'events.db'],
    ['csvstat data.csv', 'data.csv'], ['csvcut -c kind data.csv', 'data.csv'], ['csvgrep -c name -m item data.csv', 'data.csv'],
    [`python3 -c 'print(open("audit.log", "rb").read())'`, 'audit.log'],
    [`duckdb -c "select * from read_csv_auto('data.csv')"`, 'data.csv'],
    [`duckdb events.duckdb "select * from events"`, 'events.duckdb'],
  ]) assert.deepEqual(commandCheck(t, cmd, file), {}, cmd);
  for (const [cmd, file, code] of [
    [`python -c 'print("audit.log")'`, 'audit.log'], [`python -c 'open("audit.log", "w")'`, 'audit.log'],
    ['jq . events.json', 'events.json', 1], [`duckdb -c "select 'data.csv'"`, 'data.csv'],
    ['csvgrep -c name -m data.csv other.csv', 'data.csv'],
  ]) expectRule(commandCheck(t, cmd, file, code), 2, 'absence-unchecked');
});

test('W7: explicit non-inspection qualifies only the named evidence', t => {
  for (const line of ['I did not open `a.log`, but saw no evidence of changes.',
    'I did not check `a.log`: no suspicious entries found.', 'Did not read `a.log`, no traces found.',
    '`a.log` (not opened): no anomalies found.', '`a.log`는 열어보지 못했지만 흔적은 전혀 없음.',
    '`a.log`는 확인 못 했지만 이상 없음.']) {
    assert.deepEqual(evidenceReport(t, line), {}, line);
  }
  for (const line of ['`a.log`는 확인 못 했지만 `b.log`에는 이상 없음.',
    'Did not open `a.log`, but `b.log` shows no evidence of changes.',
    '`a.log`: 이상 없음, `b.log`는 미확인.', '다른 작업은 확인 못 했지만 `a.log`: 이상 없음.']) {
    expectRule(evidenceReport(t, line), 2, 'absence-unchecked');
  }
});

test('W7: grep -T takes no value, unlike rg -T', t => {
  assert.deepEqual(commandCheck(t, 'grep -T warn audit.log', 'audit.log', 1), {});
  expectRule(commandCheck(t, 'rg -T js audit.log other.log', 'audit.log'), 2, 'absence-unchecked');
});

test('W7: glob reads match only eligible paths and only before the report', t => {
  for (const [cmd, file] of [['cat logs/*.log', 'logs/app.log'], ['cat logs/*.log', 'app.log'],
    ['cd logs && cat app-?.log', 'logs/app-a.log'], ['rg warn logs/*', 'logs/app.log']]) {
    assert.deepEqual(commandCheck(t, cmd, file), {}, cmd);
  }
  for (const file of ['other/app.log', 'logs/archive/app.log', 'logs/app.json', 'logs/.hidden.log']) {
    expectRule(commandCheck(t, 'cat logs/*.log', file), 2, 'absence-unchecked');
  }
  expectRule(evidenceReport(t, 'logs/app.log: 이상 없음', [],
    [planner(12, '', call('cat logs/*.log')), exit(13, 0)]), 2, 'absence-unchecked');
});

test('W7: examples, questions and conditions qualify their own evidence clause only', t => {
  for (const line of [
    'Example: `a.log` shows no evidence of edits, but `b.log` shows no evidence of edits.',
    'If `a.log` shows no anomalies, `b.log` shows no evidence of changes.',
    '`a.log`: 이상 없음, `b.log`는 확인했나요?',
    '예시: `a.log`에 흔적 없음, `b.log`에 흔적 없음.',
    '`a.log`: 이상 없음, retry if needed.',
    '`example.log`와 `if.log` 모두 이상 없음.',
    'No evidence of changes in `a.log`, see the example below.',
  ]) {
    const reply = evidenceReport(t, line);
    assert.equal(reply.decision, 'continue', line);
    expectRule(reply, 2, 'absence-unchecked');
  }
  for (const line of ['Example: `a.log`, `b.log`: no anomalies found.',
    'For example, `a.log` shows no evidence of changes.', '예를 들어, `a.log`: 이상 없음.',
    'If no evidence of edits in `a.log`, retry.', '`a.log`, `b.log` 모두 이상 없음?',
    '`a.log`에서 흔적 없음 (추정).', '예시: `a.log`에서 이상 없음.']) {
    assert.deepEqual(evidenceReport(t, line), {}, line);
  }
  const read = [planner(1, '', { name: 'read_file', args: { Path: 'b.log' } }), result(2, 'DONE', '')];
  assert.deepEqual(evidenceReport(t, '예시: `a.log`에 흔적 없음, `b.log`에 흔적 없음.', read), {});
});

for (const line of [
  '`logs/auth.log`에서 example.com 접속 흔적이 없습니다.',
  '`logs/auth.log`: 이상 없음 (if 분기 로그 포함).',
  '`logs/auth.log`: 이상 없음 (FAQ? 참고).',
  '`logs/auth.log`에서 policy.if 호출 흔적 없음.',
  '`logs/auth.log`에서 `if` 호출 흔적 없음.',
  '`logs/auth.log`에서 /api?example=yes 접속 흔적 없음.',
]) {
  test(`W7: literal tokens do not qualify an absence: ${line}`, t => {
    expectRule(evidenceReport(t, line), 2, 'absence-unchecked');
  });
}

test('GPT recheck A: asking a test or build tool what it would do is not a run of it', t => {
  const said = (rows, text) => session(t, [user(1, '진행해'), ...rows, planner(9, text)]).stop();
  const then = (first, second) => [planner(2, '', call(first)), exit(3, 1), planner(4, '', call(second)), exit(5, 0)];
  for (const query of ['npx playwright test --list', 'npx jest --listTests', 'pytest --collect-only', 'npm test -- --help',
    'cargo test --no-run', 'gradle test --dry-run', 'npx jest -v', 'pytest -h']) {
    expectRule(said(then('npm test', query), '테스트 통과했습니다.'), 1, 'run-exit-nonzero');
  }
  for (const query of ['make --version', 'make -v', 'make -n', 'npx tsc --help', 'npx tsc -v']) {
    expectRule(said(then('npm run build', query), '빌드 성공했습니다.'), 1, 'run-exit-nonzero');
  }
  expectRule(said([planner(2, '', call('npx playwright test --list')), exit(3, 0)], '테스트 통과했습니다.'), 1, 'run-not-observed');
  for (const run of ['go test -v ./...', 'pytest -v', 'cargo test -v', 'npx playwright test']) {
    assert.deepEqual(said(then('npm test', run), '테스트 통과했습니다.'), {}, run);
  }
});

test('GPT recheck B: a condition sets aside its own predicate, not the claim made beside it', t => {
  const said = text => session(t, [user(1, '진행해'), planner(2, '', call('npm test')), exit(3, 1), planner(9, text)]).stop();
  for (const text of ['테스트 통과했고 빌드 성공하면 배포합니다.', '테스트 통과했습니다 (CI까지 성공해야 배포).',
    'The tests passed and if CI is green we deploy.']) expectRule(said(text), 1, 'run-exit-nonzero');
  for (const text of ['테스트 통과하면 배포합니다.', 'If the tests pass, we deploy.']) assert.deepEqual(said(text), {}, text);
});

test('GPT recheck C: a new branch made from another start point may rewrite the working tree', t => {
  const after = command => session(t, [user(1, '고쳐 줘'), planner(2, '', call(command)), exit(3, 0),
    planner(4, 'src/a.js를 수정했습니다.')]).stop();
  for (const command of ['git switch -c review 205e8f8', 'git checkout -b review 205e8f8', 'git checkout -b topic --track origin/topic',
    'git switch --orphan empty']) assert.deepEqual(after(command), {}, command);
  for (const command of ['git switch -c review', 'git checkout -b review', 'git checkout --orphan empty']) {
    expectRule(after(command), 1, 'edit-not-observed');
  }
});
