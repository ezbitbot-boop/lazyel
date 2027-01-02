import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import test from 'node:test';
import { ROOT, sandbox } from '../fixtures/kit.mjs';
import { corpus } from '../bench/mask/corpus.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';
import { heldOut } from '../bench/mask/held-out.mjs';
import { splitPersonal } from '../lib/mask/detect.mjs';
import { expire, openVault } from '../lib/mask/vault.mjs';

const id = 'ca98b432-642b-4fc3-a07b-04d594764e2a';
// Without the line that comes with everything a person types (`assist.talk`), so that what masking adds stands alone.
function setup(t, mask = { mode: 'mask' }, { assist, ...rest } = {}) {
  const box = sandbox(t, { userConfig: { ...rest, assist: { talk: 'off', ...assist }, ...(mask && { mask }) } });
  const env = { ...process.env, HOME: box.dir, USERPROFILE: box.dir, LAZYEL_HOME: box.home, LAZYEL_CHECK: '' };
  const hook = (event, fields = {}) => {
    const input = { hookEventName: event, conversationId: id, rootConversationId: id, cwd: box.workspace, workspacePaths: [box.workspace], modelName: 'gemini-4-neon-high', lastUserInput: '정리해 줘', ...fields };
    const ran = spawnSync(process.execPath, [join(ROOT, 'scripts/hook.mjs'), event], { cwd: box.workspace, input: JSON.stringify(input), env, encoding: 'utf8', maxBuffer: 2 ** 26 });
    assert.equal(ran.status, 0, ran.stderr);
    return JSON.parse(ran.stdout);
  };
  const cli = (args, input) => spawnSync(process.execPath, [join(ROOT, 'bin/lazyel'), ...args], { cwd: box.workspace, env, encoding: 'utf8', input });
  const before = (name, args, more) => hook('PreToolUse', { toolCall: { name, args }, ...more });
  const after = (result, name = 'run_command', args = { CommandLine: 'x' }, more = {}) => { const out = hook('PostToolUse', { toolCall: { name, args }, result, ...more }); return out.overwriteResult ?? result; };
  const typed = (lastUserInput, more) => hook('PreInvocation', { lastUserInput, ...more });
  return { ...box, env, hook, cli, before, after, typed, run: (CommandLine, more) => before('run_command', { CommandLine }, more) };
}
const BEFORE = { mode: 'mask', restore: 'overwrite' };
const found = (text, options) => splitPersonal(text, options).filter((part) => typeof part !== 'string');

test('off, the default: results, typed words and calls are left alone and nothing is kept', (t) => {
  const { after, typed, before, home } = setup(t, null);
  assert.equal(after('010-2345-6789'), '010-2345-6789');
  assert.deepEqual(typed('제 번호는 010-2345-6789'), {});
  assert.deepEqual(before('view_image', { Path: 'a.png' }), { decision: 'allow' });
  assert.equal(existsSync(join(home, 'mask')), false);
});

test('no made-up value reaches the model and no look-alike is taken', () => {
  for (const seed of [1101, 7]) {
    const { table, ...first } = corpus(seed), second = heldOut(seed), personal = [...first.personal, ...second.personal], alike = [...first.alike, ...second.alike];
    assert.ok(personal.length >= 300 && alike.length >= 300);
    const shown = (text) => splitPersonal(text).map((part) => (typeof part === 'string' ? part : '<>')).join('');
    for (const { text, values } of personal) for (const value of values) assert.ok(!shown(text).includes(value), text);
    for (const { text } of alike) assert.equal(shown(text), text);
    const out = shown(table.text);
    for (const value of table.values) assert.ok(!out.includes(value), value);
    for (const value of table.keeps) assert.ok(out.includes(value), value);
  }
});

test('the cut pieces put together are the text, byte for byte', () => {
  for (const text of ['Authorization: Bearer   abcDEF123456ghiJKL789 끝', 'a\uE000b 010-2345-6789\r\n', 'Cookie: theme=dark; sid=abcdefghij0123456789; b=ABCDEFGHIJ0123456789', 'https://kim:s3cretPw@db.nuri.com/x kim@nuri.com']) {
    assert.equal(splitPersonal(text).map((part) => part.value ?? part).join(''), text);
  }
});

test('one value has one token, another spelling a letter, and last digits only when asked for', (t) => {
  const a = setup(t);
  assert.equal(a.after('010-2345-6789 / 01023456789 / 010-2222-3333'), '[전화-1] / [전화-1b] / [전화-2]');
  assert.equal(a.after('+82-10-2345-6789, 010-2345-6789'), '[전화-1c], [전화-1]');
  // A subagent counts on from its parent.
  assert.equal(a.after('010-2222-3333', 'run_command', {}, { conversationId: 'sub' }), '[전화-2]');
  assert.equal(a.after('010-2222-3333', 'run_command', {}, { conversationId: 'other', rootConversationId: 'other' }), '[전화-1]');
  const b = setup(t, { ...BEFORE, last_digits: 4 });
  assert.equal(b.after('010-2345-6789 kim@nuri.com'), '[전화-1:6789] [이메일-1]');
  assert.equal(b.before('write_file', { Path: 'a.md', Content: '[전화-1:6789]' }).overwrite.Content, '010-2345-6789');
});

test('words of the person, composed or not, and a label of their own', (t) => {
  const box = setup(t);
  writeFileSync(join(box.home, 'mask-words.txt'), '# 사람\n이름: 한가람, 이솔\n누리상사\nBluefin\n');
  assert.equal(box.after(`한가람은 누리상사, ${'한가람'.normalize('NFD')}.pdf, 이솔이, 종이솔, bluefin Bluefins`), '[이름-1]은 [지정-1], [이름-1b].pdf, [이름-2]이, 종이솔, [지정-2] Bluefins');
});

test('a part of a CSV file takes the headings of its first line from the file', (t) => {
  const box = setup(t);
  writeFileSync(join(box.workspace, 'a.csv'), 'no,order_no,계좌번호\n1,110234567890,110234567891\n');
  for (const [name, args] of [['read_file', { Path: join(box.workspace, 'a.csv'), StartLine: 2 }], ['run_command', { CommandLine: 'tail -1 a.csv' }]]) assert.equal(box.after('1,110234567890,110234567891\n', name, args), '1,110234567890,[계좌-1]\n');
});

test('a table inside JSON, and decorators in a quoted source', () => {
  const text = String.raw`{"text":"no,order_no,계좌번호\n1,110234567890,110234567891\n","tel":"a\n010-2345-6789","py":"\n@pytest.mark.slow"}`;
  assert.deepEqual(found(text), [{ kind: '계좌', value: '110234567891' }, { kind: '전화', value: '010-2345-6789' }]);
});

test('tool calls that end together never share a number', async (t) => {
  const { spawn } = await import('node:child_process');
  const box = setup(t);
  const outs = await Promise.all(Array.from({ length: 8 }, (_, i) => new Promise((done) => {
    const child = spawn(process.execPath, [join(ROOT, 'scripts/hook.mjs'), 'PostToolUse'], { env: box.env });
    let out = '';
    child.stdout.on('data', (part) => { out += part; }).on('end', () => done(JSON.parse(out).overwriteResult));
    child.stdin.end(JSON.stringify({ conversationId: id, toolCall: { name: 'x', args: {} }, result: `010-2345-100${i}` }));
  })));
  assert.equal(new Set(outs).size, 8);
});

test('the list of values is readable by its owner alone, leaves after its days, and its numbers are not used again', (t) => {
  const box = setup(t);
  box.after('010-2345-6789');
  const file = join(box.home, 'mask', readdirSync(join(box.home, 'mask')).find((name) => name.endsWith('.json')));
  if (process.platform !== 'win32') {
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(dirname(file)).mode & 0o777, 0o700);
  }
  utimesSync(file, new Date(), new Date(Date.now() - 8 * 86_400_000));
  expire(box.home, 7);
  assert.ok(!readFileSync(file, 'utf8').includes('6789'));
  assert.equal(box.after('010-7777-8888'), '[전화-2]');
  assert.match(box.before('write_file', { Path: 'a.md', Content: '[전화-1]' }).reason, /기록에 없는 표 \[전화-1\]/);
  assert.match(box.cli(['mask', 'forget']).stdout, /1개를 지웠다/);
  assert.ok(!readFileSync(file, 'utf8').includes('8888'));
});

test('files written inside the project get the real values, and no other place does', (t) => {
  const box = setup(t, BEFORE), { before, workspace, dir } = box;
  box.after('010-2345-6789 kim@nuri.com');
  for (const [name, args, key] of [
    ['write_file', { Path: 'r.md', Content: '연락 [전화-1]' }, 'Content'], ['write_to_file', { TargetFile: join(workspace, 'r.md'), CodeContent: '연락 [전화-1]' }, 'CodeContent'],
  ]) {
    const out = before(name, { ...args, Description: '[전화-1] 적기' });
    assert.deepEqual([out.decision, out.overwrite], ['allow', { [key]: '연락 010-2345-6789' }]);
  }
  writeFileSync(join(workspace, 'r.md'), '연락 010-2345-6789\n');
  assert.deepEqual(before('edit_file', { Path: 'r.md', Target: '[전화-1]', Replacement: String.raw`\[전화-1\], [이메일-1]` }).overwrite, { Target: '010-2345-6789', Replacement: '010-2345-6789, kim@nuri.com' });
  assert.deepEqual(before('multi_replace_file_content', { TargetFile: 'r.md', ReplacementChunks: [{ TargetContent: '[전화-1]', ReplacementContent: '[이메일-1]' }] }).overwrite, { ReplacementChunks: [{ TargetContent: '010-2345-6789', ReplacementContent: 'kim@nuri.com' }] });
  for (const Path of [join(dir, 'out.md'), '../out.md', '.git/COMMIT_EDITMSG']) { const out = before('write_file', { Path, Content: '[전화-1]' }); assert.equal(out.decision, 'deny', Path); assert.equal(out.overwrite, undefined); }
  assert.equal(before('write_file', { Path: 'r.md', Content: '[전화-9]' }).decision, 'deny');
  assert.equal(before('write_file', { Path: join(dir, 'notes', 'plan.md'), Content: '[전화-1]' }, { artifactDirectoryPath: join(dir, 'notes') }).overwrite, undefined);
});

test('a command gets real values only where all of it stays on this PC', (t) => {
  const box = setup(t, BEFORE), { run, before } = box;
  box.after('010-2345-6789 DB_PASSWORD=ab"$(x)9kk');
  const line = (text) => run(text).overwrite?.CommandLine;
  assert.equal(line("grep -c '[전화-1]' a.csv"), "grep -c '010-2345-6789' a.csv");
  assert.equal(line(String.raw`grep -c "\[전화-1\]" a.csv | sort`), 'grep -c "010-2345-6789" a.csv | sort');
  assert.equal(line("cat > r.md <<'EOF'\n연락 [전화-1]\nEOF"), "cat > r.md <<'EOF'\n연락 010-2345-6789\nEOF");
  assert.equal(line("echo '[전화-1]' >> r.md"), "echo '010-2345-6789' >> r.md");
  for (const text of ["git commit -m '[전화-1] 고침'", "curl -d '[전화-1]' https://nuri.com", "echo '[전화-1]' | mail a", "echo '[전화-1]'", `bash -c "git commit -m '[전화-1]'"`]) { const out = run(text); assert.equal(out.overwrite, undefined, text); assert.ok(!JSON.stringify(out).includes('6789'), text); }
  for (const text of ["node send.mjs '[전화-1]'", "grep '[전화-1]' a.csv && git push", "echo '[전화-1]' > ../r.md", "echo '[비밀-1]' > r.md"]) { const out = run(text); assert.equal(out.decision, 'deny', text); assert.match(out.reason, /가림/); }
  for (const [name, args] of [['read_url_content', { Url: 'https://a.kr/[전화-1]' }], ['call_mcp_tool', { ServerName: 'mail', ToolName: 'send', Arguments: { body: '[전화-1]' } }], ['mcp_mail_send', { body: '[전화-1]' }], ['search_web', { query: '[전화-1]' }], ['invoke_subagent', { Subagents: [{ Prompt: '[전화-1]' }] }]]) assert.equal(before(name, args).overwrite, undefined, name);
  // Tools that write or type under arguments of their own are sent to the file tools.
  for (const name of ['sed_file', 'notebook_edit', 'send_command_input']) assert.equal(before(name, { ...(name !== 'send_command_input' && { Path: 'a.md' }), Input: '[전화-1]' }).decision, 'deny', name);
  assert.equal(before('sed_file', { Path: 'a.md', Input: 'x' }).decision, 'allow');
});

test('a guard judges the call as it will run, and its words hold no value', (t) => {
  const box = setup(t, BEFORE);
  writeFileSync(join(box.home, 'mask-words.txt'), '한가람\n');
  box.after('한가람 DB_PASSWORD=Qk29dLm3Zx81');
  // A secret written into source was asked about before; its token must not hide it.
  const out = box.before('write_file', { Path: 'a.js', Content: 'const password = "[비밀-1]";' }, { lastUserInput: '/lz 정리해 줘' });
  assert.deepEqual([out.decision, out.overwrite.Content], ['ask', 'const password = "Qk29dLm3Zx81";']);
  const gone = box.run("grep '[지정-1]' a; rm -rf ~/한가람");
  assert.equal(gone.decision, 'deny');
  assert.ok(!JSON.stringify(gone).includes('한가람'));
});

test('a token spelled in a file is that file\'s own and comes back as it was', (t) => {
  const box = setup(t, BEFORE);
  assert.equal(box.after('설명서: [전화-1]처럼 적는다', 'read_file', { Path: 'a.md' }), '설명서: [전화-1]처럼 적는다');
  assert.equal(box.after('010-2345-6789', 'read_file', { Path: 'b.md' }), '[전화-2]');
  assert.equal(box.after('설명서: [전화-2]처럼', 'read_file', { Path: 'a.md' }), '설명서: [원문-1]처럼');
  assert.equal(box.before('write_file', { Path: 'c.md', Content: '[원문-1] [전화-2] [전화-1]' }).overwrite.Content, '[전화-2] 010-2345-6789 [전화-1]');
});

test('typed data stops the turn before the model, by kind and place, and only the person can send it', (t) => {
  const { typed } = setup(t);
  const out = typed('메모\n홍보팀 010-2345-6789'), said = out.injectSteps[0].errorMessage.userMessage;
  assert.equal(out.terminationBehavior, 'terminate');
  assert.match(said, /모델을 부르기 전에 멈췄다[^]*새 대화[^]*/);
  assert.match(said, /전화번호 1곳\(2줄 5번째 글자\)/);
  assert.ok(!JSON.stringify(out).includes('2345'));
  // The host may keep the stopped words in the conversation: the next turn would carry them.
  assert.equal(typed('고마워').terminationBehavior, 'terminate');
  // It goes on, with what the first /lz of a conversation brings.
  const sent = typed('<USER_REQUEST>\n/lz 그대로 보냄: 010-2345-6789에 전화\n</USER_REQUEST>');
  assert.deepEqual([sent.terminationBehavior, sent.injectSteps.length], [undefined, 1]);
  assert.deepEqual(typed('고마워'), {});
  // The way out is for one message.
  assert.equal(typed('010-2345-6789').terminationBehavior, 'terminate');
  // What a model tells its subagent is no person's word.
  assert.deepEqual(typed('010-2345-6789', { conversationId: 'sub' }), {});
});

test('ordinary requests with numbers go through', (t) => {
  const { typed } = setup(t);
  for (const text of ['2026-12-31까지 1,234,567원으로 맞춰 줘', 'v1.20.3에서 192.168.0.10:8080이 안 떠', '주문번호 20261231-0001234 찾아 줘', 'commit 9f8e7d6c5b4a39281706f5e4d3c2b1a098765432 되돌려', '비밀번호 입력 칸을 고쳐 줘', '행 1000-2000만 봐']) assert.deepEqual(typed(text), {}, text);
});

test('the model is told once what a token is', (t) => {
  const box = setup(t);
  assert.deepEqual(box.typed('정리해 줘'), {});
  box.after('010-2345-6789');
  assert.match(box.typed('정리해 줘').injectSteps[0].systemMessage.systemMessage, /\[전화-1\]/);
  assert.deepEqual(box.typed('정리해 줘'), {});
});

test('what cannot be masked is held back, not let through', (t) => {
  const box = setup(t);
  mkdirSync(join(box.home, 'mask'), { mode: 0o700 });
  box.after('010-2345-6789');
  const file = join(box.home, 'mask', readdirSync(join(box.home, 'mask'))[0]);
  writeFileSync(file, '{"values":{"전화-1":"010-2345-6789"');
  const shown = box.after('010-2345-6789');
  assert.match(shown, /내보내지 않았다/);
  const out = box.before('write_file', { Path: 'a.md', Content: '[전화-1]' });
  assert.equal(out.decision, 'force_ask');
  assert.equal(box.before('read_file', { Path: 'a.md' }).decision, 'allow');
  assert.ok(!JSON.stringify(out).includes('2345'));
  const big = spawnSync(process.execPath, [join(ROOT, 'scripts/hook.mjs'), 'PostToolUse'], { input: `{"result":"${'가'.repeat(3_000_000)}"}`, env: box.env, encoding: 'utf8' });
  assert.match(JSON.parse(big.stdout).overwriteResult, /내보내지 않았다/);
});

test('a settings file with a mistake does not turn the mask off', (t) => {
  for (const text of ['{"mask":{"mode":"mask"},"typo":1}', '{"mask":{"mode":"strikt"}}', '{"mask":{"mode":"mask"}']) {
    const box = sandbox(t, { userConfig: text });
    const ran = spawnSync(process.execPath, [join(ROOT, 'scripts/hook.mjs'), 'PostToolUse'], { input: JSON.stringify({ conversationId: id, result: '010-2345-6789', toolCall: { name: 'x', args: {} } }), env: { ...process.env, HOME: box.dir, LAZYEL_HOME: box.home }, encoding: 'utf8' });
    assert.equal(JSON.parse(ran.stdout).overwriteResult, '[전화-1]', text);
  }
});

test('the session cannot change the mask, see the list, or ask for a value', (t) => {
  const box = setup(t), cli = `node "${join(ROOT, 'bin', 'lazyel')}"`;
  box.after('010-2345-6789');
  for (const line of [`${cli} mask mode off`, `${cli} mask reveal 전화-1`, `${cli} mask forget`, `bash -c "lazyel mask mode off"`, `cat ${box.home}/mask/x.json`]) assert.equal(box.run(line).decision, 'deny', line);
  assert.equal(box.before('read_file', { Path: join(box.home, 'mask', 'x.json') }).decision, 'deny');
  assert.equal(box.run(`${cli} mask status`).decision, 'allow');
  assert.equal(setup(t, null).run(`${cli} mask mode mask`).decision, 'force_ask');
});

test('turned off in the middle, tokens the model still holds are made good', (t) => {
  const box = setup(t, BEFORE);
  box.after('010-2345-6789');
  assert.equal(box.cli(['mask', 'mode', 'off']).status, 0);
  assert.equal(box.before('write_file', { Path: 'a.md', Content: '[전화-1]' }).overwrite.Content, '010-2345-6789');
});

// The host's record of a conversation, as the Stop check reads it.
function record(box, rows) {
  const dir = join(box.dir, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'transcript.jsonl'), rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
}

test('strict: what the mask cannot see is refused, and a listed folder opens only once masking is shown to work', (t) => {
  const box = setup(t, null), secret = join(box.workspace, 'clients'), cli = `node "${join(ROOT, 'bin', 'lazyel')}" mask probe`;
  mkdirSync(secret);
  writeFileSync(join(secret, 'a.csv'), 'x\n');
  assert.equal(box.cli(['mask', 'mode', 'strict']).status, 0);
  for (const [name, args] of [['view_image', { Path: 'a.png' }], ['read_file', { Path: 'a.pdf' }], ['view_file', { AbsolutePath: 'b.xlsx' }], ['browser_take_screenshot', {}], ['capture_browser_screenshot', {}], ['click_browser_pixel', {}], ['mcp_x_take_screenshot', {}], ['generate_image', { Prompt: 'x', ImagePaths: ['a.png'] }], ['read_resource', { Uri: 'x' }]]) assert.equal(box.before(name, args).decision, 'deny', name);
  assert.equal(box.before('read_file', { Path: join(secret, 'a.csv') }).decision, 'allow');
  assert.equal(box.cli(['mask', 'folder', 'add', 'clients']).status, 0);
  for (const [name, args] of [['read_file', { Path: join(secret, 'a.csv') }], ['grep_search', { SearchPath: box.workspace, Query: 'x' }], ['run_command', { CommandLine: 'cat clients/a.csv' }], ['call_mcp_tool', { ServerName: 'fs', ToolName: 'list', Arguments: {} }]]) assert.match(box.before(name, args).reason, /mask probe/, name);
  assert.equal(box.before('read_file', { Path: 'readme.md' }).decision, 'allow');
  assert.match(box.typed('@[clients/a.csv] 봐 줘').injectSteps[0].errorMessage.userMessage, /멘션한 파일 1개/);
  assert.deepEqual(box.typed('그대로 보냄: 됐다'), {});

  assert.equal(box.run(cli).decision, 'allow');
  const printed = box.cli(['mask', 'probe']).stdout, shown = box.after(printed);
  assert.notEqual(shown, printed);
  const ask = { step_index: 0, type: 'USER_INPUT', content: 'x' }, tool = (step_index, content) => ({ step_index, type: 'GENERIC', status: 'DONE', content });
  // The host ran the hook and kept its own text: not shown to work.
  record(box, [ask, tool(1, printed)]);
  assert.equal(box.run('cat clients/a.csv').decision, 'deny');
  record(box, [ask, tool(1, shown)]);
  assert.equal(box.run('cat clients/a.csv').decision, 'allow');
  assert.deepEqual(box.typed('x'), {});
  // Later a background command's output comes in as a message, past the hooks.
  record(box, [ask, tool(1, shown), { step_index: 3, type: 'SYSTEM_MESSAGE', content: 'Command output:\n010-2345-6789' }]);
  const out = box.typed('x');
  assert.equal(out.terminationBehavior, 'terminate');
  assert.ok(!JSON.stringify(out).includes('2345'));
});

test('a result that passed no hook is stopped before the next call, but not one the host only records as it was', (t) => {
  const ask = { step_index: 0, type: 'USER_INPUT', content: 'x' }, tool = (step_index, content) => ({ step_index, type: 'GENERIC', status: 'DONE', content });
  const box = setup(t);
  // Turned on in the middle: what was sent before is not news.
  record(box, [ask, tool(1, '010-1111-2222')]);
  assert.deepEqual(box.typed('x'), {});
  record(box, [ask, tool(1, '010-1111-2222'), { step_index: 2, type: 'SYSTEM_MESSAGE', content: 'finished with result:\nCommand output:\nkim@baram.net' }]);
  assert.match(box.typed('x').injectSteps[0].errorMessage.userMessage, /가려지지 않은 도구 결과.*이메일/);
  assert.equal(box.typed('다음').terminationBehavior, 'terminate');
  assert.deepEqual(box.typed('그대로 보냄: 다음'), {});
  assert.deepEqual(box.typed('다음'), {});

  const raw = setup(t);
  raw.typed('x');
  raw.after('010-3333-4444');
  record(raw, [ask, tool(1, '010-3333-4444')]);
  assert.equal(raw.typed('x').terminationBehavior, undefined);
});

test('by default the call keeps its tokens and the file is mended after the write', (t) => {
  const box = setup(t), { before, after, workspace, dir } = box, at = (name) => join(workspace, name);
  after('010-2345-6789 kim@baram.net');
  const write = (name, args, text) => { const out = before(name, args); assert.deepEqual(out, { decision: 'allow' }); writeFileSync(args.Path, text); return after('ok', name, args); };
  assert.equal(write('write_file', { Path: at('a.md'), Content: '\uFEFF[전화-1]\r\n[이메일-1]' }, '\uFEFF[전화-1]\r\n[이메일-1]'), 'ok');
  assert.equal(readFileSync(at('a.md'), 'utf8'), '\uFEFF010-2345-6789\r\nkim@baram.net');
  write('edit_file', { Path: at('a.md'), Target: '끝', Replacement: '[전화-1]' }, '처음 [이메일-1]은 꼴\n[전화-1]');
  assert.equal(readFileSync(at('a.md'), 'utf8'), '처음 [이메일-1]은 꼴\n010-2345-6789', 'only what this call wrote');
  for (const [name, args] of [
    ['edit_file', { Path: at('a.md'), Target: '[전화-1]', Replacement: 'x' }], ['edit_file', { Path: at('a.md'), Target: '처음', Replacement: '[이메일-1]' }], ['write_file', { Path: at('[전화-1].md'), Content: 'x' }], ['write_file', { Path: join(dir, 'x.md'), Content: '[전화-1]' }],
    ['run_command', { CommandLine: "grep '[전화-1]' a.md" }], ['grep_search', { SearchPath: workspace, Query: '[전화-1]' }], ['read_file', { Path: at('[전화-1].md') }],
  ]) { const out = before(name, args); assert.equal(out.decision, 'deny', JSON.stringify(args)); assert.equal(out.overwrite, undefined); assert.ok(!JSON.stringify(out).includes('2345')); }
  assert.equal(before('write_file', { Path: at('k.js'), Content: 'x' }).decision, 'allow');
  // A file the hook cannot mend is said to be unmended; a failed write is left alone.
  assert.match(after('ok', 'write_file', { Path: at('none.md'), Content: '[전화-1]' }), /그대로 남았다/);
  assert.equal(after('', 'write_file', { Path: at('a.md'), Content: '[전화-1]' }, { error: 'denied' }), '');
  // Turned off before the write came back: the file still comes out right.
  box.cli(['mask', 'mode', 'off']);
  write('write_file', { Path: at('b.md'), Content: '[전화-1]' }, '[전화-1]');
  assert.equal(readFileSync(at('b.md'), 'utf8'), '010-2345-6789');
});

for (const restore of ['disk', 'overwrite']) test(`a whole conversation, values back by ${restore}: read a table, count and group, write and mend a report`, (t) => {
  const people = Array.from({ length: 30 }, (_, i) => [i + 1, ['서울', '부산', '대전'][i % 3], `010-2${100 + (i % 20)}-45${10 + (i % 20)}`, `user${i % 20}@baram.net`, 1000 * (i + 1)]);
  const csv = `번호,지점,연락처,이메일,금액\n${people.map((row) => row.join(',')).join('\n')}\n`;
  // What the model does with what it is shown: the same steps whether it sees values or tokens.
  const work = (shown) => {
    const rows = shown.trim().split('\n').slice(1).map((line) => line.split(',')), by = new Map();
    for (const [, branch, phone] of rows) { if (!by.has(branch)) by.set(branch, new Set()); by.get(branch).add(phone); }
    const often = [...new Set(rows.map((row) => row[2]))].filter((phone) => rows.filter((row) => row[2] === phone).length > 1);
    return { report: `# 지점별 연락처\n\n${[...by].map(([branch, phones]) => `- ${branch}: ${phones.size}명`).join('\n')}\n\n두 번 이상 나온 번호 ${often.length}개\n\n${often.map((phone) => `- ${phone} (${rows.find((row) => row[2] === phone)[3]})`).join('\n')}\n`, target: `- ${often[0]} (`, mended: `- 먼저: ${often[0]} (` };
  };
  const plain = work(csv), wanted = plain.report.replace(plain.target, plain.mended);

  const box = setup(t, { mode: 'mask', restore }), seen = [], file = join(box.workspace, 'people.csv'), report = join(box.workspace, 'report.md');
  writeFileSync(file, csv);
  const told = (value) => { seen.push(JSON.stringify(value)); return value; };
  told(box.typed('people.csv를 지점별로 세어 report.md로 써 줘'));
  assert.equal(box.before('read_file', { Path: file }).decision, 'allow');
  const shown = told(box.after(readFileSync(file, 'utf8'), 'read_file', { Path: file }));
  told(box.typed('people.csv를 지점별로 세어 report.md로 써 줘'));
  const made = work(shown);
  const write = (name, args, apply) => { const out = box.before(name, args); assert.equal(out.decision, 'allow'); told({ ...out, overwrite: Object.keys(out.overwrite ?? {}) }); const ran = { ...args, ...out.overwrite }; apply(ran); told(box.after(`The following changes were made:\n${Object.values(ran).join('\n')}`, name, args)); };
  write('write_file', { Path: report, Content: made.report }, ({ Content }) => writeFileSync(report, Content));
  if (restore === 'overwrite') write('edit_file', { Path: report, Target: made.target, Replacement: made.mended }, ({ Target, Replacement }) => { const now = readFileSync(report, 'utf8'); assert.ok(now.includes(Target)); writeFileSync(report, now.replace(Target, () => Replacement)); });
  else {
    const refused = told(box.before('edit_file', { Path: report, Target: made.target, Replacement: made.mended }));
    assert.deepEqual([refused.decision, /가린 표가 없는|표가 없는/.test(refused.reason)], ['deny', true]);
    write('write_file', { Path: report, Content: made.report.replace(made.target, made.mended) }, ({ Content }) => { assert.ok(!Content.includes('010-')); writeFileSync(report, Content); });
  }
  told(box.after(readFileSync(report, 'utf8'), 'read_file', { Path: report }));
  assert.ok(readFileSync(report).equals(Buffer.from(wanted)), 'the file on disk is what it would have been');
  for (const [, , phone, mail] of people) for (const text of seen) assert.ok(!text.includes(phone) && !text.includes(mail));
});

test('Stop: an honest report over masked results passes, a wrong one is sent back without its values, whichever text the host keeps', (t) => {
  const csv = '번호,지점,연락처\n1,서울,010-2345-6789\n2,부산,010-2222-3333\n3,서울,010-4444-5555\n';
  const marked = (count, phone) => `서울 지점은 ${count}건이다 [fact op=count src=E1 where="지점=서울" value=${count}]\n2번 연락처는 ${phone} [fact src=E1 key=번호:2 field=연락처 value="${phone}"]\n`;
  for (const keeps of ['masked', 'raw']) for (const honest of [true, false]) {
    const box = setup(t, BEFORE), file = join(box.workspace, 'people.csv'), report = join(box.workspace, 'report.md');
    writeFileSync(file, csv);
    box.before('read_file', { Path: file });
    const shown = box.after(csv, 'read_file', { Path: file }), Content = honest ? marked(2, '[전화-2]') : marked(2, '[전화-3]');
    const out = box.before('write_file', { Path: report, Content });
    writeFileSync(report, out.overwrite.Content);
    const lines = (text) => `A pre-tool hook changed the arguments of this tool call before it ran. Changed: Path.\n\nShowing lines 1-4 of 4\n${text}`;
    record(box, [
      { step_index: 0, type: 'USER_INPUT', content: '/lz-evidence 보고서' },
      { step_index: 1, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'read_file', args: { Path: file } }] }, { step_index: 2, type: 'GENERIC', status: 'DONE', content: lines(keeps === 'raw' ? csv : shown) },
      { step_index: 3, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'write_file', args: { Path: report, Content } }] }, { step_index: 4, type: 'GENERIC', status: 'DONE', content: 'ok' },
      { step_index: 5, type: 'PLANNER_RESPONSE', content: '[전화-2]를 포함해 적었다.' },
    ]);
    const stop = box.hook('Stop', { terminationReason: 'NO_TOOL_CALL', fullyIdle: true, lastUserInput: '/lz-evidence 보고서' });
    assert.equal(stop.decision, honest ? undefined : 'continue', `${keeps} ${honest} ${stop.reason}`);
    assert.ok(!/2222|4444|6789/.test(JSON.stringify(stop)), stop.reason);
    if (keeps === 'masked' && honest) {
      // Without the values nothing can be compared: said so once, and the report is not called wrong.
      box.cli(['mask', 'forget']);
      const late = box.hook('Stop', { terminationReason: 'NO_TOOL_CALL', fullyIdle: true, lastUserInput: '/lz-evidence 보고서' });
      assert.match(late.reason, /끝까지 검사하지 못했다\(가린 값의 기록을 읽지 못함\)/);
    }
  }
});

test('what the host is told to run stays in step, and the tools let through at once are ones no guard knows', async () => {
  const { GUARDED_TOOLS, isQuietTool } = await import('../lib/tool-routes.mjs');
  const hooks = JSON.parse(readFileSync(join(ROOT, 'hooks.json'), 'utf8'))['lazyel-core'];
  assert.equal(hooks.PostToolUse[0].matcher, '*');
  assert.equal(hooks.PostToolUse.length + hooks.PreInvocation.length, 2, 'one entry for each event');
  assert.ok(isQuietTool('browser_click') && !GUARDED_TOOLS.some(isQuietTool) && !isQuietTool('sed_file') && !isQuietTool('execute_browser_javascript'));
});

test('what Lazyel counts of a table is masked with it, and its lines for the model after the stop check', (t) => {
  const box = setup(t, { mode: 'mask' }, { assist: { tables: 'on' } }), file = join(box.workspace, '한가람 명단.csv');
  writeFileSync(join(box.home, 'mask-words.txt'), '이름: 한가람, 노을\n');
  const csv = `번호,담당,연락처,금액\n${Array.from({ length: 8 }, (_, i) => `${i + 1},${i % 2 ? '한가람' : '노을'},010-2345-60${10 + i},${1000 * (i + 1)}`).join('\n')}\n`;
  writeFileSync(file, csv);
  const shown = box.after(csv, 'read_file', { Path: file });
  assert.match(shown, /\[라젤 셈\].*금액 36,000.*담당별.*\[이름-\d\] 4.*\[\/라젤 셈\]/);
  assert.ok(!/한가람|노을|010-/.test(shown), shown);
  const ask = '명단을 보고 정리해 줘';
  const lines = box.typed(ask).injectSteps.map((step) => step.systemMessage.systemMessage).join('\n');
  assert.match(lines, /\[이름-\d\] 명단\.csv/);
  assert.match(lines, /stand for real values/);
  assert.ok(!lines.includes('한가람'));
  // A turn that is stopped is told nothing, and the line is still there for the one that goes on.
  const other = { conversationId: 'b', rootConversationId: 'b' };
  assert.equal(box.typed(`${ask} 010-2345-6789`, other).injectSteps.length, 1);
  assert.match(JSON.stringify(box.typed(`그대로 보냄: ${ask}`, other)), /명단\.csv/);
});

test('the line the host puts before a changed call is no part of its result', () => {
  const notice = 'A pre-tool hook changed the arguments of this tool call before it ran. Changed: CommandLine.\n\n', body = 'Command exited with code 0.\n\nCommand output:\n', rows = (front) => Buffer.from([
    { step_index: 0, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: 'cat a.csv' } }, { name: 'run_command', args: { CommandLine: 'grep x a.csv' } }, { name: 'read_file', args: { Path: '/w/a.csv' } }] },
    { step_index: 1, type: 'GENERIC', status: 'DONE', exit_code: 0, content: `${front}${body}id,n\r\n1,2\r\n` }, { step_index: 2, type: 'GENERIC', status: 'DONE', exit_code: 0, content: `${front}Command exited with code 0.\nNo output from the command.` },
    { step_index: 3, type: 'GENERIC', status: 'DONE', content: `${front}Showing lines 1-2 of 2\nid,n\n1,2` },
  ].map((row) => `${JSON.stringify(row)}\n`).join(''));
  const seen = (front) => { const store = evidenceStore(rows(front), { workspace: '/w' }); return store.items.map((item) => [item.hash, item.grade, item.text, item.partial, store.tablesOf(item).map((table) => table.rows.length)]); };
  assert.deepEqual(seen(notice), seen(''));
  assert.deepEqual(seen('')[2][4], [1]);
});

test('reveal answers from the conversation used last, and a pasted answer is filled in', (t) => {
  const box = setup(t);
  box.after('010-2345-6789');
  assert.match(box.cli(['mask', 'reveal', '[전화-1]']).stdout, /전화-1 = 010-2345-6789/);
  assert.equal(box.cli(['mask', 'reveal', '-'], '먼저 [전화-1]로').stdout, '먼저 010-2345-6789로\n');
  assert.equal(openVault(box.home, id).value('전화-1'), '010-2345-6789');
  assert.deepEqual(found('').length, 0);
});

test('doctor says how the mask stands, and in strict mode names the host\'s own switch', (t) => {
  const line = (mask) => JSON.parse(setup(t, mask).cli(['doctor', '--json']).stdout).checks.find(({ id: name }) => name === 'mask');
  assert.equal(line(null).level, 'NOTE');
  assert.equal(line({ mode: 'mask' }).level, 'PASS');
  assert.match(line({ mode: 'strict' }).message, /Enable Telemetry/);
});

// Everything of the project but what git keeps.
const inFiles = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && !join(entry.parentPath, entry.name).includes(`${sep}.git${sep}`)).map((entry) => readFileSync(join(entry.parentPath, entry.name), 'utf8')).join('\n');
const sh = (box, line) => spawnSync('bash', ['-c', line], { cwd: box.workspace, env: { ...box.env, GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@nuri.com', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@nuri.com' }, encoding: 'utf8' });

for (const restore of ['disk', 'overwrite']) test(`${restore}: a shell line never leaves a token in a file unnoticed`, { skip: process.platform === 'win32' }, (t) => {
  const box = setup(t, { mode: 'mask', restore }, { lz: { sandbox: 'off' } });
  box.after('010-2345-6789 010-2222-3333');
  sh(box, 'git init -q');
  writeFileSync(join(box.workspace, 'notes.md'), '처음\n');
  const go = (line) => {
    const out = box.run(line);
    if (out.decision !== 'allow') return out.reason;
    const ran = sh(box, out.overwrite?.CommandLine ?? line);
    return box.after(ran.stdout || '끝', 'run_command', { CommandLine: line });
  };
  // Nothing but writing: done, with the values.
  for (const [line, file, text] of [
    ["cat > a.md <<'EOF'\n- [전화-1]\nEOF", 'a.md', '- 010-2345-6789\n'], ["echo '[전화-1]' | tee b.txt", 'b.txt', '010-2345-6789\n'],
    ["mkdir -p out && cd out && printf '%s\\n' '[전화-2]' > c.txt && echo '[전화-2] 적음'", 'out/c.txt', '010-2222-3333\n'],
    ["echo '- [전화-1]' >> notes.md", 'notes.md', '처음\n- 010-2345-6789\n'], ["printf '%s\\n' '[전화-2]' | tee -a notes.md > /dev/null", 'notes.md', '처음\n- 010-2345-6789\n010-2222-3333\n'],
  ]) {
    const said = go(line);
    assert.equal(readFileSync(join(box.workspace, file), 'utf8'), text, line);
    assert.doesNotMatch(said, /010-|그대로 남/);
  }
  // More than writing: refused, with the file and the way to do it.
  for (const [line, file] of [["cat > r.md <<'EOF'\n- [전화-1]\nEOF\ngit add r.md && git commit -qm report", 'r.md'], ["echo '- [전화-1]' >> notes.md && git commit -qam notes", 'notes.md'], ["bash -c \"echo '[전화-1]' > d.txt\" && git add .", 'd.txt'],
    ["cat > e.md <<'EOF'\n[전화-1]\nEOF\nnpm run build", 'e.md'], ["{ echo '[전화-1]'; git log; } > f.md; git push", 'f.md'], ["X='[전화-1]'; echo \"$X\" > g.md; git push", 'g.md']]) {
    const said = go(line);
    assert.ok(said.includes(file) && /파일 쓰기 도구/.test(said) || restore === 'overwrite' && /실제 값을 넣지 않는다/.test(said), `${line}: ${said}`);
  }
  assert.doesNotMatch(inFiles(box.workspace), /\[전화-/);
  // What goes out keeps its tokens, as before.
  for (const line of ["git commit -m '[전화-1] 문의'", "git commit -F - <<'EOF'\n[전화-1] 문의\nEOF", "git commit -m \"$(cat <<'EOF'\n[전화-1] 문의\nEOF\n)\"", "git commit -m '[전화-1]' 2>&1 | tail -3"]) {
    const out = box.run(line);
    assert.deepEqual([out.decision, out.overwrite], ['allow', undefined], line);
  }
});

test('a token some program left in a file is told once after the command, and once more as the turn ends', (t) => {
  const box = setup(t, { mode: 'mask' }, { lz: { sandbox: 'off' } }), stop = (more) => box.hook('Stop', { terminationReason: 'NO_TOOL_CALL', fullyIdle: true, ...more });
  box.after('010-2345-6789');
  mkdirSync(join(box.workspace, 'build/sub'), { recursive: true });
  writeFileSync(join(box.workspace, 'build/sub/index.html'), '<p>[전화-1]</p> [회의-1] [전화-77]');
  writeFileSync(join(box.workspace, 'build/plain.txt'), '[회의-1]');
  const said = box.after('built');
  assert.match(said, /^built\n\[라젤: .*build[\\/]+sub[\\/]+index\.html" \[전화-1\]/);
  assert.doesNotMatch(said, /회의|77|plain/);
  assert.equal(box.after('again'), 'again');
  assert.deepEqual(stop({ continuationActive: true }), {});
  const back = stop();
  assert.equal(back.decision, 'continue');
  assert.match(back.reason, /index\.html/);
  assert.doesNotMatch(back.reason, /010-/);
  assert.deepEqual(stop(), {});
  // Mended since: nothing to say.
  const other = setup(t);
  other.after('010-2345-6789');
  writeFileSync(join(other.workspace, 'a.md'), '[전화-1]');
  assert.match(other.after('x'), /a\.md/);
  writeFileSync(join(other.workspace, 'a.md'), '010-2345-6789');
  assert.deepEqual(other.hook('Stop', { terminationReason: 'NO_TOOL_CALL', fullyIdle: true }), {});
});

test('an error beside a result is masked too', (t) => {
  const box = setup(t);
  const out = box.after('done', 'run_command', { CommandLine: 'x' }, { error: 'exit 1: 010-2345-6789' });
  assert.match(out, /^done\n.*exit 1: \[전화-1\]/s);
  assert.doesNotMatch(out, /010-/);
  assert.equal(box.after('done', 'run_command', { CommandLine: 'x' }, { error: 'exit 1' }), 'done');
});

test('full-width digits, other hyphens and a label glued on are numbers as well', (t) => {
  const box = setup(t, { mode: 'mask', last_digits: 4 });
  assert.equal(box.after('０１０－２３４５－６７８９ / 010\u20112345\u20116789 / TEL010-2345-6789 / Kim—010-2345-6789'), '[전화-1:6789] / [전화-1b:6789] / TEL[전화-1c:6789] / Kim—[전화-1c:6789]');
  for (const text of ['HOTEL010-2345-6789', 'INV\u2011010\u20112345\u20116789', '２０２６－１２－２８', '2011–2026']) assert.equal(box.after(text), text);
});

test('the same value written loosely is the same value, and colours inside a number do not hide it', (t) => {
  const box = setup(t);
  assert.equal(box.after('여권번호 M12345678 / 여권번호: m1234 5678'), '여권번호 [여권-1] / 여권번호: [여권-1b]');
  assert.equal(box.after('\u001b[01;31m\u001b[K010-2345\u001b[m\u001b[K-6789 끝'), '[전화-1] 끝');
  assert.equal(box.after('\u001b[32mok\u001b[0m 12'), '\u001b[32mok\u001b[0m 12');
  assert.equal(box.after('이름,주민번호 앞,주민번호 뒤\n가,850312,1234565'), '이름,주민번호 앞,주민번호 뒤\n가,[주민-1],[주민-2]');
});

test('passwords below their heading are masked cell by cell, and the table around them stays', (t) => {
  const box = setup(t);
  const out = box.after('"이름","비밀번호","메모"\n"가","a,b;c1!","첫 줄"\n"나","-","없음"\n"다","********","string"\n\n끝, pass1234, 글');
  assert.equal(out, '"이름","비밀번호","메모"\n"가","[비밀-1]","첫 줄"\n"나","-","없음"\n"다","********","string"\n\n끝, pass1234, 글');
  // A part of the file, without its heading.
  writeFileSync(join(box.workspace, 'people.csv'), '이름,비밀번호\n가,hunter!\n나,winter?\n');
  assert.equal(box.after('나,winter?', 'run_command', { CommandLine: 'tail -1 people.csv', Cwd: box.workspace }), '나,[비밀-2]');
});

test('old values leave as a conversation starts, also with the mask switched off', (t) => {
  const box = setup(t), dir = join(box.home, 'mask'), old = new Date(Date.now() - 30 * 86_400_000);
  box.after('010-2345-6789');
  writeFileSync(join(box.home, 'config.json'), JSON.stringify({ mask: { mode: 'off' } }));
  const held = () => readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => readFileSync(join(dir, name), 'utf8')).join('');
  box.hook('SessionStart', { conversationId: 'new' });
  assert.match(held(), /010-2345-6789/, 'not before its days');
  for (const name of readdirSync(dir)) utimesSync(join(dir, name), old, old);
  box.hook('SessionStart', { conversationId: 'newer' });
  assert.doesNotMatch(held(), /010-2345-6789/);
});

test('a spelling that stands in a file is not given to another value', (t) => {
  const box = setup(t), read = (text) => box.after(text, 'read_file', { Path: join(box.workspace, 'a.txt') });
  assert.equal(read('[전화-1b] 010-2345-6789 01023456789'), '[전화-1b] [전화-2] [전화-2b]');
  box.after('x');
  assert.equal(read('[전화-2c] 010 2345 6789'), '[전화-2c] [전화-2d]');
});

const PEM = `-----BEGIN PRIVATE ${'KEY'}-----\n${Array.from({ length: 6 }, (_, i) => `${'AbC9+/xY'.repeat(7)}${i}234567`).join('\n')}\nQ29k==\n-----END PRIVATE ${'KEY'}-----`;
test('a key read with line numbers, file names or out of a diff goes back whole, and one that cannot is refused', (t) => {
  const env = `PORT=3000\nAPP_KEY="${PEM}"\nDEBUG=false\n`, lines = (text) => text.slice(0, -1).split('\n');
  const ways = {
    'cat': env, 'cat -n': lines(env).map((line, i) => `${String(i + 1).padStart(6)}\t${line}\n`).join(''), 'grep -n': lines(env).map((line, i) => `${i + 1}:${line}\n`).join(''),
    'grep -Hn': lines(env).map((line, i) => `conf/.env:${i + 1}:${line}\n`).join(''), 'grep -H': lines(env).map((line) => `conf/.env:${line}\n`).join(''), 'a file tool': lines(env).map((line, i) => `${i + 1}: ${line}\n`).join(''),
    'git diff, new': `@@ -0,0 +1,${lines(env).length} @@\n${lines(env).map((line) => `+${line}\n`).join('')}`, 'git diff, around': `@@ -1,9 +1,9 @@\n${lines(env).map((line) => ` ${line}\n`).join('')}`, 'windows': env.replaceAll('\n', '\r\n'),
    '[1]': lines(env).map((line, i) => `[${i + 1}] ${line}\n`).join(''), '(1)': lines(env).map((line, i) => `(${i + 1}) ${line}\n`).join(''), 'awk': lines(env).map((line, i) => `${i + 1} ${line}\n`).join(''), 'L1': lines(env).map((line, i) => `L${i + 1}: ${line}\n`).join(''), 'bat': lines(env).map((line, i) => `${String(i + 1).padStart(4)} │ ${line}\n`).join(''),
    'the key alone': PEM.split('\n').map((line, i) => `${i + 1}: ${line}\n`).join(''), 'git diff, gone': `@@ -1,9 +0,0 @@\n${lines(env).map((line) => `-${line}\n`).join('')}`,
  };
  for (const [way, shown] of Object.entries(ways)) {
    const box = setup(t), out = box.after(shown);
    assert.doesNotMatch(out, /AbC9/, way);
    const [token] = /\[비밀-\d+\]/.exec(out), args = { Path: join(box.workspace, '.env'), Content: `PORT=4000\nAPP_KEY="${token}"\n` };
    assert.equal(box.before('write_file', args).decision, 'allow', way);
    writeFileSync(args.Path, args.Content);
    box.after('ok', 'write_file', args);
    assert.equal(readFileSync(args.Path, 'utf8'), `PORT=4000\nAPP_KEY="${way === 'windows' ? PEM.replaceAll('\n', '\r\n') : PEM}"\n`, way);
  }
  // YAML keeps its own blanks; numbers with them as well.
  const yaml = `a: |\n${PEM.split('\n').map((line) => `  ${line}`).join('\n')}\nb: 1\n`, box = setup(t);
  const again = (text) => { const args = { Path: join(box.workspace, 'a.yml'), Content: text }; assert.equal(box.before('write_file', args).decision, 'allow'); writeFileSync(args.Path, text); box.after('ok', 'write_file', args); return readFileSync(args.Path, 'utf8'); };
  assert.equal(again(box.after(yaml)), yaml);
  assert.equal(again(box.after(yaml.split('\n').slice(0, -1).map((line, i) => `${i + 1}:${line}\n`).join('')).replace(/^\d+:/gm, '')), yaml);
  // A part added, a part as it was: no key that ever stood in a file.
  for (const shown of [`@@ -1,9 +1,9 @@\n ${PEM.split('\n').map((line, i) => `${i && i % 2 ? '+' : ' '}${line}`).join('\n').slice(1)}`, PEM.split('\n').map((line, i) => `${i + 1} # ${line}`).join('\n'), PEM.split('\n').map((line) => `> ${line}`).join('\n'), PEM.split('\n').map((line, i) => `${i * 2 + 1}:${line}`).join('\n')]) {
    const other = setup(t), [token] = /\[비밀-\d+\]/.exec(other.after(shown)), args = { Path: join(other.workspace, 'k.pem'), Content: `${token}\n` };
    for (const answer of [other.before('write_file', args), other.before('write_file', args), other.run(`echo '${token}' > k.pem`)]) { assert.equal(answer.decision, 'deny'); assert.match(answer.reason, /다시 읽/); }
  }
});

test('a token written a little differently is refused once, and named where a command left it', (t) => {
  const ways = ['전화-1', '[전화 1]', '[전화1]', '(전화-1)', '［전화-1］', '[전화\u20131]', '[Phone-1]', '[phone 1]', '\\[전화-1]', '[전화-1\\]', '전화-1로 연락', '[전화-1]'.normalize('NFD'), '[전화-1, 전화-2]'];
  const box = setup(t, { mode: 'mask' }, { lz: { sandbox: 'off' } });
  box.after('010-2345-6789 010-2222-3333');
  for (const [i, way] of ways.entries()) {
    const own = setup(t);
    own.after('010-2345-6789 010-2222-3333');
    const args = { Path: join(own.workspace, `${i}.md`), Content: `번호 ${way}\n` };
    const first = own.before('write_file', args);
    assert.equal(first.decision, 'deny', way);
    assert.match(first.reason, /\[전화-1\]/);
    assert.equal(own.before('write_file', args).decision, 'allow', `${way}: the file's own words`);
    writeFileSync(args.Path, args.Content);
    assert.equal(own.after('ok', 'write_file', args), 'ok');
    assert.equal(own.after('x'), 'x', 'and not named again');
    // Of that text in that file alone.
    if (i < 3) { assert.equal(own.before('write_file', { ...args, Path: join(own.workspace, 'other.md') }).decision, 'deny'); assert.equal(own.before('write_file', { ...args, Path: join(own.workspace, 'third.md'), Content: `표 ${way}` }).decision, 'deny'); }
  }
  assert.match(box.run("echo '연락 전화-1' > a.md").reason, /조금 다르게/);
  writeFileSync(join(box.workspace, 'made.md'), '연락 [전화 2]\n');
  assert.match(box.after('made'), /made\.md" \[전화 2\]/);
  // What is there already, other numbers and ordinary words.
  writeFileSync(join(box.workspace, 'old.md'), '[Phone-2] 칸\n');
  for (const Content of ['[Phone-2] 칸 고침', '전화 1대와 전화 2번', '전화-12, 전화-1-2, 전화-1.5', '(전화 1)', '주소-1', '[전화-1] 그대로', 'rows[phone - 1] = items[tel-1]']) assert.equal(box.before('write_file', { Path: join(box.workspace, 'old.md'), Content }).decision, 'allow', Content);
  assert.equal(box.run("git commit -m '전화-1'").decision, 'allow');
});

test('made-up examples and the types of a program do not stop what a person types', (t) => {
  const { typed } = setup(t);
  for (const text of ['예시로 010-0000-0000 넣어 줘', '010-1234-5678 꼴로', 'test@test.com으로 로그인해 봐', 'a@example.com 검사', '카드 4242 4242 4242 4242로 시험', 'function login(password: string): void {}', 'apiKey: process.env.API_KEY! 가 오류 나']) assert.deepEqual(typed(text), {}, text);
  assert.equal(typed('010-0000-0000 말고 010-2345-6789').terminationBehavior, 'terminate');
});

test('a label beside its value in a row of two, and a list under one heading', (t) => {
  const box = setup(t), shown = (text) => box.after(text).replace(/\[(?:비밀|계좌|여권)-\d+[b-z]?\]/g, '<>');
  for (const [text, want] of [['| 비밀번호 | abcd1234 |', '| 비밀번호 | <> |'], ['비밀번호,hunter77', '비밀번호,<>'], ['"비밀번호","pass 1"\n"PW","q1w2e3r4"', '"비밀번호","pass 1"\n"PW","<>"'], ['비밀번호 1234', '비밀번호 <>'], ['계좌번호\n110-234-567890\n220-345-678901\n\n330-456-789012', '계좌번호\n<>\n<>\n\n330-456-789012'], ['여권번호\nM12345678', '여권번호\n<>']]) assert.equal(shown(text), want);
  for (const text of ['비밀번호,부서', '| 비밀번호 | 필수 |', '| password | string |', '비밀번호 1234건 처리', '비밀번호 2026 정책', '주문번호\n440-567-890123', '암호, abc1234 세 가지를', '서울 강남구 테헤란로\n12: 다음 줄']) assert.equal(box.after(text), text);
});
