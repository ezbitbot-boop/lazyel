import test from 'node:test';
import assert from 'node:assert/strict';
import { missingDocRequirements, taskDocRequirements } from '../lib/guards/doc-checklist.mjs';

const topics = (task) => taskDocRequirements(task, []).map((r) => r.terms.join(' '));

test('extracts explicitly requested topics, not context, examples or exclusions', () => {
  assert.deepEqual(topics('Read `src/worker.py`. Document retries, concurrency, and dead letters. Do not document `old_mode`. Save as `guide.md`. Use Markdown.'), ['retries', 'concurrency', 'dead letters']);
  assert.deepEqual(topics('Cover:\n- `QUEUE_MAX`\n- `--batch`\n- Exclude `legacy`.\n\nFor example: `sample`. '), ['QUEUE_MAX', '--batch']);
  assert.deepEqual(topics('The guide must explain retries and dead letters.'), ['retries', 'dead letters']);
  assert.deepEqual(topics('Write `guide.md` covering `--jobs`, retries, and limits. Include `MODE` (e.g. `test`).'), ['--jobs', 'retries', 'limits', 'MODE']);
  assert.deepEqual(topics('Include `--fast`, but do not mention `--old`.'), ['--fast']);
});

test('Korean prose and lists retain named topics without grammatical particles', () => {
  assert.deepEqual(topics('`input.py`를 읽고 재시도, 동시성 및 데드레터를 설명하세요. `구버전`은 언급하지 마세요.'), ['재시도', '동시성', '데드레터']);
  assert.deepEqual(topics('재시도, 동시성, 데드레터를 다루는 문서를 작성하세요.'), ['재시도', '동시성', '데드레터']);
  assert.deepEqual(topics('모든 명령에 가능한 오류 코드를 적으세요.'), []);
  assert.deepEqual(topics('필수 항목:\n- 재시도\n- `--batch`\n\n`README.md`로 저장하세요.'), ['재시도', '--batch']);
});

test('uses only requested template structure, tests real section content', () => {
  const templates = [{ file: 'layout.md', text: '# Example title\n## Setup\n<!-- Author: mention `dummy`. -->\n```md\n## Example heading\n```\n## Limits' }];
  assert.deepEqual(taskDocRequirements('Read `layout.md` for background.', templates), []);
  const req = taskDocRequirements('Use the section headings from `layout.md`.', templates);
  assert.deepEqual(req.map((r) => r.terms), [['Setup'], ['Limits']]);
  assert.deepEqual(missingDocRequirements(req, '## Setup\n<!-- explanation -->\n## Limits\nFour workers maximum.'), [req[0]]);
  assert.deepEqual(missingDocRequirements(req, '## Setup\nRun `init`.\n## Limits\nFour workers maximum.'), []);
  assert.deepEqual(missingDocRequirements(req, '## Setup\n### Install\nRun `init`.\n## Limits\nFour workers maximum.'), []);
});

test('matches complete tokens and local factual relationships, not isolated mentions', () => {
  const req = [{ label: 'worker limit', terms: ['--concurrency', '4'] }];
  for (const body of ['--concurrency-mode = 4', '--concurrency = 40', '--concurrency = 0.4', '--concurrency\n\nUnrelated: 4', '<!-- --concurrency = 4 -->', '| --concurrency | count |\n| timeout | 4 |', '- --concurrency\n- Timeout: 4']) {
    assert.deepEqual(missingDocRequirements(req, body), req, body);
  }
  for (const body of ['| `--concurrency` | 4 |', '### `--concurrency`\n\nDefaults to 4.', '`--concurrency`의 기본값은\n4입니다.']) {
    assert.deepEqual(missingDocRequirements(req, body), [], body);
  }
});

test('integer-valued source floats match equivalent documented integers, not decimal fragments', () => {
  const req = [{ label: 'timeout', terms: ['timeout', '300.0'] }];
  assert.deepEqual(missingDocRequirements(req, 'timeout: 300 seconds'), []);
  assert.deepEqual(missingDocRequirements(req, 'timeout: 300.5 seconds'), req);
});

test('later endpoint paragraphs retain their own method and route, never a sibling’s', () => {
  const req = [
    { kind: 'endpoint', label: 'creation', terms: ['POST', '/runs', '201'] },
    { kind: 'endpoint', label: 'duplicate', terms: ['POST', '/runs', 'duplicate_run'] },
    { kind: 'endpoint', label: 'reading', terms: ['GET', '/runs', '200'] },
  ];
  const doc = '### POST /runs\n\nTakes a JSON object.\n\n#### Responses\n\nSuccess: 201.\n\nErrors: duplicate_run.\n\n### GET /runs\n\nNo body required.\n\nSuccess: 200.';
  assert.deepEqual(missingDocRequirements(req, doc), []);
  const moved = doc.replace('Errors: duplicate_run.', '') + '\n\nErrors: duplicate_run.';
  assert.deepEqual(missingDocRequirements(req, moved), [req[1]]);
  const outside = doc.replace('Success: 201.', '') + '\n\n## Appendix\n\nSuccess: 201.';
  assert.deepEqual(missingDocRequirements(req, outside), [req[0]]);
});
