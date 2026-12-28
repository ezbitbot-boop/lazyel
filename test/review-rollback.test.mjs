import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox } from '../fixtures/kit.mjs';
import { finishStaged, installedVersion, listKept, rollback, update } from '../lib/update.mjs';

const busy = () => { throw Object.assign(Error(), {code:'EBUSY'}); };
function install(path, version, name = 'lazyel') {
  mkdirSync(path, {recursive:true});
  writeFileSync(join(path, 'plugin.json'), JSON.stringify({name, version}));
}
function deferred(t) {
  const {workspace:pluginDir, home, dir} = sandbox(t);
  const options = {home, config:{update:{pluginDir, keep:1}}, doctor:() => ({ok:true}), running:() => false};
  install(pluginDir, '2.0.0');
  install(join(home, 'versions', '1.0.0'), '1.0.0');
  const {staged} = rollback({...options, rename:busy});
  const record = join(home, 'update-pending.json');
  assert.equal(installedVersion(staged), '1.0.0');
  return {dir, pluginDir, options, home, record, staged};
}

for (const damage of ['missing','torn','empty','null','array','no fields','missing restore','outside restore','wrong version','other path']) {
  test('rollback finds preserved copy after ' + damage, t => {
    const {options, home, pluginDir, record, staged} = deferred(t);
    const pending = JSON.parse(readFileSync(record));
    const damageText = {
      torn:'{', empty:'', null:'null', array:'[]', 'no fields':'{}',
      'missing restore':JSON.stringify({...pending, restore:undefined}),
      'outside restore':JSON.stringify({...pending, restore:home}),
      'wrong version':JSON.stringify({...pending, version:'3.0.0'}),
      'other path':JSON.stringify({...pending, staged:join(home,'staging','back-other')}),
    };
    if (damage === 'missing') unlinkSync(record);
    else writeFileSync(record, damageText[damage]);
    assert.deepEqual(listKept(home).map(row => [row.version, row.path]), [['1.0.0', staged]]);
    assert.equal(installedVersion(pluginDir), '2.0.0');
    if (['torn','empty','null','array'].includes(damage)) assert.equal(finishStaged(options).status, 'broken');
    const result = rollback({...options, expect:'v1.0.0'});
    assert.equal(result.status, 'installed');
    assert.equal(installedVersion(pluginDir), '1.0.0');
    assert.deepEqual(listKept(home).map(row => row.version), ['2.0.0']);
  });
}

test('active rollback and unrelated staging entries are not kept versions', t => {
  const {options, home, staged} = deferred(t);
  install(join(home, 'staging', 'new-build'), '3.0.0');
  install(join(home, 'staging', 'back-foreign'), '4.0.0', 'other');
  mkdirSync(join(home, 'staging', 'back-empty'));
  assert.deepEqual(listKept(home), []);
  assert.equal(installedVersion(staged), '1.0.0');
  assert.equal(finishStaged(options).status, 'installed');
});

test('retention never prunes the orphan and a busy retry can still finish', t => {
  const {options, home, dir, record, staged, pluginDir} = deferred(t);
  unlinkSync(record);
  const from = join(dir, 'source');
  install(from, '3.0.0');
  assert.equal(update({...options, from}).status, 'installed');
  assert.equal(existsSync(staged), true);
  assert.deepEqual(listKept(home).map(row => row.version), ['2.0.0','1.0.0']);
  assert.equal(rollback({...options, expect:'1.0.0', rename:busy}).status, 'staged');
  assert.equal(finishStaged(options).status, 'installed');
  assert.equal(installedVersion(pluginDir), '1.0.0');
});
