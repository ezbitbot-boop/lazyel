import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { ROOT, containedBox } from '../fixtures/kit.mjs';
import { between } from '../lib/between.mjs';
import { handle } from '../lib/hooks.mjs';
import { typedLz } from '../lib/lz-conversation.mjs';
import { takeSession } from '../lib/run.mjs';
import { LIMITS, clearOld, sweep, undoCommand, warm } from '../lib/undo.mjs';

function project(t, git = false) {
  const box = containedBox(t), { workspace, env, home } = box;
  const input = { ...box.input, rootConversationId: box.input.conversationId };
  const file = (name) => join(workspace, name);
  const put = (name, text) => writeFileSync(file(name), text);
  const get = (name) => readFileSync(file(name), 'utf8');
  const run = (...args) => {
    const result = spawnSync('git', args, { cwd: workspace, env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  put('한 줄.md', '원고');
  if (git) { run('init', '-q'); run('add', '한 줄.md'); }
  warm([workspace], { home, env });
  const store = join(home, 'undo', readdirSync(join(home, 'undo'))[0]);
  const shots = () => readdirSync(join(store, 'shots')).map((name) => JSON.parse(readFileSync(join(store, 'shots', name))));
  const ask = async (lastUserInput, invocationNum = 0) => {
    input.lastUserInput = lastUserInput;
    const out = await between('PreInvocation', { ...input, invocationNum }, env);
    return (out.injectSteps ?? []).map((step) => step.systemMessage.systemMessage).join('\n');
  };
  const tool = (name, args, extra) => handle('PreToolUse', { ...input, toolCall: { name, args }, ...extra }, env).decision;
  const command = (CommandLine, extra) => tool('run_command', { CommandLine, Cwd: workspace, BypassSandbox: true }, extra);
  const call = (words) => command(`node "${join(ROOT, 'bin', 'lazyel')}" ${words}`);
  const undo = (id, yes = false) => {
    assert.equal(call(['undo', id, yes && '--yes'].filter(Boolean).join(' ')), 'allow');
    return undoCommand({ ...box, session: takeSession(home, 'undo') }, id, { yes });
  };
  const stop = () => handle('Stop', { ...input, fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }, env);
  return { home, env, workspace, put, get, run, ask, tool, command, call, undo, shots, store, stop, configure: box.configure };
}

for (const git of [false, true]) test(`undo last previews the first copy of the request and only the typed ID restores it (Git ${git})`, async (t) => {
  const b = project(t, git), title = '글'.repeat(39) + '𠮷', request = `<USER_REQUEST>\n${title}나머지\n</USER_REQUEST>`;
  await b.ask(request);
  assert.equal(b.shots().length, 0);
  assert.equal(b.command('npm run draft'), 'allow');
  const [{ id }] = b.shots();
  b.put('한 줄.md', '중간');
  await b.ask(request + '\n<ADDITIONAL_METADATA>2</ADDITIONAL_METADATA>', 1);
  assert.equal(b.command('npm run publishable'), 'allow');
  b.put('한 줄.md', '마지막');
  mkdirSync(join(b.workspace, '새 폴더'));
  b.put('새 폴더/둘.txt', '추가');
  if (git) b.run('add', '-A');
  await b.ask('/lz undo');
  const list = b.undo();
  assert.ok(list.includes(title) && list.indexOf(title) < list.indexOf('npm run publishable'), list);
  assert.doesNotMatch(list, /나머지|USER_REQUEST/);
  assert.match(list, /\d\d:\d\d.*파일 2개/);
  for (const text of ['/lz undo last', '방금 부탁 전으로 되돌려']) {
    assert.match(await b.ask(text), /BypassSandbox: true.*\nnode .* undo last$/);
    const shown = b.undo('last');
    assert.ok(shown.split('\n').includes(`/lz undo ${id} --yes`), shown);
    assert.match(shown, /한 줄\.md/);
    assert.match(shown, /새 폴더\/둘\.txt/);
    assert.equal(b.call(`undo ${id} --yes`), 'deny');
    assert.equal(b.call('undo last --yes'), 'deny');
    assert.equal(b.get('한 줄.md'), '마지막');
    assert.equal(b.shots().length, 2);
  }
  await b.ask(`/lz undo ${id} --yes`);
  assert.match(b.undo(id, true), /되돌리고/);
  assert.equal(b.get('한 줄.md'), '원고');
  if (git) assert.equal(b.run('show', ':한 줄.md'), '원고');
  assert.deepEqual(readdirSync(b.workspace).filter((name) => name !== '.git'), ['한 줄.md']);
  assert.equal(b.call(`undo ${id} --yes`), 'force_ask');
});

test('an edit alone or a question without tools never picks the preceding request', async (t) => {
  const b = project(t);
  await b.ask('글을 줄여 줘');
  b.command('npm run draft');
  b.put('한 줄.md', '줄임');
  await b.ask('조금 늘려 줘');
  assert.equal(b.tool('write_file', { Path: '한 줄.md', Content: '늘림' }), 'allow');
  b.put('한 줄.md', '늘림');
  for (const text of ['방금 부탁 전으로 되돌려', '/lz undo last']) {
    await b.ask(text);
    const shown = b.undo('last');
    assert.match(shown, /되돌릴 것이 없다/);
    assert.match(shown, /편집 도구/);
    assert.doesNotMatch(shown, /--yes/);
  }
  assert.equal(b.shots().length, 1);
  assert.equal(b.get('한 줄.md'), '늘림');
  await b.ask('다시 정리해 줘');
  b.command('npm run summary');
  b.put('한 줄.md', '정리');
  await b.ask('무슨 뜻이야?');
  await b.ask('/lz undo last');
  assert.match(b.undo('last'), /되돌릴 것이 없다/);
});

test('identical requests have separate starts, child tools stay with the parent, and counts stop at the next request', async (t) => {
  const b = project(t), text = '한 번 더 정리해 줘';
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await b.ask(text);
  b.command('npm run tidy');
  b.put('한 줄.md', '1');
  const [first] = b.shots();
  await b.ask(text);
  b.command('npm run tidy', { conversationId: 'worker', lastUserInput: '내부 지시' });
  const second = b.shots().find((s) => s.id !== first.id);
  b.put('둘.txt', '2');
  b.put('셋.txt', '3');
  await b.ask('/lz undo');
  const list = b.undo(), rows = list.split('\n').filter((row) => row.includes(text));
  assert.equal(rows.length, 2, list);
  assert.match(rows[0], /파일 2개/);
  assert.match(rows[1], /파일 1개/);
  assert.doesNotMatch(list, /내부 지시/);
  await b.ask('/lz undo last');
  const shown = b.undo('last');
  assert.ok(shown.includes(`/lz undo ${second.id} --yes`), shown);
  assert.doesNotMatch(shown, /한 줄\.md/);
});

test('when the first copy expires, a later command cannot stand in for it', async (t) => {
  const b = project(t);
  // Expiry follows the saved time. Do not depend on the resolution of the host clock.
  let tick = Date.now();
  t.mock.method(Date, 'now', () => tick);
  await b.ask('두 번 정리해 줘');
  b.command('npm run first');
  b.put('한 줄.md', '1');
  tick += 2000;
  b.command('npm run second');
  b.put('한 줄.md', '2');
  sweep(b.store, { ...LIMITS, shots: 1 });
  await b.ask('/lz undo last');
  assert.match(b.undo('last'), /되돌릴 것이 없다/);
});

test('only a direct request calls undo last, without turning on /lz checks', async (t) => {
  const b = project(t);
  for (const text of ['/lz undo last', '<USER_REQUEST>\n방금 부탁하기 전으로 되돌려 줘.\n</USER_REQUEST>']) {
    assert.equal(typedLz(text), false);
    assert.match(await b.ask(text), / undo last$/);
  }
  for (const text of ['방금 부탁 전으로 되돌려도 돼?', '“방금 부탁 전으로 되돌려”를 번역해 줘', '/lz undo last --yes', '/lz undo last 사용법']) {
    assert.doesNotMatch(await b.ask(text), /한 번이 전부다/);
  }
});

test('the file count ends with the request, even if the next edit has no copy', async (t) => {
  const b = project(t);
  await b.ask('제목을 바꿔 줘');
  b.command('npm run draft');
  b.tool('write_file', { Path: '한 줄.md', Content: '제목' });
  b.put('한 줄.md', '제목');
  const objects = () => readdirSync(join(b.store, 'objects'), { recursive: true }).sort();
  const before = objects();
  b.stop();
  assert.deepEqual(objects(), before);
  assert.equal(b.shots().length, 1);
  await b.ask('설명도 달아 줘');
  b.tool('write_file', { Path: '설명.md', Content: '뒤의 부탁' });
  b.put('설명.md', '뒤의 부탁');
  await b.ask('/lz undo');
  const list = b.undo();
  assert.match(list, /제목을 바꿔 줘.*파일 1개/);
  assert.match(list, /설명도 달아 줘.*사본 없음/);
});

test('with copies turned off a new request leaves no title and never selects an old copy', async (t) => {
  const b = project(t);
  await b.ask('첫 원고를 정리해 줘');
  b.command('npm run draft');
  b.put('한 줄.md', '변경');
  b.configure({ sandbox: 'off' });
  await b.ask('두 번째 원고를 정리해 줘');
  await b.ask('/lz undo last');
  assert.match(b.undo('last'), /되돌릴 것이 없다/);
  assert.doesNotMatch(readFileSync(join(b.store, 'requests.json'), 'utf8'), /두 번째 원고/);
});

test('the list does not offer approval for an older command after an edit without a copy', async (t) => {
  const b = project(t);
  await b.ask('첫 글을 써 줘');
  b.command('npm run draft');
  const [{ id }] = b.shots();
  b.put('한 줄.md', '초안');
  await b.ask('한 줄 더 써 줘');
  b.tool('write_file', { Path: '한 줄.md', Content: '두 줄' });
  b.put('한 줄.md', '두 줄');
  await b.ask('/lz undo');
  const list = b.undo();
  assert.match(list, /한 줄 더 써 줘.*사본 없음/);
  assert.doesNotMatch(list, /--yes/);
  assert.ok(list.includes(`/lz undo ${id}`));
  await b.ask(`/lz undo ${id}`);
  assert.ok(b.undo(id).includes(`/lz undo ${id} --yes`));
});

test('another chat cannot supply the last request when the CLI has only the host conversation ID', async (t) => {
  const b = project(t);
  await b.ask('첫 창에서 쓴 원고');
  b.command('npm run draft');
  b.put('한 줄.md', '다른 글');
  const other = { ...b, env: { ...b.env, ANTIGRAVITY_AGENT: '1', ANTIGRAVITY_CONVERSATION_ID: 'other' } };
  assert.match(undoCommand(other, 'last'), /되돌릴 것이 없다/);
  assert.doesNotMatch(undoCommand(other), /첫 창에서 쓴 원고|--yes/);
  assert.doesNotMatch(undoCommand({ ...other, env: { ANTIGRAVITY_AGENT: '1' } }, 'last'), /첫 창에서 쓴 원고|--yes/);
});

test('clearing old copies also clears expired titles in a project still in use', async (t) => {
  const b = project(t);
  await b.ask('지난주에 쓴 부탁');
  b.command('npm run draft');
  b.put('한 줄.md', '초안');
  await b.ask('오늘 쓴 부탁');
  b.command('npm run edit');
  const path = join(b.store, 'requests.json'), rows = JSON.parse(readFileSync(path));
  rows[0].at -= 8 * 86400000;
  writeFileSync(path, JSON.stringify(rows));
  clearOld(b.home);
  assert.doesNotMatch(readFileSync(path, 'utf8'), /지난주/);
  assert.match(readFileSync(path, 'utf8'), /오늘/);
});

test('a command from a second chat is not offered for approval in the first chat', async (t) => {
  const b = project(t);
  await b.ask('첫 창 부탁');
  b.command('npm run draft');
  b.put('한 줄.md', '첫 창');
  b.command('npm run edit', { conversationId: 'second', rootConversationId: 'second', lastUserInput: '다른 창 부탁' });
  b.put('한 줄.md', '두 번째 창');
  await b.ask('/lz undo');
  const list = b.undo();
  assert.match(list, /첫 창 부탁.*파일 1개/);
  assert.doesNotMatch(list, /다른 창 부탁|--yes/);
  await b.ask('/lz undo last');
  assert.match(b.undo('last'), /첫 창 부탁/);
});

test('asking for a note does not replace the last work request, and its title hides short passwords', async t => {
  const b = project(t);
  await b.ask('비밀번호=“연습 값” password=abc 문구를 고쳐 줘');
  b.command('npm run draft');
  b.put('한 줄.md', '고침');
  b.stop();
  for (const text of ['이어가기 쪽지 만들어', '/lz note']) {
    await b.ask(text);
    assert.equal(b.call('note'), 'allow');
    b.stop();
  }
  await b.ask('/lz undo last');
  const preview = b.undo('last');
  assert.match(preview, /문구를 고쳐 줘.*첫 사본/);
  assert.match(preview, /한 줄\.md/);
  const requests = readFileSync(join(b.store, 'requests.json'), 'utf8');
  assert.equal(JSON.parse(requests).length, 1);
  assert.doesNotMatch(requests + preview, /연습|abc/);
});

test('undo last is a preview and never turns extra words into an undo-only turn', () => {
  for (const text of ['/lz undo last --yes', '/lz undo last last', '/lz undo last 123']) {
    assert.equal(typedLz(text), true, text);
  }
});

test('previewing a single file from the last request does not create a new request', async t => {
  const b = project(t);
  await b.ask('제목 고쳐 줘');
  b.command('npm run draft');
  b.put('한 줄.md', '새 제목');
  b.stop();
  await b.ask('/lz undo last --show "한 줄.md"');
  assert.equal(b.call('undo last --show "한 줄.md"'), 'allow');
  const diff = undoCommand({ ...b, session: takeSession(b.home, 'undo') }, 'last', { show: '한 줄.md' });
  assert.match(diff, /-원고[\s\S]*\+새 제목/);
  assert.doesNotMatch(diff, /--yes/);
  assert.equal(b.get('한 줄.md'), '새 제목');
});
