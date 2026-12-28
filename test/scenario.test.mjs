import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync,readFileSync,writeFileSync,existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT,sandbox } from '../fixtures/kit.mjs';
const cli=(box,...argv)=>spawnSync(process.execPath,[join(ROOT,'bin/lazyel'),...argv],{cwd:box.workspace,env:{...process.env,LAZYEL_HOME:box.home,LAZYEL_HEADLESS:'1',NODE_TEST_CONTEXT:undefined},encoding:'utf8'});
test('a pinned scenario supplements the existing test, rejects wrong output and never replays an edited manifest',t=>{
  const box=sandbox(t), scenarios=join(box.workspace,'.lazyel/scenarios');mkdirSync(scenarios,{recursive:true});
  const fixture=join(scenarios,'total.md');writeFileSync(fixture,'# Total\n```scenario\nrun node total.mjs\nexpect total: 3\n```\n');
  writeFileSync(join(box.workspace,'total.mjs'),`import fs from 'node:fs';fs.writeFileSync('ran','yes');console.log('total: 0');`);
  const pending=cli(box,'scenario','run','--json');assert.equal(pending.status,4,pending.stdout);assert.equal(existsSync(join(box.workspace,'ran')),false);
  const {pin}=JSON.parse(pending.stdout);assert.match(pin,/^[a-f0-9]{64}$/);
  writeFileSync(join(box.home,'scenario-approvals.json'),JSON.stringify({approvals:[{workspace:box.workspace,pin}]}));
  const open=cli(box,'open','fix total calculation','--goal','total','--scope','total.mjs','--done','node unit.mjs');assert.equal(open.status,0,open.stdout);
  const id=/실행 (\S+) 열림/.exec(open.stdout)[1];
  writeFileSync(join(box.workspace,'unit.mjs'),"import assert from 'node:assert/strict';assert.equal(1+2,3);");
  const failed=cli(box,'check');assert.notEqual(failed.status,0,failed.stdout);
  writeFileSync(join(box.workspace,'total.mjs'),"console.error('diagnostic only');console.log('total: 3');");
  const ok=cli(box,'check');assert.equal(ok.status,0,ok.stdout);
  const ledger=readFileSync(join(box.workspace,'.lazyel/runs',id,'steps.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(ledger.filter(s=>s.type==='check'&&s.verdict==='verified'&&s.cmd.includes('scenario run')).length,1);
  assert.ok(ledger.some(s=>s.type==='check'&&s.cmd==='node unit.mjs'));
  writeFileSync(fixture,'```scenario\nrun node changed.mjs\nexpect other\n```\n');
  assert.notEqual(cli(box,'check').status,0);
});

test('browserless workflow records an unavailable web step and stops before the next step', t => {
  const box=sandbox(t), dir=join(box.workspace,'.lazyel','scenarios');
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'flow.md'),'\x60\x60\x60scenario\nrun node early.mjs\nexpect prepared\nurl http://127.0.0.1:8400/local\nclick #continue\ntext Ready\nrun node late.mjs\nexpect finished\n\x60\x60\x60\n');
  writeFileSync(join(box.workspace,'early.mjs'),"import {writeFileSync} from 'node:fs';writeFileSync('early','yes');console.log('prepared');");
  writeFileSync(join(box.workspace,'late.mjs'),"import {writeFileSync} from 'node:fs';writeFileSync('late','yes');console.log('finished');");
  const run=(...args)=>spawnSync(process.execPath,[join(ROOT,'bin/lazyel'),'scenario','run','--json',...args],{
    cwd:box.workspace,env:{...process.env,LAZYEL_HOME:box.home,LAZYEL_HEADLESS:'1',NODE_TEST_CONTEXT:undefined,PW_TEST_CONNECT_WS_ENDPOINT:'disabled-by-policy-test'},encoding:'utf8',
  });
  const pending=run();
  assert.equal(pending.status,4,pending.stderr);
  const {pin,rows}=JSON.parse(pending.stdout);
  assert.deepEqual(rows,[]);
  assert.equal(existsSync(join(box.workspace,'early')),false);
  writeFileSync(join(box.home,'scenario-approvals.json'),JSON.stringify({approvals:[{workspace:box.workspace,pin}]}));
  const stopped=run('--pin',pin);
  assert.equal(stopped.status,4,stopped.stderr);
  const observed=JSON.parse(stopped.stdout).rows;
  assert.deepEqual(observed.map(({step,type,verdict})=>[step,type,verdict]),[[1,'cli','verified'],[2,'web','inconclusive']]);
  assert.match(observed[1].reason,/원격 브라우저 설정은 지원하지 않는다/);
  assert.equal(existsSync(join(box.workspace,'early')),true);
  assert.equal(existsSync(join(box.workspace,'late')),false);
});

function approvedFlow(t, steps) {
  const box = sandbox(t), dir = join(box.workspace, '.lazyel', 'scenarios');
  mkdirSync(dir, { recursive:true });
  writeFileSync(join(dir, 'flow.md'), '~~~scenario\n' + steps + '\n~~~\n');
  const { pin } = JSON.parse(cli(box, 'scenario', 'run', '--json').stdout);
  writeFileSync(join(box.home, 'scenario-approvals.json'), JSON.stringify({ approvals:[{ workspace:box.workspace, pin }] }));
  return box;
}

test('exit failure survives truncated output and valid replacement characters compare literally', t => {
  const box = approvedFlow(t, 'run node smoke.mjs\nexpect �');
  function run(source) {
    writeFileSync(join(box.workspace, 'smoke.mjs'), source);
    return JSON.parse(cli(box, 'scenario', 'run', '--json').stdout).rows[0].verdict;
  }
  assert.equal(run("process.stdout.write('x'.repeat(1048577));process.exitCode=1"), 'failed');
  assert.equal(run("console.log('�')"), 'verified');
  assert.equal(run('process.stdout.write(Buffer.from([255]))'), 'inconclusive');
});

test('an invalid later web instruction is detected before any CLI action', t => {
  const box = approvedFlow(t, 'run node early.mjs\nexpect OK\nurl http://127.0.0.1:8400/\nclick button >> nth=0\ntext Ready');
  writeFileSync(join(box.workspace, 'early.mjs'), "import fs from 'node:fs';fs.writeFileSync('early','yes');console.log('OK')");
  const result = JSON.parse(cli(box, 'scenario', 'run', '--json').stdout);
  assert.equal(result.verdict, 'inconclusive');
  assert.match(result.reason, /flow\.md.*2단계/);
  assert.deepEqual(result.rows, []);
  assert.equal(existsSync(join(box.workspace, 'early')), false);
});

test('a new scenario cannot silently disappear from an existing brief', t => {
  const box = sandbox(t);
  const open = cli(box, 'open','납품 파일 검사','--goal','확인','--scope','unit.mjs','--done','node unit.mjs');
  assert.equal(open.status, 0, open.stdout);
  writeFileSync(join(box.workspace, 'unit.mjs'), 'process.exit(0)');
  const dir = join(box.workspace, '.lazyel', 'scenarios');
  mkdirSync(dir, { recursive:true });
  writeFileSync(join(dir, 'late.md'), '~~~scenario\nrun node unit.mjs\nexpect absent\n~~~\n');
  const { pin } = JSON.parse(cli(box, 'scenario', 'run', '--json').stdout);
  writeFileSync(join(box.home, 'scenario-approvals.json'), JSON.stringify({ approvals:[{ workspace:box.workspace, pin }] }));
  const result = cli(box, 'finish');
  assert.equal(result.status, 4, result.stdout);
  assert.match(result.stdout, /시나리오.*브리프/);
  assert.ok(existsSync(join(box.workspace, '.lazyel', 'open.json')));
});

test('a reapproved edit cannot use the prior scenario receipt', t => {
  const box = approvedFlow(t, 'run node unit.mjs\nexpect spring');
  writeFileSync(join(box.workspace, 'unit.mjs'), 'console.log("spring")');
  const open = cli(box, 'open','납품 파일 검사','--goal','확인','--scope','unit.mjs','--done','node unit.mjs');
  assert.equal(open.status, 0, open.stdout);
  const check = cli(box, 'check');
  assert.equal(check.status, 0, check.stdout);
  writeFileSync(join(box.workspace, '.lazyel', 'scenarios', 'flow.md'), '~~~scenario\nrun node unit.mjs\nexpect summer\n~~~\n');
  const { pin } = JSON.parse(cli(box, 'scenario', 'run', '--json').stdout);
  writeFileSync(join(box.home, 'scenario-approvals.json'), JSON.stringify({ approvals:[{ workspace:box.workspace, pin }] }));
  const report = cli(box, 'report');
  assert.match(report.stdout, /결과: 판정불가/);
  assert.match(report.stdout, /시나리오나 승인/);
});
