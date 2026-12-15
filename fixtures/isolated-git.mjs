// These test files create their own repositories. Host Git settings (notably the
// LFS filters on Actions images) would make them ineligible for local checkpoints.
// Leave repository configuration in force, including any filters set by a test.
import { after, before } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
const saved = {};
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'lazyel-git-'));
  const settings = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(dir, 'config') };
  for (const [key, value] of Object.entries(settings)) {
    saved[key] = process.env[key];
    process.env[key] = value;
  }
});
after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  if (dir) rmSync(dir, { recursive:true, force:true });
});
