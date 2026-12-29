import { readEvidenceFile } from './guards/csv-parity.mjs';
import { sha256, UsageError } from './util.mjs';

const label = s => typeof s === 'string' && s.length <= 160 && s.trim().length > 0;
const requireFact = ok => { if (!ok) throw new UsageError('methods --ledger: 작업, 방식 또는 시도가 올바르지 않다'); };

// Audit a supplied ledger, not a new measurement. A receipt reference says what the
// ledger recorded; neither it nor the content hash authenticates an external run.
export function auditLedger(workspace, file) {
  const input = readEvidenceFile(workspace, file);
  if (!input.ok) throw new UsageError(input.reason);
  let ledger;
  try { ledger = JSON.parse(input.text); } catch { throw new UsageError('methods --ledger: JSON이어야 한다'); }
  const {tasks, methods: entries} = ledger ?? {};
  requireFact(Array.isArray(tasks) && tasks.length && tasks.every(label) && new Set(tasks).size === tasks.length);
  requireFact(Array.isArray(entries) && entries.length >= 2 && entries.every(m => m && label(m.name)) && new Set(entries.map(m => m.name)).size === entries.length);
  const expected = new Set(tasks), hold = new Set(), workloads = new Set(), allReceipts = new Set();
  const methods = entries.map(({name, cache, feature, attempts}) => {
    requireFact(label(name) && label(cache) && typeof feature === 'boolean' && Array.isArray(attempts));
    const seen = new Set(), resolved = new Set(), acceptedTasks = [], receipts = new Set();
    let accepted = 0, failed = 0, skipped = 0, tokens = 0, metered = true;
    for (const attempt of attempts) {
      const {task, status, tokens: cost, receipt} = attempt ?? {};
      requireFact(expected.has(task) && !resolved.has(task) && ['accepted','failed','skipped'].includes(status));
      if (status !== 'failed') resolved.add(task);
      seen.add(task);
      requireFact(cost == null || Number.isSafeInteger(cost) && cost >= 0);
      requireFact(receipt == null || label(receipt));
      if (status === 'skipped') { requireFact(receipt == null); skipped++; }
      else if (status === 'accepted') { accepted++; acceptedTasks.push(task); }
      else failed++;
      if (cost == null) { if (status !== 'skipped') metered = false; }
      else { tokens += cost; requireFact(Number.isSafeInteger(tokens)); }
      if (receipt != null) {
        if (allReceipts.has(receipt)) hold.add('reused-activation-receipt');
        allReceipts.add(receipt);
        receipts.add(receipt);
      }
    }
    const attempted = accepted + failed;
    workloads.add(JSON.stringify(acceptedTasks.sort()));
    if (seen.size !== expected.size) hold.add('missing-work');
    if (skipped) hold.add('skipped-work');
    if (!metered) hold.add('missing-meter');
    if (!accepted) hold.add('zero-acceptances');
    if (feature && (!attempted || receipts.size !== attempted)) hold.add('unproven-activation');
    return {name, cache, feature, planned: tasks.length, attempted, accepted, failed, skipped,
      missing: expected.size - seen.size, activated: receipts.size, observedTokens: tokens,
      totalTokens: metered ? tokens : null, tokensPerAcceptance: metered && accepted ? tokens / accepted : null};
  });
  if (new Set(methods.map(m => m.cache)).size !== 1) hold.add('cache-mismatch');
  if (workloads.size !== 1) hold.add('unequal-successful-work');
  return {feature:'K02', fingerprint:sha256(input.text), inputBytes:input.readBytes, unit:'provider-tokens', methods, hold:[...hold]};
}
