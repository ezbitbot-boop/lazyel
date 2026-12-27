// Run this operator tool from a trusted checkout/account, not the agent workspace.
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { verifyChain } from '../lib/report.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const limit = 8 * 1024 * 1024;
const domain = 'lazyel.closed-receipt.v1';
const inside = (root, path) => {
  const rel = relative(root, path);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
};
// This tool's own refusals: fixed text, so it can be shown as the reason.
class Refused extends Error {}

// macOS keeps /tmp, /var and /etc as root's links into /private. Only root can change a link that
// sits in / and belongs to root, so that first step is followed; any later link is still refused.
function named(filePath) {
  const path = resolve(filePath);
  if (process.platform === 'win32') return path;
  const top = sep + path.split(sep)[1];
  const st = lstatSync(top, { throwIfNoEntry: false });
  return st?.isSymbolicLink() && st.uid === 0 ? join(realpathSync.native(top), path.slice(top.length)) : path;
}
function bytes(path, max = limit, privateKey = false) {
  if (realpathSync.native(path) !== path) throw new Refused('링크를 거치는 경로는 거부한다. 실제 경로를 준다');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.size > max) throw new Refused('지원하지 않는 증거 파일이다');
    if (privateKey && (process.platform === 'win32' || (st.mode & 0o077) || st.uid !== process.getuid()))
      throw new Refused('개인 키는 운영자 소유이고 그룹·기타 접근이 없는 POSIX 파일이어야 한다');
    const data = Buffer.alloc(st.size + 1);
    let n = 0;
    while (n < data.length) {
      const read = readSync(fd, data, n, data.length - n, null);
      if (!read) break;
      n += read;
    }
    const after = fstatSync(fd);
    if (n !== st.size || after.size !== st.size || after.mtimeMs !== st.mtimeMs || after.ctimeMs !== st.ctimeMs)
      throw new Refused('읽는 동안 증거가 바뀌었다');
    return data.subarray(0, n);
  } finally { closeSync(fd); }
}

function payload(workspace, id) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id)) throw new Refused('실행 ID가 올바르지 않다');
  const dir = join(workspace, '.lazyel', 'runs', id);
  const meta = bytes(join(dir, 'run.json'));
  const run = JSON.parse(meta);
  const ledger = bytes(join(dir, 'steps.jsonl'));
  const lines = ledger.toString('utf8').split('\n').filter(Boolean);
  if (!verifyChain(lines)) throw new Refused('원장 무결성 확인에 실패했다');
  const steps = lines.map(line => JSON.parse(line));
  if (run.id !== id || run.state !== 'closed' || !run.closedAt || !run.outcome
      || steps.findLast(s => s.type === 'report')?.outcome !== run.outcome || run.head?.n !== steps.length || run.head.h !== steps.at(-1)?.h)
    throw new Refused('일관되게 닫힌 보고가 아니다');
  const files = { 'run.json': digest(meta), 'steps.jsonl': digest(ledger), 'report.md': digest(bytes(join(dir, 'report.md'))) };
  // The report as it was closed, but for the lines `lazyel report` adds later; `lazyel report` says so too when it was edited since.
  const sealed = steps.findLast(s => s.type === 'report')?.reportSha256;
  const report = bytes(join(dir, 'report.md')).toString('utf8').replace(/(?:^추가 \d{4}-[^\n]*\n)+(?![\s\S])/m,
    (added) => added.split('\n').filter(line => line && !steps.some(s => s.type === 'resolve' && line.startsWith(`추가 ${s.ts}: 단계 ${s.target} `))).join('\n'));
  if (sealed && !digest(Buffer.from(report)).startsWith(sealed)) throw new Refused('report.md가 닫은 뒤에 바뀌었다');
  const checks = steps.filter(s => s.type === 'check' && s.log != null);
  if (checks.length > 128) throw new Refused('이 봉투에 담기에는 검사 로그가 너무 많다');
  for (const { log, logSha256 } of checks) {
    if (!/^logs\/check-[1-9][0-9]*\.log$/.test(log) || Object.hasOwn(files, log)) throw new Refused('예상하지 않은 검사 로그 이름이다');
    const sha = digest(bytes(join(dir, log), 1024 * 1024));
    if (sha.slice(0, 16) !== logSha256) throw new Refused('검사 로그 무결성 확인에 실패했다');
    files[log] = sha;
  }
  return { domain, runId: id, outcome: run.outcome, files };
}

function key(workspace, filePath, privateKey) {
  const path = named(filePath);
  if (inside(workspace, path) || inside(workspace, realpathSync.native(path))) throw new Refused('키는 작업 폴더 밖에 있어야 한다');
  const data = bytes(path, 16 * 1024, privateKey);
  try {
    const result = privateKey ? createPrivateKey(data) : createPublicKey(data);
    if (result.asymmetricKeyType !== 'ed25519') throw new Refused('Ed25519 키가 필요하다');
    return result;
  } finally { if (privateKey) data.fill(0); }
}

const emit = value => console.log(JSON.stringify(value));
try {
  const [action, folder, id, keyPath, envelopePath, ...extra] = process.argv.slice(2);
  if (!folder || !id || !['sign', 'verify'].includes(action) || extra.length
      || (action === 'verify' && !envelopePath) || (action === 'sign' && envelopePath))
    throw new Refused('사용법: sign <작업 폴더> <실행 ID> [private.pem] | verify <작업 폴더> <실행 ID> <신뢰하는 public.pem> <envelope.json>');
  const workspace = realpathSync.native(folder);
  const receipt = payload(workspace, id);
  if (!keyPath) emit({ status: '미서명', receipt });
  else {
    const signing = action === 'sign';
    const k = key(workspace, keyPath, signing);
    const message = Buffer.from(JSON.stringify(receipt), 'utf8');
    if (signing) emit({ status: 'signed', receipt, signature: sign(null, message, k).toString('base64url') });
    else {
      const envelope = JSON.parse(bytes(named(envelopePath)));
      if (envelope?.status !== 'signed' || JSON.stringify(envelope.receipt) !== message.toString()
          || !/^[A-Za-z0-9_-]{86}$/.test(envelope.signature ?? '')
          || !verify(null, message, k, Buffer.from(envelope.signature, 'base64url')))
        throw new Refused('서명 또는 현재 확인 기록이 맞지 않는다');
      emit({ status: 'signature-verified', runId: id });
    }
  }
} catch (err) {
  // No key bytes, path or attacker-controlled parser diagnostics: this tool's own words, or a system error's code.
  const reason = err instanceof Refused ? err.message : err?.syscall ? `파일을 읽지 못했다 (${err.code})` : '키나 기록의 형식을 읽지 못했다';
  emit({ status: 'not-verified', reason });
  process.exitCode = 1;
}
