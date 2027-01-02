// Local observation only. A cached tracking ref is not a delivery receipt.
import {spawnSync} from 'node:child_process';
import {existsSync, realpathSync} from 'node:fs';
import {join, normalize} from 'node:path';

export function gitHandoff(workspace, paths) {
  const unknown = {trackedChanges:null, untracked:null, upstream:null, ahead:null};
  if (!existsSync(join(workspace,'.git'))) return unknown;
  const git = (...args) => spawnSync('git', ['--no-optional-locks','--no-replace-objects',
    '-c','protocol.allow=never','-c','core.fsmonitor=false','-c','core.untrackedCache=false',...args], {
    cwd:workspace, env:{PATH:process.env.PATH, HOME:process.env.HOME, SystemRoot:process.env.SystemRoot,
      GIT_CONFIG_NOSYSTEM:process.env.GIT_CONFIG_NOSYSTEM, GIT_CONFIG_GLOBAL:process.env.GIT_CONFIG_GLOBAL,
      LC_ALL:'C', GIT_TERMINAL_PROMPT:'0', GIT_ALLOW_PROTOCOL:'', GIT_NO_LAZY_FETCH:'1'},
    encoding:'utf8', timeout:5000, maxBuffer:4*1024*1024, windowsHide:true,
  });
  const root = git('rev-parse','--show-toplevel');
  if (root.status !== 0 || normalize(root.stdout.trimEnd()) !== realpathSync.native(workspace)) return unknown;
  // Even status can invoke a repository-defined clean filter. Never execute it to make a warning.
  const drivers = git('config','--name-only','--get-regexp','^(filter\\..*\\.(process|clean)|remote\\..*\\.promisor|extensions\\.partialclone)$');
  if (drivers.status !== 1) return unknown;
  const status = git('status','--porcelain=v2','-z','--branch','--ahead-behind','--no-renames','--untracked-files=all',
    '--ignore-submodules=none','--','.',':(exclude,top).lazyel');
  if (status.status !== 0) return unknown;
  const state = parseStatus(status.stdout, paths);
  if (status.stderr?.trim()) state.untracked = null;
  if (state.upstream) {
    const ref = git('rev-parse','--symbolic-full-name','@{upstream}');
    if (ref.status !== 0 || !ref.stdout.startsWith('refs/remotes/')) {
      state.upstream = null;
      state.ahead = null;
    }
  }
  return state;
}

export function parseStatus(output, paths) {
  let trackedChanges=0, untracked=0, upstream=null, ahead=null;
  for (const line of output.split('\0')) {
    if (line.startsWith('? ')) {
      untracked++;
      paths?.push(line.slice(2));
    } else if (/^[1u] /.test(line)) {
      trackedChanges++;
      // Porcelain v2 has eight fields before the path, ten for an unmerged entry.
      paths?.push(line.replace(line[0] === 'u' ? /^(?:[^ ]+ ){10}/ : /^(?:[^ ]+ ){8}/, ''));
    } else if (line.startsWith('# branch.upstream ')) upstream=line.slice('# branch.upstream '.length);
    else if (/^# branch\.ab \+\d+ -\d+$/.test(line)) ahead=Number(line.split(' ')[2]);
  }
  return {trackedChanges,untracked,upstream,ahead:upstream ? ahead : null};
}
