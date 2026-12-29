import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, cpSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { discoverAddons } from '../lib/registry.mjs';
import { classify } from '../lib/classify.mjs';
import { loadConfig } from '../lib/config.mjs';
import { sandbox, FIXTURES } from '../fixtures/kit.mjs';

for (const reason of ['limit','permission']) test('unknown providers after a scan '+reason, {skip:reason==='permission' && (process.platform==='win32'||process.getuid?.()===0)}, t => {
  const {workspace:parent, home} = sandbox(t);
  const pack = join(parent,'zz-pack');
  cpSync(join(FIXTURES,'addons/good-pack'),pack,{recursive:true});
  if (reason==='limit') for(let i=0;i<500;i++) mkdirSync(join(parent,'empty'+i));
  else chmodSync(pack,0);
  try {
    const registry=discoverAddons({parent});
    assert.ok(registry.problems.length);
    const result=classify('review',{config:loadConfig({home}),registry,flags:{needs:['sample.judge']}});
    assert.equal(result.capabilities[0].status,'미확인');
  } finally { if(reason==='permission') chmodSync(pack,0o700); }
});
