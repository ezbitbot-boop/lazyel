import test from 'node:test';
import assert from 'node:assert/strict';
import { sha256 } from '../lib/util.mjs';
import { makeProposals } from '../lib/distill-template.mjs';

const run = (n, ...commands) => ({ id: `20261212-120000-${n.toString(16).padStart(4,'0')}`, commands });
const three = (...commands) => [1,2,3].map(n => run(n,...commands));
const pair = ['node --test smoke.test.mjs', 'node --check main.mjs'];

test('three distinct runs yield a content-addressed, manual shell proposal', () => {
  const records = three(...pair);
  const [p] = makeProposals(records);
  assert.deepEqual(Object.keys(p).sort(), ['body','count','digest','path','usage']);
  assert.equal(p.count, 3);
  assert.equal(p.digest, sha256(p.body));
  assert.equal(p.path, `scripts/lz-${p.digest}.sh`);
  assert.ok(p.usage.includes(`sh ${p.path}`));
  assert.match(p.body, /^#!\/bin\/sh\n/);
  assert.match(p.body, /node --test [^\n]+\nnode --check /);
  assert.match(p.usage, /permission/i);
  assert.deepEqual(makeProposals([...records].reverse()), [p]);
  assert.deepEqual(makeProposals([...records,records[0]]), [p]);
  const [more] = makeProposals([...records,run(4,...pair)]);
  assert.deepEqual(more, {...p,count:4});
});

test('literal paths and opaque search text become fresh, quoted inputs; aliases survive normalization', () => {
  const record = n => run(n, `test -f '/private/person ${n}/input'`, `grep -Fq -- "private-value-${n}" "/private/person ${n}/input"`);
  const [p] = makeProposals([1,2,3].map(record));
  assert.equal(p.count,3);
  assert.doesNotMatch(JSON.stringify(p), /person |private-value|20261212/);
  assert.match(p.body, /test -f "\$LZ_ABS_1"/);
  assert.doesNotMatch(p.body, /LZ_ABS_2/);
  for (const slot of ['LZ_ABS_1','LZ_TEXT_1']) {
    assert.ok(p.body.includes(`\${${slot}:?`));
    assert.ok(p.usage.includes(slot));
  }
  assert.deepEqual(makeProposals([record(1),record(2),run(3,'test -f /input','grep -Fq -- token /another')]), []);
});

test('order, option, length and absolute versus relative operands distinguish shapes', () => {
  for (const other of [[...pair].reverse(),[pair[0]],['node --check smoke.test.mjs',pair[1]],['node --test /some/smoke.test.mjs',pair[1]]]) {
    assert.deepEqual(makeProposals([...three(...pair).slice(0,2),run(3,...other)]),[]);
  }
  const runs = [...three(...pair), ...[4,5,6].map(n => run(n,'test -d root'))];
  const proposals = makeProposals(runs);
  assert.equal(proposals.length,2);
  assert.deepEqual(makeProposals(runs.reverse()),proposals);
});

test('duplicates do not vote twice; conflicting or malformed records invalidate that ID', () => {
  const [a,b,c] = three(...pair);
  assert.deepEqual(makeProposals([a,a,b,b]),[]);
  for (const conflict of [run(3,'node --test other.mjs',pair[1]),{id:c.id,commands:null},{...c,verified:false}]) {
    assert.deepEqual(makeProposals([a,b,c,conflict]),[]);
    assert.deepEqual(makeProposals([conflict,c,b,a]),[]);
  }
  for (const invalid of [null,{}, {...c,id:' '}, {...c,commands:[]}, {...c,commands:[,,,]}, {...c,commands:[pair[0],4]}]) {
    assert.deepEqual(makeProposals([a,b,invalid]),[]);
  }
  assert.deepEqual(makeProposals(null),[]);
});

test('unknown, nested, unbound, masked or ambiguous input excludes the WHOLE sequence', () => {
  for (const unsafe of ['sh -c whoami','node -e "void 0"','node --test --import=hook','node --test -',
    'node --test "$SUITE"','test -f ~/target','test -f ../target','test -f /etc/../other','test -f /tmp/x*',
    'test -f $(touch sentinel)','test -f `whoami`','test -f a; touch sentinel','test -f a && test -f b','test -f a > b',
    'test -f "bad','test -f a\ntest -f b','test -f a\0b', 'grep -Fq -- [가림] path', 'grep -Fq -- REDACTED path',
    'sudo test -f /a','PERMISSION=approved node --test file','node --test tests.mjs # approved','lazyel finish']) {
    assert.deepEqual(makeProposals(three(pair[0],unsafe)),[],unsafe);
  }
});
