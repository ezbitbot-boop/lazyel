// Offline receipt adapter for --done. Success means the submitted map matches the observations,
// NOT that the application or every entry passed. Only use observer output from a trusted run.
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { digest, inputs } from '../lib/input.mjs';
const states = {
  map:['unrun','shell-only','persisted'], reflow:['visible','clipped'],
  pixels:['identical','pixels-differ','size-differs','incomparable'],
  chart:['matches','geometry-mismatch','legend-mismatch','geometry-and-legend-mismatch']
};
try {
  const [planPath, resultPath, answersPath] = process.argv.slice(2), planBytes = readFileSync(planPath);
  const plan = JSON.parse(planBytes), bytes = readFileSync(resultPath), result = JSON.parse(bytes), answers = JSON.parse(readFileSync(answersPath));
  if (result.version !== 1 || !Object.hasOwn(states,plan.mode) || plan.mode !== result.mode || digest(planBytes) !== result.planSha256 ||
      !Array.isArray(plan.cases) || !plan.cases.length || !Array.isArray(result.rows) || result.rows.length !== plan.cases.length ||
      new Set(plan.cases.map(c=>c.id)).size !== plan.cases.length || !answers || Array.isArray(answers) || Object.keys(answers).length !== plan.cases.length) throw Error('Incomplete or changed plan/report');
  const hashes = Object.create(null), input = inputs(dirname(planPath),hashes);
  for (const [i,c] of plan.cases.entries()) {
    const r = result.rows[i];
    if (plan.mode==='map' && ((c.exercise===false) !== (r.status==='unrun') ||
        (c.exercise===true && r.matched !== (r.status==='persisted')))) throw Error('Entry status lacks the requested readback evidence');
    if (r.id !== c.id || !(states[plan.mode].includes(r.status) || r.status==='inconclusive') || !Object.hasOwn(answers,c.id) || answers[c.id] !== r.status) throw Error('Answer differs from observation');
    if (r.status==='inconclusive') throw Error('Observer could not complete');
    if (plan.mode==='pixels') {
      for (const meta of [c.reference,c.actual]) input(JSON.parse(input(meta,'.json')).file,'.png');
    } else if (!(plan.mode==='map' && c.exercise===false)) input(c.file,'.html');
    if (plan.mode==='chart') input(c.table,'.json');
  }
  if (Object.keys(result.files).length !== Object.keys(hashes).length || Object.entries(hashes).some(([f,sha])=>result.files[f]!==sha)) throw Error('Observed artifact changed');
  console.log(JSON.stringify({claim:'reported observations match; not a product pass', result:resultPath, sha256:digest(bytes), statuses:answers}));
} catch (error) { console.error(error.message); process.exitCode=1; }
