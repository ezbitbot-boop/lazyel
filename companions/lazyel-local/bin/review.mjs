#!/usr/bin/env node
import { windowsPrivate } from '../lib/windows-private.mjs';
import { createHash, createPrivateKey, randomBytes, sign } from 'node:crypto';
import { closeSync, constants, fchmodSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { requestLocalReview } from '../lib/client.mjs';

// Never print file contents, key material, paths, model output or network errors.
class Refusal extends Error {}
const refuse = message => { throw new Refusal(message); };
const requireSafe = ok => { if (!ok) refuse('Unsafe or changed local review binding.'); };
const existing = () => refuse('Response already exists. Inspect it and manually move or archive response.json before retrying.');
const hash = value => createHash('sha256').update(value).digest('hex');
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const exact = (x, keys) => object(x) && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k));
const sameNode = (a, b) => a.dev === b.dev && a.ino === b.ino;
const sameFile = (a, b) => sameNode(a, b) && a.ctimeNs === b.ctimeNs && a.size === b.size && a.mode === b.mode && a.nlink === b.nlink;
const stat = path => lstatSync(path, { bigint: true });
const canonical = path => requireSafe(realpathSync.native(path) === path);
const beneath = (root, path) => { const rel = relative(root, path); return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel); };
const parse = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));

// Read only the validated descriptor and at most its validated size, including if a file grows.
function readBound(path, limit, access = () => true) {
  canonical(path);
  const first = stat(path);
  requireSafe(first.isFile() && first.nlink === 1n && first.size <= BigInt(limit) && access(first));
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    requireSafe(sameFile(first, fstatSync(fd, { bigint: true })));
    const bytes = Buffer.alloc(Number(first.size));
    for (let offset = 0; offset < bytes.length;) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, null);
      requireSafe(n > 0); offset += n;
    }
    const check = () => { canonical(path); requireSafe(sameFile(first, stat(path))); };
    check(); return { bytes, check };
  } finally { closeSync(fd); }
}

const windows = process.platform === 'win32';
const owned = (path, s) => windows ? windowsPrivate(path) : s.uid === BigInt(process.getuid()) && !(s.mode & 0o022n);
function ensureOutside(workspace, dirs, files = []) {
  for (const dir of dirs) {
    canonical(dir);
    const s = stat(dir);
    requireSafe(!beneath(workspace, dir) && s.isDirectory() && (windows || owned(dir, s)));
  }
  if (windows) requireSafe(windowsPrivate(...dirs, ...files));
}

function claim(path, onExists) {
  try { return openSync(path, 'wx', 0o600); }
  catch (err) { if (err.code === 'EEXIST') onExists(); throw err; }
}

function checkNoResponse(dir) {
  if (lstatSync(join(dir, 'response.json'), { throwIfNoEntry: false })) existing();
}

function publish(envelope, check) {
  const tmp = '.response-' + randomBytes(16).toString('hex');
  const fd = openSync(tmp, 'wx', 0o600);
  const original = fstatSync(fd, { bigint: true });
  try {
    if (windows) requireSafe(windowsPrivate(resolve(tmp)));
    else fchmodSync(fd, 0o600);
    writeFileSync(fd, JSON.stringify(envelope) + '\n');
    check();
    requireSafe(sameFile(fstatSync(fd, { bigint: true }), stat(tmp)) && stat(tmp).nlink === 1n);
    // A rename could overwrite a response installed between check() and publication.
    try { linkSync(tmp, 'response.json'); }
    catch (err) { if (err.code === 'EEXIST') existing(); throw err; }
  } finally {
    try { if (sameNode(original, stat(tmp))) unlinkSync(tmp); }
    finally { closeSync(fd); }
  }
}

async function main(args) {
  if (args.length !== 2 || !args[0] || !/^\d{8}-\d{6}-[a-f\d]{4}$/.test(args[1]) || !process.env.LAZYEL_HOME || !isAbsolute(process.env.LAZYEL_HOME)) {
    refuse('Usage: set LAZYEL_HOME and run node bin/review.mjs <workspace> <run-id>.');
  }
  const [workspaceArg, runId] = args, workspace = resolve(workspaceArg), home = resolve(process.env.LAZYEL_HOME);
  canonical(workspace); ensureOutside(workspace, [home]);
  const dir = join(workspace, '.lazyel', 'runs', runId, 'local-review');
  canonical(dir);
  const mailbox = stat(dir);
  requireSafe(mailbox.isDirectory());
  // Windows locks the current directory against renames. Pin it immediately
  // before publication, then verify that it is still the original mailbox.
  if (!windows) process.chdir(dir);
  const checkDir = () => { canonical(dir); requireSafe(sameNode(mailbox, stat(dir)) && (windows || sameNode(mailbox, stat('.')))); };
  checkDir(); checkNoResponse(dir);

  const pointer = readBound(join(workspace, '.lazyel', 'open.json'), 8192);
  requireSafe(parse(pointer.bytes)?.id === runId);
  const input = readBound(join(dir, 'request.json'), 128 * 1024), q = parse(input.bytes);
  requireSafe(exact(q, ['version', 'id', 'runId', 'mode', 'model', 'packetDigest', 'packet']) && q.version === 1 &&
    typeof q.id === 'string' && /^[a-f0-9]{32}$/.test(q.id) && q.runId === runId && ['verify', 'summary', 'slop'].includes(q.mode) &&
    typeof q.model === 'string' && object(q.packet) && hash(JSON.stringify(q.packet)) === q.packetDigest);

  const configPath = join(home, 'config.json');
  const config = readBound(configPath, 64 * 1024, s => owned(configPath, s));
  const local = parse(config.bytes)?.lz?.localReview;
  requireSafe(exact(local, ['endpoint', 'model']) && local.model === q.model && typeof local.endpoint === 'string');
  const keyPath = join(home, 'local-review-private.pem');
  const pem = readBound(keyPath, 8192, s => owned(keyPath, s) &&
    (windows ? (s.mode & 0o600n) === 0o600n : (s.mode & 0o7777n) === 0o600n));
  let privateKey;
  try { privateKey = createPrivateKey(pem.bytes); } finally { pem.bytes.fill(0); }
  requireSafe(privateKey.asymmetricKeyType === 'ed25519');

  // Workspace cleanup must not re-arm a nonce. Claims contain no review data or key material.
  const claims = join(home, '.local-review-claims');
  try { mkdirSync(claims, { mode: 0o700 }); } catch (err) { if (err.code !== 'EEXIST') throw err; }
  ensureOutside(workspace, [claims]);
  const lock = join(claims, hash(JSON.stringify([workspace, runId])) + '.lock');
  const fd = claim(lock, () => refuse('A review for this run is active or was interrupted. Inspect the operator claim directory.'));
  const lockStat = fstatSync(fd, { bigint: true });
  const check = () => {
    checkDir(); pointer.check(); input.check(); config.check(); pem.check();
    ensureOutside(workspace, [home, claims], [keyPath, configPath]);
    requireSafe(sameFile(lockStat, stat(lock)));
    checkNoResponse(dir);
  };
  try {
    check();
    closeSync(claim(join(claims, q.id), () => refuse('Request nonce already claimed. A fresh request is required.')));
    const { model, verdict, summary } = await requestLocalReview(local, q.mode, q.packet);
    check(); requireSafe(model === q.model);
    const body = { version: 1, id: q.id, runId, mode: q.mode, model, packetDigest: q.packetDigest, verdict, summary };
    if (windows) process.chdir(dir);
    requireSafe(sameNode(mailbox, stat('.')));
    publish({ body, signature: sign(null, Buffer.from(JSON.stringify(body)), privateKey).toString('base64') }, check);
  } finally {
    try { if (sameNode(lockStat, stat(lock))) unlinkSync(lock); } finally { closeSync(fd); }
  }
}

try { await main(process.argv.slice(2)); }
catch (err) { console.error(err instanceof Refusal ? err.message : 'Local review failed; no fallback was attempted.'); process.exitCode = 1; }
