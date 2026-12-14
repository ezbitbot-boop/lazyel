import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {main} from '../lib/cli.mjs';
import {handle} from '../lib/hooks.mjs';
import {sandbox, ROOT, mark} from '../fixtures/kit.mjs';

async function setup(t) {
  const box=sandbox(t), cwd=box.workspace, env={LAZYEL_HOME:box.home,LAZYEL_ADDONS_DIR:box.dir};
  const cli=async (...args)=>{ let out=''; const code=await main(args,{cwd,env,stdout:{write:s=>{out+=s;}}}); return {code,out}; };
  const hook=(cmd,input)=>handle('PreToolUse',{cwd,workspacePaths:[cwd],conversationId:'c-1',lastUserInput:input,toolCall:{name:'run_command',args:{CommandLine:`node "${ROOT}/bin/lazyel" ${cmd}`}}},env);
  writeFileSync(join(cwd,'check.js'),'process.exit(require("node:fs").existsSync("file") ? 0 : 1)');
  mark(box,'open'); const opened=await cli('open','file을 고쳐 줘','--goal','update file','--scope','file','--done','node check.js','--owner-check','labels readable','--owner-check','order correct');
  assert.equal(opened.code,0,opened.out);
  writeFileSync(join(cwd,'file'),'ready'); return {cli,hook,cwd,env};
}
function command(out) {
  const match = /\/lz (owner-approve [\w-]+ [a-f0-9]{64})/.exec(out);
  assert.ok(match,out); return match[1];
}
test('green command receipts do not answer owner questions; only exact live host approval can close',async t=>{
  const {cli,hook,cwd,env}=await setup(t); const pending=await cli('finish'); assert.notEqual(pending.code,0,pending.out);
  const status=(await cli('status')).out; assert.match(status,/labels readable/); assert.match(status,/order correct/);
  const cmd=command(status); assert.notEqual((await cli('report')).code,0);
  env.LAZYEL_HEADLESS='1'; assert.notEqual((await cli(...cmd.split(' '))).code,0); delete env.LAZYEL_HEADLESS;
  await cli('verify','--kind','human','--by','self','--verdict','verified','--evidence','file');
  assert.notEqual((await cli('report')).code,0);
  assert.equal(hook(cmd,`/ulw ${cmd}`).decision,'deny');
  assert.notEqual((await cli(...cmd.split(' '))).code,0); assert.equal(hook(cmd,`please /lz ${cmd}`).decision,'deny');
  const ask=hook(cmd,`/lz ${cmd}`); assert.equal(ask.decision,'force_ask'); assert.match(ask.reason,/order correct/);
  writeFileSync(join(cwd,'file'),'changed'); assert.notEqual((await cli(...cmd.split(' '))).code,0);
  await cli('check'); const fresh=command((await cli('status')).out); assert.notEqual(fresh,cmd);
  await cli('check'); const final=command((await cli('status')).out); assert.notEqual(final,fresh);
  assert.equal(hook(fresh,`/lz ${fresh}`).decision,'deny');
  assert.equal(hook(final,`/lz ${final}`).decision,'force_ask'); assert.equal((await cli(...final.split(' '))).code,0);
  const closed=await cli('report'); assert.equal(closed.code,0,closed.out); assert.match(closed.out,/labels readable — 승인됨/);
});
test('owner proof cannot turn a failed command into success; explicit unverified close names the criterion',async t=>{
  const {cli,cwd}=await setup(t); writeFileSync(join(cwd,'check.js'),'process.exit(1)'); await cli('check');
  assert.doesNotMatch((await cli('status')).out,/\/lz owner-approve/);
  assert.notEqual((await cli('report','--unverified','labels readable: not inspected')).code,0);
  const result=await cli('report','--unverified','labels readable: not inspected','--unverified','order correct: not inspected');
  assert.match(result.out,/실패/); assert.match((await cli('status')).out,/열린 실행 없음/);
});
test('pending owner proof can be cancelled',async t=>{const {cli}=await setup(t); await cli('finish'); await cli('cancel'); assert.match((await cli('status')).out,/열린 실행 없음/);});
