import {test} from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {context,sandbox} from '../fixtures/kit.mjs';
import {excerptLog} from '../lib/excerpt.mjs';
import {sha256} from '../lib/util.mjs';

const body = n => Array.from({length:n},(_,i) => `ok ${i+1} - handles case ${i+1} with no failures and 0 errors`).join('\n');
function inspect(t,text,options) {
  const box=sandbox(t); writeFileSync(join(box.workspace,'build.log'),text);
  return excerptLog(context(box),'build.log',options);
}
const total = r => r.returnedBytes + r.omitted.reduce((s,g) => s+g.bytes,0) + r.unreadBytes;

test('a last-line failure after the success summary is returned; a same-length clean log is not a failure', t=>{
  const fail='Error: teardown failed (lock held)', clean='Info: teardown done, lock released';
  assert.equal(fail.length,clean.length);
  const log = last => `${body(400)}\n# tests 400\n# pass 400\n# fail 0\nAll 400 tests passed.\n${last}\n`;
  const bad=inspect(t,log(fail)), good=inspect(t,log(clean));
  assert.equal(bad.totalBytes,good.totalBytes);
  assert.equal(bad.verdict,'failure'); assert.deepEqual(bad.failures,{count:1,lines:[405]});
  assert.equal(bad.sections.at(-1).endLine,405); assert.match(bad.sections.at(-1).text,/Error: teardown failed/);
  assert.equal(good.verdict,'no-failure-marker'); assert.equal(good.failures.count,0);
  for (const r of [bad,good]) {
    assert.equal(r.tailRead,true); assert.equal(r.fingerprint,sha256(r===bad?log(fail):log(clean)));
    assert.ok(r.returnedBytes*20 < r.totalBytes); assert.equal(total(r),r.totalBytes);
  }
});

test('a log beyond the read limit with no failure in view is undetermined, never a pass', t=>{
  const big=`${body(4000)}\nnot ok 4001 - final step\n`;
  const r=inspect(t,big);
  assert.equal(r.tailRead,false); assert.equal(r.fingerprint,null); assert.equal(r.verdict,'undetermined');
  assert.ok(r.unreadBytes > 0); assert.equal(total(r),r.totalBytes);
  const early=inspect(t,`not ok 1 - first\n${body(4000)}\n`);
  assert.equal(early.verdict,'failure'); assert.equal(early.tailRead,false);
});

test('excerpt bounds a long final line including its truncation notice without splitting UTF-8', t=>{
  for (const ending of ['', '\n']) {
    const last='Error: '+'한글'.repeat(300);
    const r=inspect(t,'start\n'+last+ending,{maxBytes:256});
    assert.equal(r.verdict,'failure');
    assert.ok(r.returnedBytes <= 256, `returned ${r.returnedBytes} B`);
    const [section]=r.sections;
    assert.equal(section.startLine,2);
    assert.ok(Buffer.byteLength(section.text) <= 256);
    const [,head,cut]=/^(Error: [한글]+) …\(\+(\d+) B\)$/.exec(section.text);
    assert.equal(Number(cut),Buffer.byteLength(last)-Buffer.byteLength(head));
    assert.equal(r.returnedBytes,Buffer.byteLength(head+ending));
    assert.equal(r.omittedBytes,Buffer.byteLength('start\n')+Number(cut));
  }
});

test('the byte budget holds with many failures; the count stays complete and grep finds asked lines', t=>{
  const lines=Array.from({length:600},(_,i) => i%3 ? `ok ${i+1} - fine` : `not ok ${i+1} - broken ${'x'.repeat(60)}`);
  const r=inspect(t,lines.join('\n')+'\n',{maxBytes:600,grep:'^ok 2 '});
  assert.equal(r.failures.count,200); assert.equal(r.failures.lines.length,20);
  assert.ok(r.returnedBytes <= 600); assert.ok(r.droppedWindows > 0); assert.equal(total(r),r.totalBytes);
  assert.deepEqual(r.matches,{pattern:'^ok 2 ',count:1,lines:[2]});
  assert.ok(r.sections.some(s => s.startLine <= 1 && s.endLine >= 1));
});
