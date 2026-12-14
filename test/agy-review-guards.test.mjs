// Field reports and AGY-REVIEW-2 findings on the guards, each reproduced before it was fixed.

import test from 'node:test';
import assert from 'node:assert/strict';
import { assessCommand } from '../lib/guards/destructive.mjs';

const ctx = { cwd: '/work/project', workspaces: ['/work/project'] };

// agy conversation f888445d: an inline script with a `//` comment was refused as naming the root.
test('a // comment in inline code is not the root folder', () => {
  const script = `node -e '
const { loadBooks } = require("./src/books");
const asOf = "2026-12-01";

// Reference implementation matching pre-refactor logic (with spec 4.2 cap from #31)
function oldLoanFee(loan, book) { return loan.status === "lost" ? book.price : 0; } // per loan
console.log(loadBooks().length / 2);
'`;
  const commented = assessCommand(script, ctx);
  assert.equal(commented.decision, 'ask', commented.reason);
  assert.equal(commented.rule, 'inline-code');
  assert.equal(assessCommand('node -e "run(); // done"', ctx).decision, 'ask');
  assert.equal(assessCommand('node -e "a /// b"', ctx).decision, 'ask');
  // Named as a path, the same two slashes are still the root.
  for (const line of [
    `node -e "require('fs').rmSync('//', { recursive: true })"`,
    'node -e "wipe(`//`)"',
    'node -e "run(x)" --dir //',
    'python3 -c "import shutil; shutil.rmtree(p)" //',
  ]) {
    const named = assessCommand(line, ctx);
    assert.equal(named.decision, 'deny', line);
    assert.equal(named.rule, 'unread-root', line);
  }
  assert.equal(assessCommand('rm -rf //', ctx).decision, 'deny');
});
