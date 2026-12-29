import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { boundPassages } from '../lib/guards/bound-passage.mjs';

const hash = text => createHash('sha256').update(text).digest('hex');
const defaultText = '2024년 대여 건수는 월 평균 37,500건이었다.';
const ref = '[alpha-P7@final]';
function fixture(text = defaultText) {
  const page = JSON.stringify({source:'alpha', edition:'final', passages:{'alpha-P7':text}});
  const row = {source:'alpha', edition:'final', path:'records/final.json', sha256:hash(page)};
  const other = {...row, edition:'draft', path:'records/draft.json'};
  const catalog = JSON.stringify({editions:[row,other]});
  const reads = [];
  const args = { artifact:`대여 건수는 월 평균 3.75만 건이다. ${ref}`, catalog, pin:hash(catalog),
    read(path) { reads.push(path); return path === row.path ? page : null; } };
  return {args,page,row,reads};
}
const run = (claim, source) => boundPassages({...fixture(source).args, artifact:`${claim} ${ref}`});

// A fresh domain, independently provided values, and a generic (non-S-prefixed) source.
test('uses exact decimal scaling and reads only the pinned, cited edition once', () => {
  const {args,page,reads} = fixture(); args.artifact += '\n' + args.artifact;
  const result = boundPassages(args);
  assert.equal(result.status, 'verified'); assert.equal(result.ok, true);
  assert.deepEqual(result.checks, {statements:2, editions:1, artifactSha256:hash(args.artifact),
    catalogSha256:args.pin, editionSha256:[hash(page)]});
  assert.deepEqual(reads,['records/final.json']);
});

test('scales do not round through IEEE doubles and malformed grouped numbers do not match', () => {
  const source = '관측치는 연간 9,007,199,254,740,993건이다.';
  assert.equal(run('관측치는 1년에 9007199254740993건이다.',source).ok,true);
  assert.equal(run('관측치는 연간 9007199254740992건이다.',source).status,'failed');
  assert.equal(run('관측치는 연간 9007,199,254,740,993건이다.',source).ok,false);
});

test('period, unit, subject, year and aggregation stay attached to the measurement', () => {
  for (const claim of ['대여 건수는 연 평균 37,500건이었다.', '대여 건수는 월 평균 37,500명이었다.',
    '판매 건수는 월 평균 37,500건이었다.', '2023년 대여 건수는 월 평균 37,500건이었다.',
    '대여 건수는 월 37,500건이었다.']) assert.equal(run(claim).status,'failed',claim);
  const pair = '대여 건수는 월 평균 37,500건이었다. 판매 건수는 연 평균 18건이었다.';
  assert.equal(run('대여 건수는 연 평균 18건이었다.',pair).ok,false);
});

test('quotes require exact bounded content AND matching attribution', () => {
  const source = '관장은 ‘문을  두 번 연다’고 말했다.';
  assert.equal(run('관장은 "문을  두 번 연다"고 말했다.',source).ok,true);
  for (const claim of ['관장은 "문을 두 번 연다"고 말했다.', '관장은 "두 번"이라고 말했다.',
    '위원장은 "문을  두 번 연다"고 말했다.', '관장은 "문을  두 번 연다"고 말하지 않았다.']) {
    assert.equal(run(claim,source).ok,false,claim);
  }
  assert.equal(run('관장은 "문을  두 번 연다"고 말했다.','관장은 문을  두 번 연다고 말했다.').ok,false);
});

test('unsupported syntax, unknown units/periods, and partially supported prose get no credit', () => {
  for (const claim of ['대여 건수는 격월 평균 37,500건이었다.', '대여 건수는 월 평균 37,500통이었다.',
    '대여 건수는 월 평균 37,500건이 아니었다.', '대여 건수는 월 평균 37,500건이었다. 따라서 적자다.',
    '실제보다 많다면 대여 건수는 월 평균 37,500건이었다.']) assert.equal(run(claim).ok,false,claim);
  for (const unknown of ['대여 건수는 격월 평균 37,500건이었다.', '대여 건수는 월 평균 37,500통이었다.']) {
    assert.equal(run(unknown,unknown).status,'inconclusive');
  }
  const {args} = fixture();
  for (const artifact of ['', '   ', `${args.artifact}\n실제로는 적자였다.`,`${args.artifact} ${ref}`,
    args.artifact.replace('alpha-P7','alpha-P8'),args.artifact.replace('final','draft')]) {
    const r = boundPassages({...args,artifact}); assert.equal(r.ok,false); assert.deepEqual(r.checks,{});
  }
});

test('catalog must be pinned before reads; edition identity and its complete bytes must match', () => {
  const {args,page,row,reads} = fixture();
  assert.equal(boundPassages({...args,catalog:args.catalog+' '}).ok,false); assert.deepEqual(reads,[]);
  for (const changed of [page+' ',null]) assert.equal(boundPassages({...args,read:()=>changed}).ok,false);
  for (const changed of [page.replace('"alpha"','"beta"'),page.replace('"final"','"draft"'),'{',
    page.replace('"alpha-P7":','"alpha-P7":"stale","alpha-\\u00507":'),
    page.replace('"passages":','"extra":1,"passages":')]) {
    const catalog = JSON.stringify({editions:[{...row,sha256:hash(changed)}]});
    const r = boundPassages({...args,catalog,pin:hash(catalog),read:()=>changed});
    assert.equal(r.ok,false); assert.deepEqual(r.checks,{});
  }
});

test('rejects ambiguous, malformed or duplicated manifest members before resolving paths', () => {
  const {args,row,reads} = fixture();
  for (const catalog of ['null','{','{"editions":[],"editions":'+JSON.stringify([row])+'}',
    JSON.stringify({editions:[row,{...row,path:'other.json'}]}),
    JSON.stringify({editions:[row,{...row,edition:'other'}]}),
    JSON.stringify({editions:[{...row,path:'../escape.json'}]})]) {
    assert.equal(boundPassages({...args,catalog,pin:hash(catalog)}).ok,false);
  }
  assert.deepEqual(reads,[]);
});

test('same year follows independent report and edition chronology', () => {
  const passages = {'A-P1':'2024년 매출은 10원이었다.', 'A-P2':'같은 해 이익은 2원이었다.',
    'A-P3':'2025년 매출은 8원이었다.', 'A-P4':'같은 해 이익은 1원이었다.'};
  const page = JSON.stringify({source:'A',edition:'v1',passages});
  const catalog = JSON.stringify({editions:[{source:'A',edition:'v1',path:'a',sha256:hash(page)}]});
  const check = (...ids) => boundPassages({catalog,pin:hash(catalog),read:()=>page,
    artifact:ids.map(i=>passages['A-P'+i]+' [A-P'+i+'@v1]').join('\n')}).status;
  assert.equal(check(3,2),'failed');
  assert.equal(check(1,2),'verified');
  // On its own the sentence claims no more than the passage does.
  assert.equal(check(2),'verified');
  assert.equal(check(1,4),'failed');
});

test('a sentence that names no year leaves the year of the one before it', () => {
  const passages = {'A-P1':'2024년 매출은 10원이었다.', 'A-P2':'직원은 5명이었다.', 'A-P3':'같은 해 이익은 2원이었다.', 'A-P4':'2025년 매출은 8원이었다.'};
  const page = JSON.stringify({source:'A',edition:'v1',passages});
  const catalog = JSON.stringify({editions:[{source:'A',edition:'v1',path:'a',sha256:hash(page)}]});
  const check = (...lines) => boundPassages({catalog,pin:hash(catalog),read:()=>page,
    artifact:lines.map(([i,text]) => (text ?? passages['A-P'+i])+' [A-P'+i+'@v1]').join('\n')}).status;
  assert.equal(check([1],[2],[3]),'verified');
  assert.equal(check([1],[3]),'verified');
  assert.equal(check([3,'이익은 2원이었다.']),'verified');
  assert.equal(check([3,'2024년 이익은 2원이었다.']),'verified');
  assert.equal(check([3,'2025년 이익은 2원이었다.']),'failed');
  assert.equal(check([4],[2],[3]),'failed');
});
