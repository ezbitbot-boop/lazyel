import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { context, mark, NEON, sandbox } from '../fixtures/kit.mjs';
import { sha256 } from '../lib/util.mjs';
import { fixtureDigest } from '../lib/vaccinate.mjs';
import { approvedVaccine, saveVaccineDraft } from '../lib/vaccine-rule.mjs';
import { answerRun, checkRun, openRun, writeBrief } from '../lib/run.mjs';
import { localReview } from '../lib/local-review.mjs';
import { main } from '../lib/cli.mjs';

const testPath = 'test/read.test.mjs';
function fixture(t, body) {
  const ctx = context(sandbox(t)), path = join(ctx.workspace, 'test/zero.txt');
  mkdirSync(join(ctx.workspace, 'test'));
  writeFileSync(join(ctx.workspace, testPath), body);
  writeFileSync(path, '0');
  const rule = {id:sha256('zero'), category:'assertion-mismatch', name:'zero value', testPath,
    testDigest:sha256(body), runId:'run-01'};
  const digest = () => fixtureDigest(ctx, testPath, body);
  function approve(draft) {
    const {approval} = saveVaccineDraft(ctx, draft);
    writeFileSync(join(ctx.home, 'vaccine-approvals.json'), JSON.stringify({approvals:[approval]}));
  }
  return {ctx, path, rule, digest, approve};
}

for (const body of [
  "readFileSync(new URL('./zero.txt', import.meta.url))",
  'readFile(new URL("zero.txt",import.meta.url), "utf8")',
  "createReadStream(new URL( './zero.txt' , import.meta.url ))",
  "readFileSync(join(import.meta.dirname, 'zero.txt'))",
  'readFile(path.join(import.meta.dirname,"./zero.txt"))',
  "createReadStream(path.join(__dirname, 'zero.txt'))",
  "readFileSync(join(__dirname, './zero.txt'), 'utf8')",
]) test('relative fixture ' + body, t => {
  const {path, digest} = fixture(t, body);
  const before = digest();
  assert.ok(before);
  writeFileSync(path, '1');
  assert.notEqual(digest(), before);
});

for (const body of ['readFileSync(tmp)', 'readFile(join(tmpdir(), name))', 'createReadStream(output.path)',
  'readFileSync(`${dir}/actual.txt`)', 'readFile(await temporary())']) {
  test('computed read ' + body, t => assert.equal(fixture(t, body).digest(), null));
}

test('literal fixtures remain pinned alongside a computed read', t => {
  const {path, digest} = fixture(t, "readFileSync('test/zero.txt'); readFileSync(tmp)");
  const before = digest();
  writeFileSync(path, '1');
  assert.notEqual(digest(), before);
});

for (const body of [
  "readFileSync('test/zero.txt')", 'readFile("test/zero.txt", "utf8")',
  "createReadStream('./test/zero.txt')", "fs.readFileSync('./test/zero.txt', 'utf8')",
  "await fs.promises.readFile('test/zero.txt')", "readFileSync( 'test/zero.txt' , {encoding:'ascii'})",
  "import data from './zero.json'", "require('./zero.json')", "const expected = require( './zero.json' ).x; readFile('test/zero.txt')",
  "import './zero.json'; readFileSync('test/zero.txt')",
]) test('legacy approval for ' + body, t => {
  const {ctx, rule, approve, digest} = fixture(t, body);
  writeFileSync(join(ctx.workspace, 'test/zero.json'), '{"x":0}');
  approve(rule);
  const current = {...rule, inputs:digest(), runId:'run-02'};
  assert.ok(current.inputs);
  assert.equal(approvedVaccine(ctx, current), true);
  assert.equal(saveVaccineDraft(ctx, current).active, true);
  writeFileSync(join(ctx.workspace, testPath), body + '\n');
  assert.equal(approvedVaccine(ctx, current), false);
});

test('current approval expires when a pinned input changes', t => {
  const {ctx, path, rule, approve, digest} = fixture(t, "readFileSync('test/zero.txt')");
  approve({...rule, inputs:digest()});
  assert.equal(approvedVaccine(ctx, {...rule, inputs:digest()}), true);
  writeFileSync(path, '1');
  assert.equal(approvedVaccine(ctx, {...rule, inputs:digest()}), false);
});

// Sign the on-disk request locally. No service is contacted.
async function signedReview(t, artifact, content, verdict) {
  const local = {model:'fixture', endpoint:'http://localhost:1234/v1'};
  const box = sandbox(t, {userConfig:{lz:{localReview:local}}});
  const ctx = context(box, {model:NEON, realTree:true, exec:null});
  const task = '상태 보고서 작성';
  const {run, dir} = openRun(ctx, {task});
  if (run.state === 'awaiting_answer') answerRun(ctx, '진행');
  writeBrief(ctx, {goal:task, scope:artifact, done:[{cmd:'node --check a.cjs', expect:0}]});
  writeFileSync(join(ctx.workspace, 'a.cjs'), '1');
  writeFileSync(join(ctx.workspace, artifact), content);
  assert.equal(checkRun(ctx).run.state, 'verified');
  const review = () => localReview(ctx, 'verify', {artifact});
  assert.equal((await review()).status, 'pending');
  const request = JSON.parse(readFileSync(join(dir, 'local-review/request.json')));
  const response = join(dir, 'local-review/response.json');
  const {privateKey, publicKey} = generateKeyPairSync('ed25519');
  writeFileSync(join(ctx.home, 'local-review-public.pem'), publicKey.export({type:'spki', format:'pem'}));
  const body = {...request, verdict, summary:'fixture verdict ' + verdict};
  const signature = sign(null, Buffer.from(JSON.stringify(body)), privateKey).toString('base64');
  writeFileSync(response, JSON.stringify({body, signature}));
  async function finish() {
    mark(box, 'finish');
    let text = '';
    const code = await main(['finish'], {cwd:ctx.workspace, env:{...process.env, LAZYEL_HOME:ctx.home},
      stdout:{write:line => { text += line; }}});
    return {code, text};
  }
  return {ctx, review, finish, response, state:() => JSON.parse(readFileSync(join(dir, 'run.json'))).state};
}

for (const [artifact, content] of [
  ['out.md','합계 2건.'], ['목록.md','- 준비\n- 완료'], ['out.txt','OK\n'], ['notes.rst','Status\n======\nOK'],
  ['status.adoc','= 상태\n\n정상'], ['table.md','|ID|값|\n|---|---|\n|A|2|'], ['todo.md','- [x] 점검'],
  ['report.txt','첫 줄\r\n다음 줄'], ['code.md','```js\ntrue\n```'], ['결과.md','**확인** 완료'],
]) test('finish after signed review and recheck of ' + artifact, async t => {
  const {ctx, review, finish, state, response} = await signedReview(t, artifact, content, 'verified');
  assert.equal((await review()).verdict, 'verified');
  assert.equal(checkRun(ctx).run.state, 'verified');
  const result = await finish();
  assert.equal(result.code, 0, result.text);
  assert.equal(state(), 'closed');
  assert.equal(existsSync(response), false);
});

test('finish honors a signed failed review before another check', async t => {
  const {finish, state} = await signedReview(t, 'out.md', '작업 내역', 'failed');
  const result = await finish();
  assert.equal(result.code, 4);
  assert.match(result.text, /fixture verdict failed/);
  assert.notEqual(state(), 'closed');
});
