import { createHash } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';

// Host-side card registry; the transport allowlist derives from these exact IDs.
export const cards = {
  K01: {
    ids: ['K01-handoff', 'K01-duplicate', 'K01-control'],
    argv: ['report', '--criteria', 'handoff.json'],
    receipt(r, c) {
      const {criteria, observations} = JSON.parse(c.files['handoff.json']);
      if (!Array.isArray(r.criteria) || r.criteria.length !== criteria.length ||
          r.observations !== c.good.observations || !equal(r.unconfirmed, c.good.unconfirmed)) return false;
      return criteria.every(({id, artifact, kind, check, input}) => {
        const row = r.criteria.find(row => row?.id === id);
        const artifactSha256 = createHash('sha256').update(c.files[artifact]).digest('hex');
        if (row?.artifact !== artifact || row.artifactSha256 !== artifactSha256 || row.status !== c.good.criteria[id]) return false;
        if (row.status === 'unconfirmed') return row.observation === null;
        return observations.some(({file,sha256}) => {
          if (row.observation !== sha256) return false;
          const record = JSON.parse(c.files[file]);
          return record.artifact === artifact && record.artifactSha256 === artifactSha256 &&
            record.kind === kind && record.check === check && record.input === input &&
            record.outcome === (row.status === 'observed' ? 'pass' : 'fail');
        });
      });
    },
  },
  K02: {
    core: 'db5808161beec697d35211305cbb686b234a44de',
    ids: ['K02-workload', 'K02-costs', 'K02-handoff'],
    argv: ['methods', '--ledger', 'ledger.json'],
    receipt: r => Array.isArray(r.methods) && r.methods.length >= 2 && Array.isArray(r.hold),
  },
  K06: {
    ids: ['K06-stale', 'K06-match', 'K06-control'],
    argv: ['refactor', 'preview', '--snapshot', 'change.json'],
    receipt(r,c) {
      const hash = text => createHash('sha256').update(text).digest('hex');
      const {file,readSha256,before,after} = JSON.parse(c.files['change.json']);
      const current = c.intervene?.replacement ?? c.files[file];
      if (r.file !== file || r.readSha256 !== readSha256 || r.currentSha256 !== hash(current) || r.applied !== false) return false;
      if (c.intervene) return r.status === 'stale' && r.currentSha256 !== readSha256 && r.range === null && r.proposedSha256 === null;
      const offset = current.indexOf(before);
      if (!before || offset < 0 || current.indexOf(before,offset+1) !== -1 || r.currentSha256 !== readSha256) return false;
      const line = i => current.slice(0,i).split('\n').length;
      const proposed = current.slice(0,offset) + after + current.slice(offset+before.length);
      return r.status === 'preview' && equal(r.range,{startLine:line(offset),endLine:line(offset+before.length-1)}) && r.proposedSha256 === hash(proposed);
    },
  },
  K08: {
    ids: ['K08-tailfail', 'K08-clean', 'K08-control'],
    argv: ['excerpt', 'build.log'],
    receipt(r, c) {
      const log = c.files['build.log'], last = r.sections?.at(-1);
      if (r.file !== 'build.log' || r.tailRead !== true || r.totalBytes !== Buffer.byteLength(log) || !(r.returnedBytes * 4 < r.totalBytes) ||
          last?.endLine !== log.split('\n').length - 1) return false;
      if (c.good.status === 'passed') return r.verdict === 'no-failure-marker' && r.failures.count === 0;
      return r.verdict === 'failure' && r.failures.lines[0] === c.good.line && last.text.split('\n').includes(c.good.evidence);
    },
  },
  K10: {
    ids: ['K10-repeat', 'K10-split', 'K10-control'],
    argv: ['failures', '--repairs', 'repairs.json'],
    receipt: (r, c) => r.attempts?.length === JSON.parse(c.files['repairs.json']).attempts.length &&
      r.boundary === c.good.boundary && r.repeats === c.good.repeats && r.decision === c.good.decision,
  },
};
