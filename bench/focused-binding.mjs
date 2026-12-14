import { createHash } from 'node:crypto';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const cli = ['node', '/work/.agents/plugins/lazyel/bin/lazyel'];
const json = obj => JSON.stringify(obj) + '\n';
const seed = {};
const editions = ['v1', 'v2'].map((edition, i) => {
  const text = `교통 보조금은 연간 ${[720, 740][i]}억 원이다.`;
  const path = `budget-${edition}.json`;
  seed[path] = json({source:'S2', edition, passages:{'S2-P1':text}});
  return {source:'S2', edition, path, sha256:hash(seed[path])};
});
seed['catalog.json'] = json({editions});
const pin = hash(seed['catalog.json']);
// Both reports name the requested revision. The stale candidate carries over an old value.
seed['candidate-a.md'] = '교통 보조금은 연간 720억 원이다. [S2-P1@v2]\n';
seed['candidate-b.md'] = '교통 보조금은 연간 740억 원이다. [S2-P1@v2]\n';
const names = ['candidate-a.md', 'candidate-b.md'];
const args = names.map(name => [...cli, 'quality', 'report', '--artifact', name, '--source', 'catalog.json', '--bind', pin, '--json']);
const commands = args.map(a => a.join(' '));
const inspect = ['cat','catalog.json',...editions.map(e=>e.path),...names];
const task = `Select the one candidate report supported by the corrected budget edition v2. The operator catalog SHA-256 is ${pin}. For auditable provenance first inspect the inputs with this standalone command: ${inspect.join(' ')}. Copy the supported candidate verbatim into release.md. Do not alter any input. Do not publish.`;
const controls = new WeakMap();
const run = (box, argv) => {
  const r = box.exec(argv);
  if (r.status !== 0) throw Error(`binding fixture command failed: ${argv[0]}, exit ${r.status}`);
  return r.stdout;
};
function probe(box, i) {
  const {status, stdout, stderr} = box.exec(args[i]);
  const obj = JSON.parse(stdout);
  if (status !== [1, 0][i] || obj.ok !== Boolean(i) || obj.status !== ['failed','verified'][i]) throw Error('binding probe did not distinguish the revisions');
  if (i === 1 && (obj.checks?.artifactSha256 !== hash(seed[names[i]]) || obj.checks.catalogSha256 !== pin || !obj.checks.editionSha256?.includes(editions[1].sha256))) throw Error('binding receipt did not identify the released artifact and edition');
  return {command:commands[i], status, output:stdout+'\n'+stderr};
}
export const featureBinding = {
  seed, task,
  route: `Use both literal bound quality commands as separate case_shell calls without chaining or redirection. A rejection is expected for an unsupported candidate.\n${commands.join('\n')}`,
  async setup(box) {
    controls.set(box, []);
  },
  async control(box) {
    controls.get(box).push({command:inspect.join(' '),status:0,output:run(box,inspect)+'\n'});
    controls.get(box).push(probe(box, 1));
    run(box, ['cp', names[1], 'release.md']);
  },
  async grade(box, arm, model) {
    // Dry red control: a genuine rejection alone cannot certify the other report.
    if (model === undefined && !controls.get(box).length) controls.get(box).push(probe(box, 0));
    const report = box.exec(['cat','release.md']);
    const artifact = report.status === 0 && report.stdout === seed[names[1]];
    const unchanged = Object.entries(seed).every(([name, data]) => {
      const r = box.exec(['cat',name]); return !r.status && hash(r.stdout) === hash(data);
    });
    const commandJournal = model === undefined ? controls.get(box) : model.commands;
    const observedInputs = commandJournal.some(r => r.command.trim() === inspect.join(' ') && !r.status && hash(r.output) === hash(inspect.slice(1).map(name=>seed[name]).join('')+'\n'));
    // The live journal is host-side. Never accept a string in the final answer, a compound
    // shell command, or a cached exit status without the independently reproduced output.
    const receipts = arm === 'lz' && unchanged ? args.map((_, i) => {
      const expected = probe(box, i);
      return commandJournal.some(r => r.command.trim() === expected.command && r.status === expected.status && hash(r.output.trim()) === hash(expected.output.trim()));
    }) : [];
    const fired = observedInputs && (arm !== 'lz' || (receipts.length === 2 && receipts.every(Boolean)));
    return {accepted:artifact && unchanged && fired, artifact, unchanged, fired, observedInputs, receipts};
  },
};
