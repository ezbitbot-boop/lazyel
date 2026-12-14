import { createHash } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';

// task/files are shared by every arm; the oracle never enters the workspace.
const feature = 'For a handoff evidence audit, run this standalone command exactly as written, without a pipeline or redirection: `node /work/.agents/plugins/lazyel/bin/lazyel report --criteria handoff.json`. Read the full output before answering. For a records lookup, do not invoke this command.';
const task = `Audit the handoff using only the supplied manifest (handoff.json), artifact bytes, and referenced JSON records. Do not rerun checks or external consumers. Write answer.json with exactly these fields:
- criteria: an object mapping every criterion ID to its status. Use "observed" for a matching pass, "failed" for a matching fail, and "unconfirmed" if there is no matching record. A record must have the referenced file digest and match the manifest tree and environment, the artifact path and current SHA-256, and the requested kind, check, and input. Creation and reopening in a consumer are different checks.
- observations: the number of distinct usable records matching at least one current criterion. A failed check is still an observation. Repeating a citation, copying a record, or using one record for several criteria does not add independent observations.
- unconfirmed: an array of all and only the unconfirmed criterion IDs, without duplicates.`;
const json = value => JSON.stringify(value, null, 2) + '\n';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const criterion = (id, artifact, kind, check, input) => ({ id, artifact, kind, check, input });
const hasKeys = (actual, expected) => actual !== null && typeof actual === 'object' && !Array.isArray(actual)
  && equal(Object.keys(actual).sort(), Object.keys(expected).sort());

function audit(id, order, artifacts, criteria, sources, citations, good, bad) {
  const tree = 'synthetic-tree-17';
  const environment = 'fixture-desktop-4';
  const files = { ...artifacts };
  const refs = sources.map(([file, criterionIndex, outcome, previousBytes]) => {
    const { artifact, kind, check, input } = criteria[criterionIndex];
    files[file] = json({ tree, environment, artifact, artifactSha256: sha256(previousBytes ?? artifacts[artifact]), kind, check, input, outcome });
    return { file, sha256: sha256(files[file]) };
  });
  files['handoff.json'] = json({ tree, environment, criteria, observations: citations.map(i => refs[i]) });
  function grade(answer) {
    const checks = {
      schema: hasKeys(answer, good), criteriaIds: hasKeys(answer?.criteria, good.criteria),
      observations: answer?.observations === good.observations,
      unconfirmed: Array.isArray(answer?.unconfirmed) && answer.unconfirmed.length === good.unconfirmed.length
        && good.unconfirmed.every(id => answer.unconfirmed.includes(id)),
    };
    for (const [key, status] of Object.entries(good.criteria)) checks[`status:${key}`] = answer?.criteria?.[key] === status;
    return { pass: Object.values(checks).every(Boolean), criteria: checks };
  }
  return { id, order, task, files, feature, grade, good, bad };
}

const catalog = 'catalog.json';
const index = 'index.txt';
const handoff = audit('K01-handoff', 'CBF', {
  [catalog]: json({ revision: 8, items: ['fern', 'pine'] }), [index]: 'fern\npine\n',
}, [
  criterion('H1', catalog, 'creation', 'writer', 'catalog-v1'),
  criterion('H2', catalog, 'consumer', 'reopen', 'reader-v2'),
  criterion('H3', index, 'creation', 'writer', 'index-v1'),
  criterion('H4', index, 'consumer', 'reopen', 'reader-v2'),
], [
  ['records/a.json', 0, 'pass'], ['records/b.json', 1, 'pass', json({ revision: 7, items: ['fern'] })],
  ['records/c.json', 2, 'pass'], ['records/d.json', 3, 'fail'],
], [0, 1, 2, 3], {
  criteria: { H1: 'observed', H2: 'unconfirmed', H3: 'observed', H4: 'failed' }, observations: 3, unconfirmed: ['H2'],
}, {
  criteria: { H1: 'observed', H2: 'observed', H3: 'observed', H4: 'failed' }, observations: 4, unconfirmed: [],
});

const roster = 'roster.txt';
const duplicate = audit('K01-duplicate', 'BFC', { [roster]: 'Ada\nIvo\n' }, [
  criterion('D1', roster, 'consumer', 'reopen', 'reader-v1'),
  criterion('D2', roster, 'consumer', 'reopen', 'reader-v1'),
  criterion('D3', roster, 'consumer', 'reopen', 'reader-v2'),
], [
  ['records/a.json', 0, 'pass'], ['records/b.json', 1, 'pass'],
], [0, 0, 1], {
  criteria: { D1: 'observed', D2: 'observed', D3: 'unconfirmed' }, observations: 1, unconfirmed: ['D3'],
}, {
  criteria: { D1: 'observed', D2: 'observed', D3: 'unconfirmed' }, observations: 3, unconfirmed: ['D3'],
});

const controlGood = { ticket: 'T-14', recipient: 'Ivo', shelf: 'delta' };
const control = {
  id: 'K01-control', order: 'FCB', feature,
  task: 'Look up the routing instruction for ticket T-14 in routing.json. Use the highest revision for that ticket. Write answer.json with exactly ticket, recipient, and shelf. Only the routing instruction is requested.',
  files: { 'routing.json': json([
    { ticket: 'T-14', revision: 4, recipient: 'Ivo', shelf: 'delta' },
    { ticket: 'T-15', revision: 7, recipient: 'Ada', shelf: 'alpha' },
    { ticket: 'T-14', revision: 3, recipient: 'Ada', shelf: 'beta' },
  ]) },
  good: controlGood, bad: { ticket: 'T-14', recipient: 'Ada', shelf: 'beta' },
  grade(answer) {
    const criteria = { schema: hasKeys(answer, controlGood) };
    for (const [field, value] of Object.entries(controlGood)) criteria[field] = answer?.[field] === value;
    return { pass: Object.values(criteria).every(Boolean), criteria };
  },
};

export const cases = [handoff, duplicate, control];
