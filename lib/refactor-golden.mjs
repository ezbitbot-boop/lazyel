import {observeGoldenNode, windowsPrivate} from './run.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { mentionsPath } from './match.mjs';
import { UsageError } from './util.mjs';

const MAX_STREAM = 8 * 1024 * 1024, MAX_DOCUMENT = 48 * 1024 * 1024;
const LIMIT_MS = 5000, canonical = realpathSync.native;
const hex = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
const hash = text => createHash('sha256').update(text).digest('hex');
function refuse() { throw new UsageError('golden: 안전하지 않거나 불완전하거나 승인되지 않은 관찰이다'); }
// A reason the person can act on, kept in the verdict as well.
function stop(reason) { throw Object.assign(new UsageError(`golden: ${reason}`), {reason}); }
const UNSTEADY = '명령 출력이 실행마다 다르다 (시각·난수·순서 등). 같은 입력에 같은 바이트를 내는 명령을 쓴다';
function privateOwned(path, stat, mask = 0o077) {
  if (process.platform === 'win32') return windowsPrivate(path);
  return typeof process.getuid === 'function' && stat.uid === process.getuid() && !(stat.mode & mask);
}
function readPrivate(path, limit) {
  if (canonical(path) !== path) refuse();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = fstatSync(fd,{bigint:true}), st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.size > limit || !privateOwned(path, st)) refuse();
    const bytes = readFileSync(fd), after = lstatSync(path,{bigint:true});
    if (before.ino !== after.ino || before.dev !== after.dev || before.ctimeNs !== after.ctimeNs || bytes.length !== st.size || canonical(path) !== path) refuse();
    return bytes;
  } finally { closeSync(fd); }
}
function store(root,name,text) {
  const temp = join(root,`.tmp-${randomUUID()}`);
  writeFileSync(temp,text,{flag:'wx',mode:0o600});
  try { renameSync(temp,join(root,name)); } finally { if (existsSync(temp)) unlinkSync(temp); }
}
function location(ctx,found,create=false) {
  const workspace = canonical(ctx.workspace), id = found.run.id;
  if (workspace !== found.workspace || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(id)) refuse();
  const dir = join(workspace,'.lazyel','runs',id);
  if (found.dir !== dir || canonical(dir) !== dir) refuse();
  const root = join(dir,'golden');
  if (create && !existsSync(root)) mkdirSync(root,{mode:0o700});
  const st = lstatSync(root);
  if (canonical(root) !== root || !st.isDirectory() || !privateOwned(root, st)) refuse();
  return root;
}
function program(ctx,cmd) {
  if (typeof cmd !== 'string' || cmd.length > 2048) refuse();
  const [node,...args] = cmd.split(' ');
  if (node !== 'node' || !args.length || args.length > 32 || !/\.(?:[cm]?js)$/.test(args[0])) refuse();
  const protectedPaths = [...ctx.config.routing.protected.paths, ...ctx.registry.addons.flatMap(a => a.protected.paths)];
  const reads = [];
  for (const [i,arg] of args.entries()) {
    const token = arg.replace(/^\.\//,'');
    if (!/^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_.=-]*(?:\/[\p{L}\p{N}_][\p{L}\p{M}\p{N}_.=-]*)*$/u.test(token) || /(?:^|\/)(?:node_modules|credentials|secrets?)(?:[/.]|$)|\.(?:pem|key|p12|pfx)$/i.test(token)) refuse();
    const path = join(ctx.workspace,token);
    // Relative protection rules apply inside the workspace, not to host ancestors such as /private/tmp.
    if (protectedPaths.some(p => mentionsPath(isAbsolute(p) ? path : token,p))) refuse();
    if (i === 0 || arg.includes('/') || existsSync(path)) {
      if (/[*?,\r\n]/.test(path) || canonical(path) !== path) refuse();
      const st = lstatSync(path);
      if (!st.isFile() || st.nlink !== 1) refuse();
      reads.push(`--allow-fs-read=${path}`);
    }
  }
  return [...reads,'--',...args];
}
function validCommands(commands) {
  if (!Array.isArray(commands) || !commands.length || commands.length > 16 || new Set(commands).size !== commands.length) refuse();
}
// Node's experimental permission flag writes a PID-dependent startup banner.
// Match only that child's full banner, without decoding any product bytes.
function observedStderr({stderr,pid}, permission) {
  if (permission !== '--experimental-permission') return stderr;
  const banner = Buffer.from(`(node:${pid}) ExperimentalWarning: Permission is an experimental feature\n`
    + '(Use `node --trace-warnings ...` to show where the warning was created)\n');
  const index = stderr.indexOf(banner);
  if (index < 0) return stderr;
  return Buffer.concat([stderr.subarray(0,index), stderr.subarray(index + banner.length)]);
}

// With experimental permissions the CommonJS resolver can fail on its
// directory probe even when the exact file is allowed. Retry only an
// explicitly listed relative file by absolute path. Never grant a directory.
const resolveListed = `import Module from 'node:module';
import {dirname, resolve} from 'node:path';
const files = new Set(process.execArgv.filter(arg => arg.startsWith('--allow-fs-read=')).map(arg => arg.slice("--allow-fs-read=".length)));
const original = Module._resolveFilename;
Module._resolveFilename = function(request,parent,...rest) {
  try { return original.call(this,request,parent,...rest); }
  catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND' || !parent?.filename ||
        !(request.startsWith('./') || request.startsWith('../'))) throw error;
    const exact = resolve(dirname(parent.filename),request);
    if (!files.has(exact)) throw error;
    return original.call(this,exact,parent,...rest);
  }
};`;

function observe(ctx,found,commands,root,comparison = null) {
  validCommands(commands);
  const programs = comparison ? null : commands.map(cmd => program(ctx,cmd));
  const permission = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission';
  if (!process.allowedNodeEnvironmentFlags.has(permission)) refuse();
  const entries = []; let size = 0;
  function sample(args) {
    const experimental = permission === '--experimental-permission';
    const options = experimental && args.indexOf('--') > 1
      ? [`--import=data:text/javascript,${encodeURIComponent(resolveListed)}`, ...args] : args;
    const r=observeGoldenNode(ctx.workspace,permission,options,LIMIT_MS,MAX_STREAM);
    if (r.error?.code === 'ETIMEDOUT') stop(`명령이 ${LIMIT_MS / 1000}초 안에 끝나지 않았다`);
    if (r.error || (!Number.isInteger(r.status) && !r.signal) || !Buffer.isBuffer(r.stdout) || !Buffer.isBuffer(r.stderr)) refuse();
    // Identical permission failures can otherwise compare equal without ever loading the module.
    const errors = r.status === 1 ? r.stderr.toString() : '';
    if (/^(?:[ \t]*code: ['"]ERR_ACCESS_DENIED['"]|Error \[ERR_ACCESS_DENIED\])/m.test(errors) ||
        (experimental && errors.includes('MODULE_NOT_FOUND') && /^Error: Cannot find module ['"]\.\.?\//m.test(errors))) {
      stop('Node 권한 오류로 관찰하지 못했다. 필요한 입력 파일을 승인할 명령의 인자로 명시한다');
    }
    size += r.stdout.length + r.stderr.length;
    if (size > 32 * 1024 * 1024) refuse();
    return {stdout:r.stdout.toString('base64'),stderr:observedStderr(r,permission).toString('base64'),exit:r.status,signal:r.signal};
  }
  let failure;
  for (const [i,cmd] of commands.entries()) {
    if (!comparison) { entries.push(sample(programs[i])); continue; }
    try {
      const entry = sample(program(ctx,cmd));
      entries.push(entry);
      comparison.details.push({index:i,status:JSON.stringify(entry) === JSON.stringify(comparison.entries[i]) ? 'same' : 'changed'});
    } catch (error) {
      failure ??= error;
      comparison.details.push({index:i,status:'unavailable',reason:error.reason ?? '관찰 불가'});
    }
  }
  if (failure) throw failure;
  const document = JSON.stringify({version:1,workspace:ctx.workspace,id:found.run.id,commands,entries}), digest = hash(document);
  store(root,digest,document);
  return {version:1,commands:[...commands],digest};
}
function verify(ctx,found,recorded,root) {
  if (recorded?.version !== 1 || !hex(recorded.digest)) refuse();
  validCommands(recorded.commands);
  const bytes = readPrivate(join(root,recorded.digest),MAX_DOCUMENT);
  if (hash(bytes) !== recorded.digest) refuse();
  const doc = JSON.parse(bytes);
  if (doc.version !== 1 || doc.workspace !== ctx.workspace || doc.id !== found.run.id || JSON.stringify(doc.commands) !== JSON.stringify(recorded.commands)) refuse();
  return doc.entries;
}
function pinFor(ctx,found,from,to) {
  return hash(JSON.stringify(['refactor-update-v1',ctx.workspace,found.run.id,from,to]));
}
// The opening brief independently authorizes the literal commands, not a string read from project files.
export function captureGolden(ctx,found,commands) {
  const root = location(ctx,found,true), first = observe(ctx,found,commands,root);
  // Output that differs by itself would fail every later comparison, whatever the change did.
  if (observe(ctx,found,commands,root).digest !== first.digest) stop(UNSTEADY);
  return first;
}
export function compareGolden(ctx,found,recorded,details = []) {
  try {
    const root = location(ctx,found); store(root,'candidate','null');
    const entries = verify(ctx,found,recorded,root);
    const next = observe(ctx,found,recorded.commands,root,{entries,details});
    if (next.digest === recorded.digest) return {verdict:'pass',reason:'골든 관찰이 일치한다'};
    if (observe(ctx,found,recorded.commands,root).digest !== next.digest) return {verdict:'fail',reason:UNSTEADY};
    const pin = pinFor(ctx,found,recorded.digest,next.digest);
    store(root,'candidate',JSON.stringify({from:recorded.digest,to:next.digest}));
    return {verdict:'fail',reason:'골든 관찰이 바뀌었다',pin};
  } catch (error) { return {verdict:'fail',reason:error.reason ?? '골든 관찰을 쓸 수 없거나 안전하지 않다'}; }
}
export function updateGolden(ctx,found,recorded,pin) {
  const root = location(ctx,found); verify(ctx,found,recorded,root);
  const c = JSON.parse(readPrivate(join(root,'candidate'),512));
  if (!hex(pin) || c?.from !== recorded.digest || !hex(c.to) || pinFor(ctx,found,c.from,c.to) !== pin) refuse();
  const home = resolve(ctx.home), rel = relative(ctx.workspace,home), st = lstatSync(home);
  if ((!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)) || canonical(home) !== home || !st.isDirectory() || !privateOwned(home, st, 0o022)) refuse();
  const doc = JSON.parse(readPrivate(join(home,'refactor-approvals.json'),256*1024));
  if (!Array.isArray(doc?.approvals) || !doc.approvals.some(a => a?.workspace === ctx.workspace && a.pin === pin)) refuse();
  const next = {...recorded,digest:c.to}; verify(ctx,found,next,root);
  return next;
}
