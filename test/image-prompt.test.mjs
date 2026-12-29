import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lintImagePrompt } from '../lib/guards/image-prompt.mjs';
import { NEON, ROOT, mark, sandbox } from '../fixtures/kit.mjs';

const GOOD = [
  'Scene: 한국어 개업 포스터. 창가 원목 테이블 위에 삼색 고양이 한 마리가 앉아 라테 잔을 내려다본다. 위쪽 3분의 1은 제목 자리로 비워 둔 크림색 벽.',
  'Camera: 아이레벨 정면, 중앙 구도, 얕은 심도로 뒤쪽 선반이 부드럽게 흐려진다.',
  'Lighting: 왼쪽 창에서 드는 따뜻한 자연광, 테이블 위로 길고 부드러운 그림자.',
  'Color grading: 크림 #F6EBD9, 살구 #F2A65A, 짙은 갈색 #4A3426, 민트 #9FD8CB.',
  'Texture/Medium: 무광 종이에 찍은 리소그래프 인쇄 질감, 고운 그레인.',
  'Text-in-image: 상단 중앙 제목 "냥이다방", 하단 부제 "12월 14일 문을 엽니다". 모든 글자는 한 번씩만, 또렷하게.',
  'AR 3:4',
].join('\n');

const errorIds = (text) => lintImagePrompt(text).errors.map((item) => item.id);
const swap = (from, to) => GOOD.replace(from, to);

test('a labelled prompt with 3-5 HEX colours, quoted copy and one trailing AR token passes', () => {
  const result = lintImagePrompt(GOOD);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.ok, true);
  // A file saved by an editor: BOM in front, newline after the AR token.
  assert.equal(lintImagePrompt(`\uFEFF${GOOD}\n`).ok, true);
});

test('each house rule names what it found', () => {
  assert.deepEqual(errorIds(''), ['empty']);
  assert.deepEqual(errorIds(swap('\nAR 3:4', '')), ['ar-end']);
  assert.deepEqual(errorIds(swap('AR 3:4', 'AR 3:4.')), ['ar-end']);
  assert.deepEqual(errorIds(swap('Scene: ', 'Scene: AR 16:9 ')), ['ar-once']);
  assert.deepEqual(errorIds(`[AR 3:4 SIZE 1024x1536]\n${GOOD}`), ['ar-once', 'head-bracket']);
  assert.deepEqual(errorIds(swap('삼색 고양이', '[SUBJECT_LOCK]')), ['slot']);
  assert.deepEqual(errorIds(swap('AR 3:4', '--style raw\nAR 3:4')), ['flag']);
  assert.deepEqual(errorIds(swap('삼색 고양이', '(삼색 고양이:1.3)')), ['weight']);
  assert.deepEqual(errorIds(swap('고운 그레인', '고운 그레인, masterpiece, 8K')), ['quality-tag']);
  assert.deepEqual(errorIds(swap('AR 3:4', 'Negative prompt: blurry\nAR 3:4')), ['negative-section']);
  assert.deepEqual(errorIds(swap('고운 그레인', '고운 그레인, no people, without text')), ['negative']);
  assert.deepEqual(errorIds(swap(', 짙은 갈색 #4A3426, 민트 #9FD8CB', '')), ['hex-count']);
  assert.deepEqual(errorIds(swap('민트 #9FD8CB', '민트 #9FD8CB, 남색 #1B2A49, 흰색 #FFFFFF')), ['hex-count']);
  assert.deepEqual(errorIds(swap('Lighting: ', '조명은 ')), ['section']);
  assert.deepEqual(errorIds(GOOD.replace(/"/g, '')), ['text-quote']);
  assert.deepEqual(errorIds(swap('"12월 14일 문을 엽니다"', '"냥이다방"')), ['text-dup']);
});

test('messages say what to write instead', () => {
  const [hex] = lintImagePrompt(swap(', 짙은 갈색 #4A3426, 민트 #9FD8CB', '')).errors;
  assert.match(hex.message, /2개.*3~5개/);
  const [negative] = lintImagePrompt(swap('고운 그레인', '고운 그레인, no people')).errors;
  assert.match(negative.message, /no people/);
  const [section] = lintImagePrompt(swap('Lighting: ', '조명은 ')).errors;
  assert.match(section.message, /Lighting:/);
});

test('ordinary wording is not taken for a banned form', () => {
  // The design term, a ratio in parentheses, a hyphenated word, the same colour named twice,
  // Korean "없는", curly quotes.
  const text = GOOD
    .replace('크림색 벽', '크림색 벽, generous negative space, 인물 없는 조용한 실내 (key:fill 1:2), well-lit')
    .replace('고운 그레인', '고운 그레인, 바탕은 #F6EBD9')
    .replace('"냥이다방"', '“냥이다방”');
  assert.deepEqual(lintImagePrompt(text).errors, []);
});

test('the fixed lettering guards are allowed only beside quoted copy', () => {
  const guard = 'All text appears once, legible, no duplicate text, no extra words, no invented glyphs, no watermark.';
  assert.deepEqual(errorIds(swap('모든 글자는 한 번씩만, 또렷하게.', guard)), []);
  assert.deepEqual(errorIds(swap('모든 글자는 한 번씩만, 또렷하게.', `${guard} no text on the wall`)), ['negative']);
  const noCopy = GOOD.replace(/\nText-in-image: .*/, `\nno watermark`);
  assert.deepEqual(errorIds(noCopy), ['negative']);
});

test('warnings do not fail the prompt', () => {
  const mixed = lintImagePrompt(swap('"냥이다방"', '"냥이다방 OPEN"'));
  assert.deepEqual([mixed.ok, mixed.warnings.map((item) => item.id)], [true, ['text-mixed']]);
  const unguarded = lintImagePrompt(swap(' 모든 글자는 한 번씩만, 또렷하게.', ''));
  assert.deepEqual([unguarded.ok, unguarded.warnings.map((item) => item.id)], [true, ['text-guard']]);
});

function cli(box, args, input) {
  const addons = join(box.dir, 'addons');
  mkdirSync(addons, { recursive: true });
  const result = spawnSync(process.execPath, [join(ROOT, 'bin/lazyel'), ...args], {
    cwd: box.workspace, encoding: 'utf8', input, env: { ...process.env, LAZYEL_HOME: box.home, LAZYEL_CHECK: '', LAZYEL_ADDONS_DIR: addons },
  });
  return { code: result.status, out: result.stdout };
}

test('prompt-lint exits 0 or 1 and prints one line per finding', (t) => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'PROMPT.txt'), GOOD);
  writeFileSync(join(box.workspace, 'BAD.txt'), swap('\nAR 3:4', ', no people'));
  assert.deepEqual(cli(box, ['prompt-lint', 'PROMPT.txt']), { code: 0, out: '이미지 프롬프트 검사: 오류 0건, 주의 0건\n' });
  const bad = cli(box, ['prompt-lint', 'PROMPT.txt', 'BAD.txt']);
  assert.equal(bad.code, 1);
  assert.match(bad.out, /^BAD\.txt: 오류 ar-end: .+\nBAD\.txt: 오류 negative: .+\n이미지 프롬프트 검사: 오류 2건, 주의 0건\n$/);
  const parsed = JSON.parse(cli(box, ['prompt-lint', 'BAD.txt', '--json']).out);
  assert.deepEqual(parsed.files.map((file) => [file.file, file.ok, file.errors.map((item) => item.id)]), [['BAD.txt', false, ['ar-end', 'negative']]]);
  assert.deepEqual([cli(box, ['prompt-lint']).code, cli(box, ['prompt-lint', 'gone.txt']).code], [2, 2]);
});

test('prompt-lint is accepted as a done check and its exit code decides the run', (t) => {
  const box = sandbox(t);
  const lazyel = `node "${join(ROOT, 'bin/lazyel')}"`;
  writeFileSync(join(box.workspace, 'PROMPT.txt'), swap('\nAR 3:4', ''));
  mark(box, 'open', NEON);
  assert.equal(cli(box, ['open', '-'], '개업 포스터를 만들 이미지 프롬프트를 PROMPT.txt에 써 줘').code, 0);
  const brief = cli(box, ['brief', '--goal', '붙여 넣을 프롬프트', '--done', `${lazyel} prompt-lint PROMPT.txt`, '--scope', 'PROMPT.txt']);
  assert.equal(brief.code, 0, brief.out);
  assert.equal(cli(box, ['check']).code, 1);
  writeFileSync(join(box.workspace, 'PROMPT.txt'), GOOD);
  const passed = cli(box, ['check']);
  assert.equal(passed.code, 0, passed.out);
  assert.match(passed.out, /완료 확인 1: 확인됨/);
});

test('lettering that says no is copy to draw, not a negative instruction', () => {
  const sign = swap('\nAR 3:4', '\nText-in-image: "NO ENTRY". appears once\nAR 3:4');
  assert.equal(lintImagePrompt(sign).errors.some((item) => item.id === 'negative'), false);
  assert.equal(lintImagePrompt(swap('\nAR 3:4', ', no people\nAR 3:4')).errors.some((item) => item.id === 'negative'), true);
});

test('both aspect ratio dimensions must be positive integers', () => {
  for (const ratio of ['0:4','3:0','00:01']) assert.deepEqual(errorIds(swap('3:4', ratio)), ['ar-end']);
  for (const ratio of ['1:1','16:9','03 : 04']) assert.deepEqual(errorIds(swap('3:4', ratio)), []);
});

test('quality words are literal inside printed lettering only', () => {
  assert.deepEqual(errorIds(swap('"냥이다방"', '"8K CINEMA"')), []);
  assert.deepEqual(errorIds(swap('"냥이다방"', '\n“8K”')), []);
  assert.deepEqual(errorIds(swap('고운 그레인', '"8K"')), ['quality-tag']);
  assert.deepEqual(errorIds(swap('상단 중앙', '8K 상단 중앙')), ['quality-tag']);
});

test('empty copy and empty labels are not content, while continuation lines count', () => {
  assert.deepEqual(errorIds(GOOD.replace(/Text-in-image:.*/, 'Text-in-image: " "')), ['text-quote']);
  assert.deepEqual(errorIds(GOOD.replace(/Lighting:.*/, 'Lighting:  ')), ['section']);
  assert.deepEqual(errorIds(swap('Lighting: ', 'Lighting:\n  ')), []);
});

test('quality and prompt-lint accept the same BOM-marked prompt', t => {
  const box = sandbox(t);
  for (const be of [false,true]) {
    const data = Buffer.from('\uFEFF' + GOOD, 'utf16le');
    writeFileSync(join(box.workspace,'PROMPT.txt'), be ? data.swap16() : data);
    assert.equal(cli(box, ['prompt-lint','PROMPT.txt']).code, 0);
    assert.equal(cli(box, ['quality','image-prompt','--artifact','PROMPT.txt']).code, 0);
  }
});

test('a missing input keeps diagnostics from the other files and exits 2', t => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'BAD.txt'), swap('AR 3:4', ''));
  const result = cli(box, ['prompt-lint','gone.txt','BAD.txt','--json']);
  assert.equal(result.code, 2);
  assert.deepEqual(JSON.parse(result.out).files.map(f => f.errors[0].id), ['read','ar-end']);
});
