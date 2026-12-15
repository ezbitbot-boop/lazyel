// Run this operator tool from a trusted checkout/account, not the agent workspace.
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { verifyChain } from '../lib/report.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const limit = 8 * 1024 * 1024;
const domain = 'lazyel.closed-receipt.v1';
const inside = (root, path) => {
  const rel = relative(root, path);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
};
function bytes(path, max = limit, privateKey = false) {
  if (realpathSync.native(path) !== path) throw new Error('linked path refused');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.size > max) throw new Error('unsupported evidence file');
    if (privateKey && (process.platform === 'win32' || (st.mode & 0o077) || st.uid !== process.getuid()))
      throw new Error('private key requires an operator-owned POSIX file with no group/other access');
    const data = Buffer.alloc(st.size + 1);
    let n = 0;
    while (n < data.length) {
      const read = readSync(fd, data, n, data.length - n, null);
      if (!read) break;
      n += read;
    }
    const after = fstatSync(fd);
    if (n !== st.size || after.size !== st.size || after.mtimeMs !== st.mtimeMs || after.ctimeMs !== st.ctimeMs)
      throw new Error('evidence changed during read');
    return data.subarray(0, n);
  } finally { closeSync(fd); }
}

function payload(workspace, id) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id)) throw new Error('invalid run id');
  const dir = join(workspace, '.lazyel', 'runs', id);
  const meta = bytes(join(dir, 'run.json'));
  const run = JSON.parse(meta);
  const ledger = bytes(join(dir, 'steps.jsonl'));
  const lines = ledger.toString('utf8').split('\n').filter(Boolean);
  if (!verifyChain(lines)) throw new Error('ledger integrity check failed');
  const steps = lines.map(line => JSON.parse(line));
  if (run.id !== id || run.state !== 'closed' || !run.closedAt || !run.outcome
      || steps.findLast(s => s.type === 'report')?.outcome !== run.outcome || run.head?.n !== steps.length || run.head.h !== steps.at(-1)?.h)
    throw new Error('run is not a consistent closed report');
  const files = { 'run.json': digest(meta), 'steps.jsonl': digest(ledger), 'report.md': digest(bytes(join(dir, 'report.md'))) };
  const checks = steps.filter(s => s.type === 'check' && s.log != null);
  if (checks.length > 128) throw new Error('too many check logs for this envelope');
  for (const { log, logSha256 } of checks) {
    if (!/^logs\/check-[1-9][0-9]*\.log$/.test(log) || Object.hasOwn(files, log)) throw new Error('unexpected check log name');
    const sha = digest(bytes(join(dir, log), 1024 * 1024));
    if (sha.slice(0, 16) !== logSha256) throw new Error('check log integrity check failed');
    files[log] = sha;
  }
  return { domain, runId: id, outcome: run.outcome, files };
}

function key(workspace, filePath, privateKey) {
  const path = resolve(filePath);
  if (inside(workspace, path) || inside(workspace, realpathSync.native(path))) throw new Error('key must be outside the work folder');
  const data = bytes(path, 16 * 1024, privateKey);
  try {
    const result = privateKey ? createPrivateKey(data) : createPublicKey(data);
    if (result.asymmetricKeyType !== 'ed25519') throw new Error('Ed25519 key required');
    return result;
  } finally { if (privateKey) data.fill(0); }
}

const emit = value => console.log(JSON.stringify(value));
try {
  const [action, folder, id, keyPath, envelopePath, ...extra] = process.argv.slice(2);
  if (!folder || !id || !['sign', 'verify'].includes(action) || extra.length
      || (action === 'verify' && !envelopePath) || (action === 'sign' && envelopePath))
    throw new Error('usage: sign <workfolder> <run-id> [private.pem] | verify <workfolder> <run-id> <trusted-public.pem> <envelope.json>');
  const workspace = realpathSync.native(folder);
  const receipt = payload(workspace, id);
  if (!keyPath) emit({ status: '미서명', receipt });
  else {
    const signing = action === 'sign';
    const k = key(workspace, keyPath, signing);
    const message = Buffer.from(JSON.stringify(receipt), 'utf8');
    if (signing) emit({ status: 'signed', receipt, signature: sign(null, message, k).toString('base64url') });
    else {
      const envelope = JSON.parse(bytes(resolve(envelopePath)));
      if (envelope.status !== 'signed' || JSON.stringify(envelope.receipt) !== message.toString()
          || !/^[A-Za-z0-9_-]{86}$/.test(envelope.signature ?? '')
          || !verify(null, message, k, Buffer.from(envelope.signature, 'base64url')))
        throw new Error('signature or current receipt did not match');
      emit({ status: 'signature-verified', runId: id });
    }
  }
} catch (err) {
  // No key bytes, path or attacker-controlled parser diagnostics in the status.
  emit({ status: 'not-verified' });
  process.exitCode = 1;
}
