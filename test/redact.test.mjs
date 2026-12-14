import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { redactSecrets } from '../lib/guards/redact.mjs';
import { checkRun, openRun, recordStep, reportRun, writeBrief } from '../lib/run.mjs';
import { context, fakeExec, sandbox } from '../fixtures/kit.mjs';

// Shapes only, built at run time so no token-looking literal sits in the repository.
const GH = `ghp_${'A1b2C3d4E5'.repeat(4)}`;
const JWT = `eyJ${'hbGciOiJIUzI1'}.${'eyJzdWIiOiIxMjM0'}.${'SflKxwRJSMeKKF2Q'}`;

test('only the secret value is masked; the key and ordinary numbers stay', () => {
  const { text, count } = redactSecrets(`auth ${GH}\nAuthorization: Bearer ${'x'.repeat(24)}\npassword="hunter22" tokens=118823\njwt ${JWT}`);
  assert.equal(count, 4);
  assert.equal(text, 'auth [가림]\nAuthorization: Bearer [가림]\npassword="[가림]" tokens=118823\njwt [가림]');
  assert.deepEqual(redactSecrets('pass 505, fail 0, 2.5s'), { text: 'pass 505, fail 0, 2.5s', count: 0 });
});

test('check logs, step records and the report never hold the token, and the report counts them', (t) => {
  const box = sandbox(t);
  const ctx = context(box, { exec: fakeExec([{ exit: 0, output: `using ${GH}\nok\n` }]) });
  const opened = openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  const checked = checkRun(ctx);
  recordStep(ctx, { name: 'deploy', receipt: `url with token=${'s3cr3tvalue'}` });
  const { report } = reportRun(ctx, { did: [`password=${'hunter22'} 로 로그인을 고쳤다`] });

  const written = [
    readFileSync(join(opened.dir, checked.results[0].log), 'utf8'),
    readFileSync(join(opened.dir, 'steps.jsonl'), 'utf8'),
    readFileSync(join(opened.dir, 'run.json'), 'utf8'),
    readFileSync(join(opened.dir, 'report.md'), 'utf8'),
  ].join('\n');
  for (const secret of [GH, 's3cr3tvalue', 'hunter22']) assert.equal(written.includes(secret), false, secret);
  assert.match(report.text, /\n비밀값 가림: 3개 \(확인 로그·실행 기록·보고\)\n확인하지 못한 것/);
});
