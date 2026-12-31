import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { coverAudit } from '../lib/guards/cover.mjs';
import { equivalentFact } from '../lib/guards/semantic-facts.mjs';
import { main } from '../lib/cli.mjs';
import { sandbox } from '../fixtures/kit.mjs';
const key=JSON.parse(readFileSync(new URL('../fixtures/semantic-pairs.json',import.meta.url)));
test('human-keyed subject, unit, duration and paraphrase coverage against literal baseline',()=>{
  let oldMiss=0;
  for (const {source,same,wrong} of key) {
    for (const phrase of same) {
      if (!coverAudit(`- ${source}`,[{file:'answer',text:phrase}])[0].found) oldMiss++;
      assert.equal(equivalentFact(source,phrase),true,phrase);
    }
    assert.equal(equivalentFact(source,wrong),false,wrong);
    assert.equal(equivalentFact(source,`${same[0]} 아님`),false);
  }
  assert.equal(oldMiss,8);
  assert.equal(equivalentFact('파일당 최대 3 MiB','파일 하나에 3,145,728바이트까지'),true);
  assert.equal(equivalentFact('로그를 7일 보관','로그 보관 기간은 8일'),false);
});
test('classify five artifact shapes without reclassifying parser implementation as an export',async t=>{
  const box=sandbox(t);
  for (const [task,want] of [['보고서를 작성해','report'],['출처를 조사해','research'],['CSV 내보내기','csv'],['주문 CSV를 내보내 줘','csv'],['CSV를 읽어 줘',null],['CSV를 내보내는 버튼이 안 눌려. 고쳐 줘',null],['CSV를 내보내지 말고 표로 보여 줘',null],['이미지 프롬프트를 작성해','image-prompt'],['영상 기획안을 만들어','video-plan'],['fix the CSV parser',null]]) {
    let text=''; const code=await main(['classify',task,'--json'],{cwd:box.workspace,env:{LAZYEL_HOME:box.home},stdout:{write(s){text+=s;}}});
    assert.equal(code,0,text);assert.equal(JSON.parse(text).deliverable??null,want,task);
  }
});

test('empty artifact or CSV column arguments cannot silently drop a required comparison', async t => {
  const box = sandbox(t), env = { LAZYEL_HOME: box.home, LAZYEL_HEADLESS: '1' };
  const cli = async (...args) => {
    let text = '';
    const code = await main(args, { cwd: box.workspace, env, stdout: { write(s) { text += s; } } });
    return { code, text };
  };
  const task = '주문 CSV를 내보내 줘';
  const source = 'id,amount,주문 번호,정산 금액\n1,30,A,10\n2,40,B,20\n';
  writeFileSync(`${box.workspace}/input.csv`, source);
  writeFileSync(`${box.workspace}/count.mjs`, `import {readFileSync} from 'node:fs';
    import assert from 'node:assert/strict';
    assert.equal(readFileSync('out.csv','utf8').trim().split('\\n').length, 3);`);
  const base = ['--source', 'input.csv', '--goal', task, '--scope', 'out.csv', '--done', 'node count.mjs'];
  const artifact = ['--artifact', 'out.csv'], id = ['--id', '주문 번호'], amount = ['--amount', '정산 금액'];
  for (const prefix of [['open', task], ['brief']]) {
    if (prefix[0] === 'brief') assert.equal((await cli('open', task)).code, 0);
    for (const args of [['--artifact='], ['--id', '', ...artifact, ...amount], ['--amount=', ...artifact, ...id]]) {
      const { code, text } = await cli(...prefix, ...base, ...args);
      assert.equal(code, 2, text);
      assert.ok(text.includes(args[0].split('=')[0]), text);
    }
  }
  const corrected = await cli('brief', ...base, ...artifact, ...id, ...amount);
  assert.equal(corrected.code, 0, corrected.text);
  // Row count and default columns agree, but the requested amounts belong to the wrong orders.
  writeFileSync(`${box.workspace}/out.csv`, source.replace('A,10', 'B,10').replace('B,20', 'A,20'));
  const result = await cli('finish', '--did', '주문 내보내기');
  assert.equal(result.code, 1, result.text);
});

test('quality CLI compares an independent source and artifact, not itself or an incomplete output',async t=>{
  const box=sandbox(t), source='- 사용자당 분당 60회\n- 파일당 최대 2 MiB\n';
  writeFileSync(`${box.workspace}/facts.md`,source);
  const check=async (...args)=>{
    let text='';const code=await main(['quality','report','--artifact','answer.md','--source','facts.md',...args],{cwd:box.workspace,env:{LAZYEL_HOME:box.home},stdout:{write(s){text+=s;}}});
    return {code,text};
  };
  writeFileSync(`${box.workspace}/answer.md`,'- 1인 기준 매분 최대 60건\n- 파일 하나에 2,097,152바이트까지\n');
  assert.equal((await check()).code,0);
  assert.notEqual((await check('--source','answer.md')).code,0);
  writeFileSync(`${box.workspace}/answer.md`,'- 1인 기준 매분 최대 60건\n- 각 파일은 2 MB 이하\n');
  assert.notEqual((await check()).code,0);
  writeFileSync(`${box.workspace}/facts.md`,'| id | value |\n|---|---|\n| quota | 40 |\n');
  writeFileSync(`${box.workspace}/answer.md`,'quota');
  assert.notEqual((await check()).code,0,'row labels alone cannot substantiate full source rows');
});

test('research cites the requested number of hosts; a plan is checked against its constraints, not its title',async t=>{
  const box=sandbox(t), env={LAZYEL_HOME:box.home,LAZYEL_HEADLESS:'1'};
  const cli=async (...args)=>{let text='';const code=await main(args,{cwd:box.workspace,env,stdout:{write(s){text+=s;}}});return {code,text};};
  writeFileSync(`${box.workspace}/spec.md`,'- audience: adults\n');
  const open=await cli('open','출처 조사: 호스트 최소 2곳','--artifact','report.md','--source','spec.md');
  assert.equal(open.code,0,open.text);
  writeFileSync(`${box.workspace}/report.md`,'- audience: adults\nhttps://a.example/path\nhttps://a.example/other\n');
  assert.notEqual((await cli('check')).code,0);
  writeFileSync(`${box.workspace}/report.md`,'- audience: adults\nhttps://a.example/path\nhttps://b.example/other\n');
  assert.equal((await cli('check')).code,0);
  writeFileSync(`${box.workspace}/report.md`,'# video plan\n');
  assert.notEqual((await cli('quality','video-plan','--source','spec.md','--artifact','report.md')).code,0);
  assert.notEqual((await cli('quality','image-prompt','--artifact','report.md')).code,0);
});

test('research does not count Korean particles after Markdown links as distinct hosts', async t=>{
  const box=sandbox(t), env={LAZYEL_HOME:box.home,LAZYEL_HEADLESS:'1'};
  const cli=async (...args)=>{let text='';const code=await main(args,{cwd:box.workspace,env,stdout:{write(s){text+=s;}}});return {code,text};};
  writeFileSync(`${box.workspace}/spec.md`,'- 기준 문서\n');
  const open=await cli('open','출처 조사: 출처 2개, 호스트 2곳','--artifact','report.md','--source','spec.md');
  assert.equal(open.code,0,open.text);
  const quality=async host=>{
    writeFileSync(`${box.workspace}/report.md`,`- 기준 문서\n[원문](https://a.test)과 [자료](https://${host})를 참고했다.\n`);
    const {code,text}=await cli('quality','research','--source','spec.md','--artifact','report.md');
    const {urls,hosts}=JSON.parse(text).checks;
    return {code,urls,hosts};
  };
  assert.deepEqual(await quality('a.test'),{code:1,urls:1,hosts:1});
  assert.deepEqual(await quality('b.test'),{code:0,urls:2,hosts:2});
});

test('default image artifact check satisfies the named playbook without opting out', async t=>{
  const box=sandbox(t);let text='';
  const code=await main(['open','이미지 프롬프트를 작성해','--artifact','prompt.md'],{cwd:box.workspace,env:{LAZYEL_HOME:box.home,LAZYEL_HEADLESS:'1'},stdout:{write(s){text+=s;}}});
  assert.equal(code,0,text);
  assert.match(text,/quality image-prompt --artifact/);
});
