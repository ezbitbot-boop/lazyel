// Optional live integration; default CI exercises synthetic fixtures.
import { spawnSync } from 'node:child_process';
const run = spawnSync(process.execPath, ['--test', 'bench/test/bench.test.mjs', 'test/scenario-browser.test.mjs'], {
  stdio: 'inherit', env: { ...process.env, LAZYEL_TEST_LIVE: '1' },
});
process.exitCode = run.status ?? 1;
