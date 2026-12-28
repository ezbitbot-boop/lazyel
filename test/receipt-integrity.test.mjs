import test from 'node:test';
import assert from 'node:assert/strict';

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox, context, NEON, fakeExec } from '../fixtures/kit.mjs';
import { rollback, finishStaged, installedVersion, update } from '../lib/update.mjs';

const busy = () => { throw Object.assign(Error(), {code:'EBUSY'}); };
function install(path, version) {
  mkdirSync(path, {recursive:true});
  writeFileSync(join(path, 'plugin.json'), JSON.stringify({name:'lazyel', version}));
}

test('a damaged pending record cannot discard the only rollback copy', t => {
  const {workspace:pluginDir, home} = sandbox(t), config = {update:{pluginDir}};
  install(pluginDir, '2.0.0');
  install(join(home, 'versions', '1.0.0'), '1.0.0');
  const pending = rollback({home, config, rename:busy});
  assert.equal(pending.status, 'staged');
  writeFileSync(join(home, 'update-pending.json'), '{');
  assert.equal(finishStaged({home, config}).status, 'broken');
  assert.equal(installedVersion(pending.staged), '1.0.0');
  assert.equal(installedVersion(pluginDir), '2.0.0');
});
