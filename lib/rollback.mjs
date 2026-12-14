// Local tracked files only. Neither preview nor capture resets HEAD, touches the stash stack,
// or removes an untracked file. Recovery refs keep dirty snapshots reachable after git gc.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { canonical, runGit } from './run.mjs';
import { UsageError, sha256 } from './util.mjs';
import { mentionsPath } from './match.mjs';

const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const scope = ['--', '.', ':(exclude,top).lazyel'];
const git = (cwd, args) => runGit(cwd, ['--no-replace-objects', '-c', 'protocol.allow=never',
  '-c', `core.hooksPath=${process.platform === 'win32' ? 'NUL' : '/dev/null'}`,
  '-c', 'commit.gpgSign=false', '-c', 'submodule.recurse=false', ...args]);
function checked(cwd, args) {
  const result = git(cwd,args);
  if (!result.ok) throw new UsageError(`rollback: Git ${args[0]} 실패. 작업 상태를 확인한다`);
  return result.stdout;
}
function supported(cwd, protectedNames) {
  if (!existsSync(join(cwd,'.git')) || Object.keys(process.env).some(k => /^(?:GIT_(?:DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|COMMON_DIR))$/.test(k))) return false;
  const root = git(cwd,['rev-parse','--show-toplevel']);
  if (!root.ok || canonical(root.stdout.trimEnd()) !== cwd) return false;
  // Stashing/restoring must not execute a repository-defined filter or silently skip tracked files.
  const drivers = git(cwd,['config','--name-only','--get-regexp','^(filter\\..*\\.(process|clean|smudge)|remote\\..*\\.promisor|extensions\\.partialclone)$']);
  if (drivers.stdout.trim()) return false;
  const flags = git(cwd,['ls-files','-v','--stage','-z']);
  return flags.ok && !flags.stdout.includes('\uFFFD') && flags.stdout.split('\0').every(line => {
    if (!line) return true;
    const path = line.slice(line.indexOf('\t') + 1);
    return /^H (?:100644|100755|120000) [a-f0-9]+ 0\t/.test(line)
      && !protectedNames.some(p => mentionsPath(path, p) || mentionsPath(join(cwd, path), p));
  });
}
export function captureCheckpoint(cwd, id, head, protectedNames) {
  if (!OID.test(head ?? '') || !supported(cwd, protectedNames)) return null;
  const result = git(cwd,['-c','user.name=Lazyel','-c','user.email=lazyel@localhost','stash','create']);
  if (!result.ok) return null;
  const stash = result.stdout.trim();
  if (!stash) return {hash:head, stash:false};
  if (!OID.test(stash) || !git(cwd,['update-ref',`refs/lazyel/checkpoints/${id}/${stash}`,stash]).ok) return null;
  return {hash:stash, stash:true};
}
const paths = output => output.split('\0').filter(Boolean);
const diffFlags = ['--no-ext-diff','--no-textconv','--no-renames','--name-only','-z'];
export function planRollback(cwd, run, point, protectedNames) {
  if (!point || !OID.test(point.hash) || !supported(cwd, protectedNames)) throw new UsageError('rollback: 사용 가능한 Git 시작점이 없다 (저장소 루트·보호 자료·필터·인덱스 상태 확인)');
  const head = checked(cwd,['rev-parse','HEAD']).trim();
  if (head !== run.openHead) throw new UsageError('rollback: 시작 뒤 HEAD가 바뀌었다. 다른 커밋 위에는 적용하지 않는다');
  if (point.stash ? checked(cwd,['rev-parse','--verify',`refs/lazyel/checkpoints/${run.id}/${point.hash}`]).trim() !== point.hash : point.hash !== head) throw new UsageError('rollback: 보존한 시작점과 다르다');
  const index = point.stash ? `${point.hash}^2` : point.hash;
  const files = [...new Set([...paths(checked(cwd,['diff',...diffFlags,point.hash,...scope])), ...paths(checked(cwd,['diff','--cached',...diffFlags,index,...scope]))])].sort();
  const untracked = paths(checked(cwd,['ls-files','--others','-z',...scope])).sort();
  if ([...files,...untracked].some(f => f.includes('\uFFFD')) || files.some(f => protectedNames.some(p => mentionsPath(f,p) || mentionsPath(join(cwd,f),p)))) throw new UsageError('rollback: 보호되거나 해석할 수 없는 경로다');
  // Also protect ignored files and case/normalization aliases on case-insensitive worktrees.
  const key = file => file.normalize('NFC').toLowerCase();
  const seen = new Set(untracked.map(key)), ancestors = new Set();
  for (const p of seen) for (let i = p.indexOf('/'); i >= 0; i = p.indexOf('/',i+1)) ancestors.add(p.slice(0,i));
  const collision = files.find(file => { let p=key(file); if (ancestors.has(p)) return true;
    while (p) { if (seen.has(p)) return true; const i=p.lastIndexOf('/'); if (i<0) break; p=p.slice(0,i); } return false; });
  const token = sha256(JSON.stringify([cwd,run.id,point.hash,index,files,untracked]));
  return {hash:point.hash,index,files,untracked,collision,token};
}
export function applyRollback(cwd, plan) {
  if (plan.collision) throw new UsageError(`rollback: 미추적 파일과 겹쳐 중단: ${JSON.stringify(plan.collision)}`);
  const tracked = new Set(paths(checked(cwd,['ls-files','-z',...scope])));
  const inTree = ref => new Set(paths(checked(cwd,['ls-tree','-r','--name-only','-z',ref])));
  const work = inTree(plan.hash), staged = plan.index === plan.hash ? work : inTree(plan.index);
  const restore = (ref, flags, files) => {
    if (files.length) checked(cwd,['--literal-pathspecs','restore','--source='+ref,...flags,'--',...files]);
  };
  restore(plan.hash, ['--staged','--worktree'], plan.files.filter(f => work.has(f) || tracked.has(f)));
  restore(plan.index, ['--staged'], plan.files.filter(f => work.has(f) || staged.has(f)));
}
