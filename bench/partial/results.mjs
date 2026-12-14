// Offline projection: do not run a model or reopen a case. The immutable registration
// defines the denominator; an unfinished or unmetered attempt is not a zero-cost loss.
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const card = process.argv[2];
if (!/^K(?:02|01|06|08|10)$/.test(card ?? '')) throw Error('usage: node bench/partial/results.mjs Kxx');
const root = fileURLToPath(new URL(`../../.lazyel/bench/node_modules/partial-k1-1212/${card}/`, import.meta.url));
const json = (...parts) => JSON.parse(readFileSync(join(root,...parts),'utf8'));
const reg = json('registration.json'), digest = createHash('sha256').update(JSON.stringify(reg)).digest('hex');
for (const cell of reg.cells) {
  const file = join(root,cell.dir,'result.json');
  if (!existsSync(file)) {
    const journal=join(root,cell.dir,'transport.usage'), error=join(root,cell.dir,'error.json');
    const partial=existsSync(error)?json(cell.dir,'error.json'):null;
    const usage=existsSync(journal)?readFileSync(journal,'utf8').trimEnd().split('\n').flatMap(line=>{
      try {
        const r=JSON.parse(line);
        return r.provider==='openai-codex' && r.model==='gpt-6.2-astra' && Number.isSafeInteger(r.usage?.totalTokens) && r.usage.totalTokens>0?[r.usage.totalTokens]:[];
      } catch { return []; } // Interrupted append: never impute the missing response.
    }):[];
    console.log(JSON.stringify({registration:digest,id:cell.id,arm:cell.arm,status:existsSync(join(root,cell.dir))?'incomplete':'not-started',
      reason:partial?.reason??null,tokens:partial?.metered?.totalTokens??null,observedTokenLowerBound:usage.reduce((a,b)=>a+b,0),observedMeteredResponses:usage.length}));
    continue;
  }
  const row = json(cell.dir,'result.json');
  if (row.registration !== digest) throw Error(`registration mismatch: ${cell.dir}`);
  const {commands,phases} = json(cell.dir,'model.json');
  const {before,gate} = json(cell.dir,'started.json');
  const receipts = row.feature.receipts.map(({index,...receipt}) => ({...receipt,
    observation:JSON.parse(commands[index].stdout),toolInputBytes:Buffer.byteLength(commands[index].command),toolOutputBytes:Buffer.byteLength(commands[index].stdout)}));
  console.log(JSON.stringify({registration:digest,id:cell.id,arm:cell.arm,eligible:cell.eligible,core:reg.core,
    ...(before.handoff && {handoff:before.handoff}),load1:gate.load1,swapUsedGiB:gate.swapUsedGiB,
    accepted:row.accepted,criteria:row.grade.criteria,claims:row.claims,unsupportedClaim:row.unsupportedClaim,
    observedChanges:row.changed,invocations:row.feature.invocations.length,receipts,
    repeatedReadOnlyTurns:phases.byPhase.repeatedRead.turns,
    tokens:row.tokens,turns:row.turns,seconds:row.seconds,io:row.io}));
}
