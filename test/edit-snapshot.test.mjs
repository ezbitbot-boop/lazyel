import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,renameSync,symlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {context,sandbox} from '../fixtures/kit.mjs';
import {main} from '../lib/cli.mjs';
import {editSnapshot} from '../lib/edit-snapshot.mjs';
import {sha256} from '../lib/util.mjs';

function setup(t,original,before,after) {
  const box=sandbox(t), ctx=context(box), target=join(box.workspace,'target.txt');
  writeFileSync(target,original);
  const patch={file:'target.txt',readSha256:sha256(readFileSync(target)),before,after};
  writeFileSync(join(box.workspace,'change.json'),JSON.stringify(patch));
  return {box,target,inspect:()=>editSnapshot(ctx,'change.json')};
}
test('replacement after the initial read is stale even when the anchor is unique and unchanged', t=>{
  const {target,inspect}=setup(t,'a\nb\n','b','B');
  const later='third party\nb\n'; writeFileSync(target+'.next',later); renameSync(target+'.next',target);
  const r=inspect(); assert.equal(r.status,'stale'); assert.equal(r.currentSha256,sha256(later));
  assert.equal(r.range,null); assert.equal(r.proposedSha256,null); assert.equal(readFileSync(target,'utf8'),later);
});
test('matching multiline bytes produce a precise preview, not an applied edit', t=>{
  const {target,inspect}=setup(t,'é\na\nb\nc\n','a\nb','A\nB');
  const r=inspect(); assert.equal(r.status,'preview'); assert.deepEqual(r.range,{startLine:2,endLine:3});
  assert.equal(r.proposedSha256,sha256('é\nA\nB\nc\n')); assert.equal(r.applied,false); assert.equal(readFileSync(target,'utf8'),'é\na\nb\nc\n');
});
test('preview recognizes a CRLF boundary and counts both line endings for uniqueness', t=>{
  const original='first\r\nanchor\r\nlast\r\n';
  const {target,inspect}=setup(t,original,'anchor','changed');
  const r=inspect();
  assert.equal(r.status,'preview');
  assert.deepEqual(r.range,{startLine:2,endLine:2});
  assert.equal(r.proposedSha256,sha256('first\r\nchanged\r\nlast\r\n'));
  assert.equal(readFileSync(target,'utf8'),original);
  const repeated=setup(t,'anchor\r\nanchor\n','anchor','changed').inspect();
  assert.equal(repeated.status,'ambiguous');
  assert.equal(repeated.proposedSha256,null);
});
test('two exact anchors cannot be disambiguated by a guessed line', t=>{
  const {inspect}=setup(t,'a\nanchor\nb\nanchor\n','anchor','changed');
  const r=inspect(); assert.equal(r.status,'ambiguous'); assert.equal(r.range,null);
});
test('a target swapped for a symlink is neither fingerprinted nor edited', t=>{
  const {target,inspect}=setup(t,'old','old','new'); renameSync(target,target+'.moved'); symlinkSync(target+'.moved',target);
  const r=inspect(); assert.equal(r.status,'unavailable'); assert.equal(r.currentSha256,null); assert.equal(readFileSync(target+'.moved','utf8'),'old');
});
test('a block that is only part of a line in the read version is absent, not stale or previewed', t=>{
  const {inspect}=setup(t,'retry_count=3\nlog=info\n','retry_count=','retry_count=5');
  const r=inspect(); assert.equal(r.status,'absent'); assert.equal(r.currentSha256,r.readSha256); assert.equal(r.proposedSha256,null);
});
test('a protected target is not read; the CLI refuses apply flags on a snapshot preview', async t=>{
  const box=sandbox(t), ctx=context(box);
  writeFileSync(join(box.workspace,'.env'),'A=1\n');
  writeFileSync(join(box.workspace,'change.json'),JSON.stringify({file:'.env',readSha256:sha256('A=1\n'),before:'A=1',after:'A=2'}));
  const r=editSnapshot(ctx,'change.json'); assert.equal(r.status,'unavailable'); assert.equal(r.currentSha256,null);
  let out=''; const code=await main(['refactor','preview','--snapshot','change.json','--yes'],{cwd:box.workspace,
    env:{...process.env,LAZYEL_HOME:box.home,LAZYEL_ADDONS_DIR:join(box.dir,'none'),LAZYEL_CHECK:''},stdout:{isTTY:false,write(s){out+=s;return true;}}});
  assert.equal(code,2); assert.match(out,/적용 옵션 없음/); assert.equal(readFileSync(join(box.workspace,'.env'),'utf8'),'A=1\n');
});
test('whole lines given with their last line ending are found, and a block the file does not hold is absent', t=>{
  const {inspect}=setup(t,'x\na\nb\ny\n','a\nb\n','q\n');
  const r=inspect(); assert.equal(r.status,'preview'); assert.deepEqual(r.range,{startLine:2,endLine:3});
  assert.equal(r.proposedSha256,sha256('x\nq\ny\n'));
  assert.equal(setup(t,'x\na','a\n','q\n').inspect().status,'absent');
});
