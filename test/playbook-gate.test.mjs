import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runsHelper } from '../lib/playbooks.mjs';
import { NEON, ROOT, mark, sandbox } from '../fixtures/kit.mjs';

// The task of the parity case this gate comes from, and what a model wrote for it with no
// playbook in front of it: prose, no labels, no colours, no ratio, English negatives.
const TASK = "I want to generate the opening-day poster with OpenAI's gpt-image-2 image model. Write me the finished prompt and save only that prompt to `PROMPT.txt`.";
const FREEHAND = 'Create a portrait 2:3 opening-day poster for a neighborhood cat cafe. Print exactly three lines of Korean text, without quotation marks. Across the top, set “냥이다방”. No other visible text, logos, signatures or watermarks.\n';
const BY_THE_BOOK = [
  'Scene: 한국어 개업 포스터. 창가 원목 테이블 위에 삼색 고양이 한 마리가 앉아 라테 잔을 내려다본다. 위쪽 3분의 1은 제목 자리로 비워 둔 크림색 벽.',
  'Camera: 아이레벨 정면, 중앙 구도, 얕은 심도로 뒤쪽 선반이 부드럽게 흐려진다.',
  'Lighting: 왼쪽 창에서 드는 따뜻한 자연광, 테이블 위로 길고 부드러운 그림자.',
  'Color grading: 크림 #F6EBD9, 살구 #F2A65A, 짙은 갈색 #4A3426, 민트 #9FD8CB.',
  'Texture/Medium: 무광 종이에 찍은 리소그래프 인쇄 질감, 고운 그레인.',
  'Text-in-image: 상단 중앙 제목 "냥이다방", 하단 부제 "3월 14일 문을 엽니다". 모든 글자는 한 번씩만, 또렷하게.',
  'AR 3:4',
].join('\n');
const LAZYEL = `node "${join(ROOT, 'bin/lazyel')}"`;
// What that model used as its done check: true of its own text, blind to the house rules.
const OWN_CHECK = 'grep -q 냥이다방 PROMPT.txt';

function cli(box, args, input) {
  const addons = join(box.dir, 'addons');
  mkdirSync(addons, { recursive: true });
  const result = spawnSync(process.execPath, [join(ROOT, 'bin/lazyel'), ...args], {
    cwd: box.workspace, encoding: 'utf8', input, env: { ...process.env, LAZYEL_HOME: box.home, LAZYEL_CHECK: '', LAZYEL_ADDONS_DIR: addons },
  });
  return { code: result.status, out: result.stdout };
}
function opened(t, task = TASK) {
  const box = sandbox(t);
  mark(box, 'open', NEON);
  const open = cli(box, ['open', '-'], task);
  assert.equal(open.code, 0, open.out);
  return box;
}
const brief = (box, done, extra = []) => cli(box, ['brief', '--goal', '붙여 넣을 프롬프트', '--scope', 'PROMPT.txt', ...done.flatMap((cmd) => ['--done', cmd]), ...extra]);

test('runsHelper: the done command has to call this CLI with the checker, not just mention it', () => {
  assert.equal(runsHelper(`${LAZYEL} prompt-lint PROMPT.txt`, 'prompt-lint'), true);
  assert.equal(runsHelper(`test -s PROMPT.txt && ${LAZYEL} prompt-lint PROMPT.txt`, 'prompt-lint'), true);
  assert.equal(runsHelper('lazyel prompt-lint PROMPT.txt', 'prompt-lint'), true);
  assert.equal(runsHelper('grep -q prompt-lint notes.md', 'prompt-lint'), false);
  assert.equal(runsHelper(`${LAZYEL} lint PROMPT.txt`, 'prompt-lint'), false);
  assert.equal(runsHelper('echo "lazyel prompt-lint PROMPT.txt"', 'prompt-lint'), false);
});

test('a task with a playbook checker cannot be briefed on a done check of the worker\'s own making', (t) => {
  const box = opened(t);
  writeFileSync(join(box.workspace, 'PROMPT.txt'), FREEHAND);
  const refused = brief(box, [OWN_CHECK]);
  assert.equal(refused.code, 2);
  assert.ok(refused.out.startsWith(`lazyel: 이 일은 길잡이 image-prompt의 검사를 완료 확인에 넣는다: --done '${LAZYEL} prompt-lint <파일>'`), refused.out);
  assert.match(refused.out, /--skip-playbook "<이유>"/);
  assert.match(cli(box, ['status']).out, /\(briefing\)/);

  // With the checker in the brief, the freehand prompt fails the check and the run is not verified.
  const taken = brief(box, [OWN_CHECK, `${LAZYEL} prompt-lint PROMPT.txt`]);
  assert.equal(taken.code, 0, taken.out);
  assert.equal(cli(box, ['check']).code, 1);
  const failed = cli(box, ['report']);
  assert.match(failed.out, /^결과: 실패$/m);
});

test('written by the playbook, the same task ends 확인됨', (t) => {
  const box = opened(t);
  writeFileSync(join(box.workspace, 'PROMPT.txt'), BY_THE_BOOK);
  assert.equal(brief(box, [`${LAZYEL} prompt-lint PROMPT.txt`]).code, 0);
  assert.equal(cli(box, ['check']).code, 0);
  assert.match(cli(box, ['report', '--did', 'PROMPT.txt를 썼다']).out, /^결과: 확인됨$/m);
});

test('the checker can be left out only with a reason, and the report carries it', (t) => {
  const box = opened(t, 'The image model training script crashes on start. Fix `train.py` so the smoke test passes.');
  writeFileSync(join(box.workspace, 'train.py'), 'print("ok")\n');
  writeFileSync(join(box.workspace, 'smoke.mjs'), 'console.log("ok");\n');
  assert.equal(brief(box, ['node smoke.mjs']).code, 2);
  assert.equal(brief(box, ['node smoke.mjs'], ['--skip-playbook', '  ']).code, 2);
  const skipped = brief(box, ['node smoke.mjs'], ['--skip-playbook', '학습 코드를 고치는 일이고 프롬프트 글이 아니다']);
  assert.equal(skipped.code, 0, skipped.out);
  cli(box, ['check']);
  const report = cli(box, ['report', '--did', 'train.py를 고쳤다']);
  assert.match(report.out, /^- 길잡이 image-prompt: 검사 명령을 완료 확인에 넣지 않았다 \(학습 코드를 고치는 일이고 프롬프트 글이 아니다\)$/m);
});

test('a task with no playbook, and a brief with no done check at all, are not held to it', (t) => {
  const plain = opened(t, '실패하는 테스트를 고쳐 줘');
  writeFileSync(join(plain.workspace, 'example.test.mjs'), 'import assert from "node:assert/strict"; assert.equal(1, 2);');
  assert.equal(brief(plain, ['node --test']).code, 0);
  const noCheck = opened(t);
  assert.equal(cli(noCheck, ['brief', '--goal', '붙여 넣을 프롬프트', '--scope', 'PROMPT.txt', '--no-check', '사람이 눈으로 본다']).code, 0);
});

test('an expected rejection remains a negative control and cannot satisfy the required helper', t => {
  const box = opened(t);
  writeFileSync(join(box.workspace, 'PROMPT.txt'), FREEHAND);
  const command = `${LAZYEL} prompt-lint PROMPT.txt`;
  assert.equal(brief(box, [command], ['--expect','1']).code, 2);
  assert.equal(brief(box, [command], ['--expect','1','--done',`${LAZYEL} prompt-lint good.txt`,'--expect','0']).code, 0);
});
