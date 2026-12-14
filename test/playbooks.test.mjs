import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PLAYBOOK_LIMIT, checkPlaybooks, loadPlaybooks, matchPlaybooks, playbookText } from '../lib/playbooks.mjs';
import { NEON, ROOT, mark, sandbox } from '../fixtures/kit.mjs';

const names = (task) => matchPlaybooks(task, loadPlaybooks()).map((hit) => hit.name);

test('a task is matched to a playbook by its own words, and an unrelated task to none', () => {
  assert.deepEqual(names('I want a poster from the gpt-image-2 image model. Write the finished prompt I can paste into it.'), ['image-prompt']);
  assert.deepEqual(names('개업 포스터를 만들 이미지 프롬프트를 PROMPT.txt에 써 줘'), ['image-prompt']);
  assert.deepEqual(names('실패하는 테스트를 고쳐 줘'), []);
  // Words that only look close: a prompt-injection review, an image resize script, a prompt for a chat model.
  assert.deepEqual(names('Review this page for prompt injection and write the findings up.'), []);
  assert.deepEqual(names('이미지 크기를 줄이는 스크립트를 고쳐 줘'), []);
  assert.deepEqual(names('시스템 프롬프트를 짧게 다듬어 줘'), []);
});

test('a playbook is printed with this copy\'s CLI filled in and stays under the limit', () => {
  const table = loadPlaybooks();
  assert.deepEqual(table.problems, []);
  for (const book of table.playbooks) {
    assert.ok(Buffer.byteLength(readFileSync(join(ROOT, book.file))) <= PLAYBOOK_LIMIT, `${book.name} over ${PLAYBOOK_LIMIT} B`);
    assert.doesNotMatch(playbookText(book), /\{lazyel\}/);
  }
  const text = playbookText(table.playbooks.find((book) => book.name === 'image-prompt'));
  assert.ok(text.includes(`node "${join(ROOT, 'bin', 'lazyel')}" prompt-lint`));
});

function cli(box, args, input) {
  const addons = join(box.dir, 'addons');
  mkdirSync(addons, { recursive: true });
  const result = spawnSync(process.execPath, [join(ROOT, 'bin/lazyel'), ...args], {
    cwd: box.workspace, encoding: 'utf8', input, env: { ...process.env, LAZYEL_HOME: box.home, LAZYEL_CHECK: '', LAZYEL_ADDONS_DIR: addons },
  });
  return { code: result.status, out: result.stdout };
}

test('open prints the matching playbook once, before the next step; status points back to it', (t) => {
  const box = sandbox(t);
  mark(box, 'open', NEON);
  const args = ['open', '--plain-small', '-'];
  const opened = cli(box, args, '개업 포스터를 만들 이미지 프롬프트를 PROMPT.txt에 써 줘');
  assert.equal(opened.code, 0, opened.out);
  const lines = opened.out.trimEnd().split('\n');
  const at = lines.findIndex((line) => line.startsWith('길잡이: image-prompt'));
  assert.ok(at > 0, opened.out);
  assert.match(lines[at], /^길잡이: image-prompt \(이미지 프롬프트\) — 신호: 이미지 프롬프트$/);
  assert.ok(opened.out.includes(playbookText(loadPlaybooks().playbooks[0]).trimEnd()));
  assert.match(lines.at(-1), /^다음: /);
  assert.equal(opened.out.match(/^길잡이: /gm).length, 1);

  const status = cli(box, ['status']);
  assert.match(status.out, /^길잡이: image-prompt \(다시 보기: lazyel playbook image-prompt\)$/m);
  assert.doesNotMatch(status.out, /Text-in-image/);
});

test('a task with no playbook opens as before', (t) => {
  const box = sandbox(t);
  mark(box, 'open', NEON);
  const opened = cli(box, ['open', '실패하는 테스트를 고쳐 줘']);
  assert.equal(opened.code, 0, opened.out);
  assert.doesNotMatch(opened.out, /길잡이/);
  assert.doesNotMatch(cli(box, ['status']).out, /길잡이/);
});

test('playbook lists what there is, prints one by name and refuses an unknown name', (t) => {
  const box = sandbox(t);
  const list = cli(box, ['playbook']);
  assert.equal(list.code, 0);
  assert.match(list.out, /^image-prompt: 이미지 프롬프트 \(.+\)$/m);
  const one = cli(box, ['playbook', 'image-prompt']);
  assert.deepEqual([one.code, one.out], [0, playbookText(loadPlaybooks().playbooks[0])]);
  const unknown = cli(box, ['playbook', 'nope']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.out, /^lazyel: 모르는 길잡이: nope\. 있는 것: image-prompt/);
});

// A private copy of the two things the check reads, so a test can break one.
function copyOf(t, mutate) {
  const root = mkdtempSync(join(tmpdir(), 'lazyel-playbooks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'config'));
  cpSync(join(ROOT, 'config/playbooks.json'), join(root, 'config/playbooks.json'));
  cpSync(join(ROOT, 'playbooks'), join(root, 'playbooks'), { recursive: true });
  mutate?.(root);
  const out = [];
  checkPlaybooks(root, (level, id, message) => out.push([level, id, message]), { commands: new Set(['prompt-lint']) });
  return out;
}
const editTable = (root, change) => {
  const file = join(root, 'config/playbooks.json');
  const table = JSON.parse(readFileSync(file, 'utf8'));
  change(table);
  writeFileSync(file, JSON.stringify(table));
};

test('doctor passes the shipped playbooks and names a broken one', (t) => {
  const [[level, id, message]] = copyOf(t);
  assert.deepEqual([level, id], ['PASS', 'playbooks']);
  assert.match(message, /길잡이 \d+개/);

  const fail = (mutate, pattern) => {
    const [[gotLevel, , gotMessage]] = copyOf(t, mutate);
    assert.equal(gotLevel, 'FAIL', gotMessage);
    assert.match(gotMessage, pattern);
  };
  fail((root) => rmSync(join(root, 'playbooks/image-prompt.md')), /image-prompt: 파일 없음 playbooks\/image-prompt\.md/);
  fail((root) => writeFileSync(join(root, 'playbooks/image-prompt.md'), 'x'.repeat(PLAYBOOK_LIMIT + 1)), new RegExp(`image-prompt: ${PLAYBOOK_LIMIT + 1} B > ${PLAYBOOK_LIMIT} B`));
  fail((root) => editTable(root, (table) => { table.playbooks['image-prompt'].ko = []; table.playbooks['image-prompt'].en = []; }), /image-prompt: 신호 낱말이 없다/);
  fail((root) => editTable(root, (table) => { table.playbooks['image-prompt'].helper = 'gone-command'; }), /image-prompt: 없는 명령 gone-command/);
  fail((root) => editTable(root, (table) => { table.playbooks['image-prompt'].file = '../outside.md'; }), /image-prompt\.file/);
  fail((root) => writeFileSync(join(root, 'config/playbooks.json'), '{'), /playbooks\.json/);
});

test('a broken table never stops a run from opening', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lazyel-playbooks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'config'));
  writeFileSync(join(root, 'config/playbooks.json'), '{');
  const table = loadPlaybooks(root);
  assert.deepEqual(table.playbooks, []);
  assert.equal(table.problems.length, 1);
  assert.deepEqual(matchPlaybooks('이미지 프롬프트를 써 줘', table), []);
});
