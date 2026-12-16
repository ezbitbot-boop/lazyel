// Which copy of the core ran: its version and, when the plugin folder is the top of its own git
// repository, the commit and whether it had local changes. A run record then says what code made
// it, and doctor shows the same. From lazyneon's provenance.

import { existsSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { runGit } from './run.mjs';
import { ROOT, coreVersion } from './util.mjs';

let rootCache = null;

function rootGitStamp(root) {
  const gitDir = join(root, '.git');
  const stamp = (file) => {
    try {
      const s = statSync(file);
      return `${s.mtimeMs}:${s.size}`;
    } catch {
      return '';
    }
  };
  return `${stamp(join(gitDir, 'HEAD'))}|${stamp(join(gitDir, 'index'))}`;
}

export function coreProvenance(root = ROOT) {
  const version = coreVersion(root);
  // Only a folder that has its own `.git` entry can be the top of its own repository.
  if (!existsSync(join(root, '.git'))) return { version, commit: null, dirty: null };
  const isRoot = root === ROOT;
  const stamp = isRoot ? rootGitStamp(root) : null;
  if (isRoot && rootCache && rootCache.version === version && rootCache.stamp === stamp) {
    return { ...rootCache.value };
  }
  const top = runGit(root, ['rev-parse', '--show-toplevel']);
  let own = false;
  try {
    own = top.ok && realpathSync.native(top.stdout.trimEnd()) === realpathSync.native(root);
  } catch {
    own = false;
  }
  // Installed inside some other repository (a dotfiles repo, a monorepo): its commit is not ours.
  if (!own) return { version, commit: null, dirty: null };
  const head = runGit(root, ['rev-parse', '--short=12', 'HEAD']);
  const changes = runGit(root, ['status', '--porcelain', '--untracked-files=no']);
  const value = {
    version,
    commit: head.ok ? head.stdout.trim() || null : null,
    dirty: changes.ok ? changes.stdout.trim().length > 0 : null,
  };
  if (isRoot) rootCache = { version, stamp, value };
  return { ...value };
}

export const provenanceText = (p) => (p.commit ? `${p.version} ${p.commit}${p.dirty ? ' (고친 채)' : ''}` : `${p.version} (커밋 모름: 플러그인 폴더가 자기 저장소의 맨 위가 아니다)`);
