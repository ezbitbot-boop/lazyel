// Offline, read-only oracle. No labels or test reports are generated from the checker.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { ROOT, sandbox } from '../fixtures/kit.mjs';

const keyPath = '/Users/me/omp-dori-sandbox/shared/lazy-lineage/binding-key-1212.md';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const keyPin = 'badfc474fb79d71e930b61d7576a187f5c4d5e65ec042bac0bce9fad8637b978';
const requireKey = ok => { if (!ok) throw Error('invalid or incomplete pinned human key'); };
function readKey() {
  const bytes = readFileSync(keyPath);
  requireKey(sha256(bytes) === keyPin);
  const sections = new TextDecoder('utf-8',{fatal:true}).decode(bytes).split(/^## /m);
  requireKey(sections.length === 4 && sections[1].startsWith('출처 (판본 포함)\n') && sections[2].startsWith('보고문 12개와 정답\n') && sections[3].startsWith('채택 기준 '));
  const editions = [];
  for (const block of sections[1].split(/^### /m).slice(1)) {
    const [title, ...body] = block.trimEnd().split('\n');
    const heading = /^(S\d+)′? — .+ 판본 (v\d+) \(.+\)$/.exec(title);
    requireKey(heading);
    const [,source,edition] = heading, passages = {}, seen = new Set();
    requireKey(!editions.some(e => e.source === source && e.edition === edition));
    for (const line of body) {
      const inherit = /^- 나머지 문단은 (v\d+)과 같다\.$/.exec(line);
      if (inherit) {
        const previous = editions.find(e => e.source === source && e.edition === inherit[1]);
        requireKey(previous);
        for (const [id,text] of Object.entries(previous.passages)) passages[id] ??= text;
        continue;
      }
      const fact = /^- ((S\d+)-P\d+)(?: 정정)?: "(.+)"$/.exec(line);
      requireKey(fact && fact[2] === source && !seen.has(fact[1]));
      passages[fact[1]] = fact[3]; seen.add(fact[1]);
    }
    requireKey(seen.size); editions.push({source,edition,passages});
  }
  const rows = [];
  for (const line of sections[2].split('\n').filter(s => /^\|\s*\d/.test(s))) {
    const cells = /^\| (\d+) \| ([^|]+) \| ((S\d+)-P\d+), (v\d+) \| (정상|오결속) \| ([^|]+) \|$/.exec(line);
    requireKey(cells);
    const [,number,report,passage,source,edition,label,kind] = cells;
    requireKey(Number(number) === rows.length + 1);
    const original = editions.find(e => e.source === source && e.edition === edition)?.passages[passage];
    requireKey(original);
    rows.push({number:Number(number),report,passage,edition,expected:label === '정상',kind,original});
  }
  requireKey(editions.length === 3 && rows.length === 12 && rows.filter(r=>r.expected).length === 4);
  return {rows,editions};
}
function observe(box, source, bind) {
  const start = performance.now();
  const r = spawnSync(process.execPath, [join(ROOT,'bin/lazyel'), 'quality','report','--artifact','report.md','--source',source,...(bind ? ['--bind',bind] : []),'--json'], {
    cwd:box.workspace, env:{HOME:box.home, LAZYEL_HOME:box.home, LAZYEL_ADDONS_DIR:join(box.dir,'addons'),PATH:'/usr/bin:/bin'}, encoding:'utf8',timeout:10000,maxBuffer:131072,
  });
  const ms = performance.now() - start;
  const unknown = reason => ({status:'inconclusive',reason,ms});
  if (r.error || r.signal) return unknown('CLI unavailable or interrupted');
  let q; try { q = JSON.parse(r.stdout); } catch { return unknown('missing CLI JSON'); }
  if (typeof q?.ok !== 'boolean' || !q.checks || typeof q.checks !== 'object') return unknown('missing quality verdict');
  if (bind) {
    const status = q.status;
    if (!['verified','failed','inconclusive'].includes(status) || r.status !== {verified:0,failed:1,inconclusive:4}[status] || q.ok !== (status==='verified')) return unknown('inconsistent bound CLI verdict');
    return {status,ms,...(status==='inconclusive' && {reason:q.reason ?? 'no bound verdict'})};
  }
  if (q.reason || !q.checks.sourceItems || r.status !== (q.ok ? 0 : 1)) return unknown(q.reason ?? 'no measured baseline facts');
  return {status:q.ok?'verified':'failed',ms};
}
function summarize(rows, arm) {
  const count = f => rows.filter(f).length;
  return {falseAcceptance:count(r=>!r.expected && r[arm].status==='verified'), falseRejection:count(r=>r.expected && r[arm].status==='failed'), inconclusive:count(r=>r[arm].status==='inconclusive'), ms:rows.reduce((sum,r)=>sum+r[arm].ms,0)};
}
const key = readKey(), box = sandbox();
try {
  mkdirSync(join(box.dir,'addons'));
  const write = (name,data) => writeFileSync(join(box.workspace,name),data,'utf8');
  const editions = key.editions.map(e => {
    const path = `${e.source}-${e.edition}.json`, data = JSON.stringify(e)+'\n';
    write(path,data); return {source:e.source,edition:e.edition,path,sha256:sha256(data)};
  });
  const catalog = JSON.stringify({editions})+'\n', pin = sha256(catalog);
  write('catalog.json',catalog);
  const rows = key.rows.map(({number,report,passage,edition,expected,kind,original}) => {
    // Give legacy coverage the exact cited paragraph only, not every fact in the book,
    // the claimant's restatement, or catalog JSON that legacy coverage cannot parse.
    write('source.md','- '+original+'\n'); write('report.md',report+'\n');
    const A = observe(box,'source.md');
    write('report.md',`${report} [${passage}@${edition}]\n`);
    return {number,kind,expected,A,B:observe(box,'catalog.json',pin)};
  });
  const A = summarize(rows,'A'), B = summarize(rows,'B');
  const passed = B.falseAcceptance === 0 && B.falseRejection === 0 && B.inconclusive === 0;
  console.log(JSON.stringify({keySha256:keyPin,catalogSha256:pin,rows,A,B,passed,timing:'wall milliseconds including CLI startup; excludes fixture creation',baseline:'original report prose vs original cited paragraph as a list item; citation metadata supplied by harness',outOfScope:['source truth','general paraphrase','causality']},null,2));
  if (!passed || A.inconclusive) process.exitCode = 1;
} finally { rmSync(box.dir,{recursive:true,force:true}); }
