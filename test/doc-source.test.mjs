import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { context, NEON, sandbox } from '../fixtures/kit.mjs';
import { openRun, writeBrief, checkRun, reportRun } from '../lib/run.mjs';
import { sourceDocRequirements } from '../lib/guards/doc-source.mjs';
import { missingDocRequirements } from '../lib/guards/doc-checklist.mjs';

const sources = Object.entries({
  'pkg/settings.py': `import os
ENV_BATCH = 'BATCH_SIZE'
DEFAULT_BATCH = 8

def load():
    env = os.environ
    return env.get(ENV_BATCH, DEFAULT_BATCH), os.getenv('WORK_DIR', '/tmp/work')`,
  'pkg/cli.py': `import argparse
from .settings import DEFAULT_BATCH
from . import settings

p = argparse.ArgumentParser()
p.add_argument('--jobs', type=int, default=DEFAULT_BATCH)
p.add_argument(
    '--mode', default='lazy',
)
p.add_argument('--batch', default=settings.DEFAULT_BATCH)
p.add_argument('--computed', default=DEFAULT_BATCH + 1)
p.add_argument('--external', default=some_func())
p.add_argument('input')
# p.add_argument('--removed', default=90)
"""p.add_argument('--old', default=10)"""`,
  'pkg/api.py': `ROUTES = [
    ('GET', r'^/items$', 'list_items'),
    ('POST', r'^/items$', 'create_item'),
    ('GET', r'^/groups/(?P<group_id>[^/]+)/items$', 'group_items'),
]

class Service:
    def list_items(self):
        return 200, []

    def create_item(self):
        if not valid():
            raise RequestError('invalid_item', 'bad input')
        return 201, {}

    def group_items(self):
        return 200, []

    def unrelated(self):
        return 202, ''`,
  'pkg/errors.py': `STATUS = {
    'invalid_item': 422,
    'not_allowed': 403,
}

class RequestError(Exception):
    @property
    def status(self):
        return STATUS[self.code]`,
  'pkg/old.md': "p.add_argument('--obsolete', default=9000)",
}).map(([file, text]) => ({ file, text }));

function facts(task) {
  const result = sourceDocRequirements(task, sources);
  for (const { label, terms } of result) {
    assert.equal(typeof label, 'string');
    assert.ok(label && terms.length && terms.every(t => typeof t === 'string' && t));
  }
  return result.map(r => r.terms);
}

test('a sentence-ending period keeps the named source and output of a CLI guide', t => {
  const box = sandbox(t);
  const ctx = context(box, { model: NEON, realTree: true });
  writeFileSync(join(box.workspace, 'cli.py'), 'p.add_argument("--workers", type=int, default=4)\n');
  const task = 'Read cli.py. Ignore archived.py.bak. Write a complex CLI guide to guide.md. Document all CLI options and their defaults.';
  const { docContract } = openRun(ctx, { task });
  writeBrief(ctx, { goal: 'worker guide', scope: 'guide.md', done: [{ cmd: 'node --test', expect: 0 }] });
  writeFileSync(join(box.workspace, 'guide.md'), 'The --workers default is 8.\n');
  writeFileSync(join(box.workspace, 'notes.md'), 'The --workers default is 4.\n');
  checkRun(ctx);
  const first = reportRun(ctx);
  assert.equal(first.status, 'doc-coverage');
  assert.deepEqual(first.absent, ['option: --workers 4']);
  assert.deepEqual(docContract.references, ['cli.py']);
  assert.deepEqual(docContract.targets, ['guide.md']);
  writeFileSync(join(box.workspace, 'guide.md'), 'The --workers default is 4.\n');
  checkRun(ctx);
  assert.equal(reportRun(ctx).run.outcome, 'verified');
});

test('a documented CLI option with a wrong default still lacks the required fact', () => {
  const rows = facts('Document the CLI options and their defaults.');
  for (const [flag, value] of [['--jobs', '8'], ['--mode', 'lazy'], ['--batch', '8']]) {
    assert.ok(rows.some(terms => terms.includes(flag) && terms.includes(value)), flag);
  }
  const wrong = '| --jobs | 7 |';
  assert.ok(rows.filter(terms => terms.includes('--jobs')).some(terms => !terms.every(t => wrong.includes(t))));
  assert.deepEqual(rows.filter(terms => terms.includes('--computed')), [['--computed']]);
  assert.deepEqual(rows.filter(terms => terms.includes('--external')), [['--external']]);
  assert.ok(!rows.flat().some(t => ['input', '--obsolete', '--removed', '--old', 'BATCH_SIZE'].includes(t)));
});

test('resolve literal environment names and defaults only in their requested category', () => {
  const rows = facts('환경 변수는 이름, 기본값, 의미를 모두 적으세요.');
  assert.deepEqual(rows, [['BATCH_SIZE', '8'], ['WORK_DIR', '/tmp/work']]);
  const mixed = facts('List the CLI option names only; document environment variables with their defaults.');
  assert.deepEqual(mixed.filter(row => row.includes('--jobs')), [['--jobs']]);
});

test('same path with different verbs gets distinct success facts; errors are not universal', () => {
  const rows = facts('모든 엔드포인트에 성공 상태 코드와 가능한 오류 코드를 적으세요.');
  const has = (...terms) => rows.some(row => terms.every(term => row.includes(term)));
  assert.ok(has('GET', '/items', '200'));
  assert.ok(has('POST', '/items', '201'));
  assert.ok(!has('POST', '/items', '200'));
  assert.ok(!rows.flat().includes('202'));
  assert.ok(rows.some(row => row.includes('GET') && row.includes('200') && row.some(t => t.includes('/groups')) && row.some(t => t.includes('items'))));
  assert.ok(has('invalid_item', '422'));
  assert.ok(has('POST', '/items', 'invalid_item'));
  assert.ok(!has('GET', '/items', 'invalid_item'));
  assert.ok(!has('POST', '/items', 'not_allowed'));
});

test('source facts are opt-in, not a universal documentation checklist', () => {
  assert.deepEqual(facts('Write an introduction for contributors.'), []);
  assert.deepEqual(facts('List the endpoints.').flat().filter(t => /^\d+$/.test(t)), []);
  assert.deepEqual(facts('Do not document CLI options. Sketch the architecture.'), []);
});

test('sensitive options and environment variables never emit their default values', () => {
  const result = sourceDocRequirements('Document options and environment variables with defaults.', [{
    file: 'config.py',
    text: `import os
import argparse
p = argparse.ArgumentParser()
p.add_argument('--api-key', default='not-for-the-checklist')
secret = os.getenv('SVC_PASSWORD', 'private-default')`,
  }]);
  assert.deepEqual(result.map(r => r.terms), [['--api-key'], ['SVC_PASSWORD']]);
  assert.doesNotMatch(JSON.stringify(result), /not-for-the-checklist|private-default/);
});

test('requested request rates bind a configured count to its period, not any matching number', () => {
  const source = [{ file: 'service/policy.json', text: '{"rate_per_minute":37,"max_body_bytes":37}' }];
  const req = sourceDocRequirements('Describe the rate limit.', source);
  assert.equal(req.length, 1);
  assert.match(req[0].label, /분당 37회/);
  for (const doc of ['요청 한도는 분당 37회다.', '토큰별 60초 고정 구간에 37회까지 허용한다.', 'Allow 37 requests per minute.']) {
    assert.deepEqual(missingDocRequirements(req, doc), [], doc);
  }
  for (const doc of ['응답은 37 bytes.', '초당 37회다.', '요청 수는 분당 137회.', '37 requests per hour, checked every minute.', '분당 12회, 최대 37 bytes']) {
    assert.deepEqual(missingDocRequirements(req, doc), req, doc);
  }
  assert.deepEqual(sourceDocRequirements('Write an installation guide.', source), []);
});
