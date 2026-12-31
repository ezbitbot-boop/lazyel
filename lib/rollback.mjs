// Local tracked files only. Neither preview nor capture resets HEAD, touches the stash stack,
// or removes an untracked file. Recovery refs keep dirty snapshots reachable after git gc.
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonical, runGit, samePath } from './run.mjs';
import { UsageError, oneLine, sha256 } from './util.mjs';
import { mentionsPath } from './match.mjs';

const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const scope = ['--', '.', ':(exclude,top).lazyel'];
const git = (cwd, args, options) => runGit(cwd, ['--no-replace-objects', '-c', 'protocol.allow=never',
  '-c', `core.hooksPath=${process.platform === 'win32' ? 'NUL' : '/dev/null'}`,
  '-c', 'commit.gpgSign=false', '-c', 'submodule.recurse=false', ...args], options);
function checked(cwd, args) {
  const result = git(cwd,args);
  if (!result.ok) throw new UsageError(`rollback: Git ${args.find(a => !a.startsWith('-'))} 실패 (${oneLine(result.reason, 200)}). 작업 상태를 확인한다`);
  return result.stdout;
}
export const collisionText = file => `${JSON.stringify(file)} 자리에 Git이 추적하지 않는 파일이나 폴더가 있다. 덮어쓰지 않으려고 적용하지 않는다. 그것을 다른 곳으로 옮기거나 git add로 추적에 넣은 뒤 다시 미리보기`;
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
// Stash can reuse staged blobs without running safecrlf. Check the files about to be
// overwritten too: line endings on disk can differ even when the index matches HEAD.
function reversibleFiles(cwd, head, stash, restoring) {
  const candidates = new Set(restoring);
  if (stash) {
    const staged = git(cwd,['diff','--cached',...diffFlags,'--diff-filter=AMT',head,...scope]);
    if (!staged.ok) return false;
    for (const file of paths(staged.stdout)) candidates.add(file);
    const changed = git(cwd,['diff',...diffFlags,'--diff-filter=AMT',head,stash,...scope]);
    if (!changed.ok) return false;
    for (const file of paths(changed.stdout)) candidates.add(file);
  }
  try {
    // existsSync also answers for `a/b` while `a` is a file; lstat alone throws there.
    const files = [...candidates].filter(file => existsSync(join(cwd,file)) && lstatSync(join(cwd,file)).isFile());
    if (!files.every(file => samePath(canonical(join(cwd,file)), join(cwd,file)))) return false;
    // Git compares cleaned blobs. With ident (or a working-tree encoding)
    // that may hide a change in bytes that checkout cannot reproduce.
    if (files.length) {
      const attrs = git(cwd, ['check-attr', '-z', 'ident', 'working-tree-encoding', '--', ...files]);
      if (!attrs.ok) return false;
      const fields = attrs.stdout.split('\0');
      const inspect = new Set();
      for (let i = 0; i + 2 < fields.length; i += 3) {
        if (!['unspecified', 'unset'].includes(fields[i + 2])) inspect.add(fields[i]);
      }
      for (const file of inspect) {
        const output = git(cwd, ['cat-file', '--filters', `${stash || head}:${file}`], { encoding:null });
        if (!output.ok || !readFileSync(join(cwd, file)).equals(output.stdout)) {
          throw new UsageError(`rollback: ${JSON.stringify(file)} Git 속성 변환 후 원문과 달라 백업할 수 없다`);
        }
      }
    }
    // Only -w invokes Git's write-time conversion checks. The blobs are already in the snapshot.
    return !files.length || git(cwd,['-c','core.safecrlf=true','hash-object','-w','--',...files]).ok;
  } catch (error) {
    if (restoring.length && error instanceof UsageError) throw error;
    return false;
  }
}
export function captureCheckpoint(cwd, id, head, protectedNames, restoring = []) {
  if (!OID.test(head ?? '') || !supported(cwd, protectedNames)) return null;
  // A file whose times moved but not its text (chmod, a restore) looks changed to `stash create`, which
  // then finds nothing to keep and ends in 1. Its exit code only says that some file did change.
  git(cwd,['update-index','-q','--refresh']);
  const result = git(cwd,['-c','user.name=Lazyel','-c','user.email=lazyel@localhost','-c','core.safecrlf=true','stash','create']);
  if (!result.ok) return null;
  const stash = result.stdout.trim();
  if (!reversibleFiles(cwd,head,stash,restoring)) return null;
  if (!stash) return {hash:head, stash:false};
  // A stash can resurrect an index-only addition deleted from disk. Check both trees before pinning it.
  const diff = ['diff','--quiet','--no-ext-diff','--no-textconv'];
  if (!OID.test(stash) || !git(cwd,[...diff,stash,...scope]).ok
      || !git(cwd,[...diff,'--cached',`${stash}^2`,...scope]).ok
      || !git(cwd,['update-ref',`refs/lazyel/checkpoints/${id}/${stash}`,stash]).ok) return null;
  return {hash:stash, stash:true};
}
const paths = output => output.split('\0').filter(Boolean);
// New files that were staged and then deleted: neither git's own stash nor this one can keep that state.
export const stagedAndGone = cwd => { const added = git(cwd,['diff','--cached','--diff-filter=A','--name-only','-z',...scope]); return added.ok ? paths(added.stdout).filter(f => !lstatSync(join(cwd,f),{throwIfNoEntry:false})) : []; };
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
  if (plan.collision) throw new UsageError(`rollback: ${collisionText(plan.collision)}`);
  const tracked = new Set(paths(checked(cwd,['ls-files','-z',...scope])));
  const inTree = ref => new Set(paths(checked(cwd,['ls-tree','-r','--name-only','-z',ref])));
  const work = inTree(plan.hash), staged = plan.index === plan.hash ? work : inTree(plan.index);
  const restore = (ref, flags, files) => {
    if (files.length) checked(cwd,['--literal-pathspecs','restore','--source='+ref,...flags,'--',...files]);
  };
  // Files that were not there go first: one of them may lie in a folder that stands where a file was.
  restore(plan.hash, ['--staged','--worktree'], plan.files.filter(f => !work.has(f) && tracked.has(f)));
  restore(plan.hash, ['--staged','--worktree'], plan.files.filter(f => work.has(f)));
  restore(plan.index, ['--staged'], plan.files.filter(f => work.has(f) || staged.has(f)));
}
