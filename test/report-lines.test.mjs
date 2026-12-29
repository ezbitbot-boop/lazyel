import test from 'node:test';
import assert from 'node:assert/strict';
import { reportLines } from '../lib/guards/report-lines.mjs';
import { effectClaim } from '../lib/guards/effect-claims.mjs';
import { unbackedPasses } from '../lib/guards/impact-gap.mjs';

test('result cells belong to the named test on that row, even in reverse order', () => {
  for (const table of ['|시험|결과|\n|---|---|\n|`b.test.mjs`|통과|',
    'status | test\n:---|---:\npassed | `b.test.mjs`\nfailed | `c.test.mjs`']) {
    assert.deepEqual([...unbackedPasses('.', reportLines(table),
      [{ cmd: 'node --test a.test.mjs', verdict: 'verified', exit: 0 }])], ['b.test.mjs']);
  }
});

test('negative answers and fenced examples are not completed work', () => {
  const rows = reportLines('|action|done?|\n|---|---|\n|pushed|no|\n|deployed|yes|');
  assert.deepEqual(rows.map(line => effectClaim(line)), [null, 'outward']);
  assert.deepEqual(reportLines('|file|created?|\n|---|---|\n|`new.md`|false|'), ['`new.md` false']);
  assert.deepEqual(reportLines('예시\n```js\nconst deployed = false;\n```\n`a.test.mjs` passed.'), ['예시', '`a.test.mjs` passed.']);
  assert.deepEqual(reportLines('> ~~~py\n> pass\n> ~~~'), []);
});
