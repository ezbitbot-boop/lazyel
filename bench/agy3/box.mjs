import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';

const image = 'sha256:8bb7f91e16af8029019073721fa8bc11546e2890d6541b60ab0a11b011be639e';
const plugin = '/work/.agents/plugins/lazyel';
const role = 'org.lazyel.agy3.role', owner = 'org.lazyel.agy3.owner';
const environment = {
  HOME: '/tmp/home', PATH: '/usr/local/bin:/usr/bin:/bin', LAZYEL_HOME: '/tmp/lz-home',
  LAZYEL_ADDONS_DIR: '/lz-addons', LAZYEL_SESSION_MODEL: 'openai-codex/gpt-6.2-astra', LAZYEL_HEADLESS: '1',
  GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
  npm_config_registry: 'http://127.0.0.1:1/',
};
function check(ok, what) { if (!ok) throw Error(`agy3 box refused: ${what}`); }
export function docker(args, timeout = 30000, maxBuffer = 256 * 1024, input) {
  const r = spawnSync('/opt/homebrew/bin/docker', ['--config', '/var/empty', '--host',
    'unix:///Users/me/.config/saessak/colima/default/docker.sock', ...args], {
    cwd: '/', env: {HOME: '/var/empty', PATH: '/usr/bin:/bin'}, encoding: 'utf8', timeout, maxBuffer, input, killSignal: 'SIGKILL',
  });
  if (r.error) throw r.error;
  check(Number.isInteger(r.status), 'docker process');
  return {status: r.status, stdout: r.stdout, stderr: r.stderr};
}
function must(r, what) { check(r.status === 0, what); return r.stdout.trim(); }
function directory(p) {
  check(typeof p === 'string' && path.isAbsolute(p) && !/[,\x00-\x1f]/.test(p), 'archive path');
  const real = fs.realpathSync(p);
  check(fs.lstatSync(p).isDirectory(), 'archive directory');
  return real;
}
// Only ordinary public archive entries are transferable. Never open symlinks,
// special files, hidden credentials or host repository metadata to seed a box.
function archive(root, seed) {
  const files = []; let bytes = 0, entries = 0;
  function walk(rel) {
    for (const name of fs.readdirSync(path.join(root, rel))) {
      check(++entries <= 2048 && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(name) && rel.length < 512, 'archive entry');
      const file = path.join(rel, name), host = path.join(root, file), s = fs.lstatSync(host);
      if (s.isDirectory()) walk(file);
      else {
        check(s.isFile() && s.nlink === 1 && (bytes += s.size) <= (seed ? 2 : 32) * 1024 * 1024, 'archive file');
        if (seed) files.push([file, fs.readFileSync(host).toString('base64'), s.mode & 0o111 ? 0o755 : 0o644]);
      }
    }
  }
  walk(''); return files;
}
function inspect(id) { return JSON.parse(must(docker(['inspect','--type','container',id]), 'inspect'))[0]; }

// Runs inside the box before any untrusted process. No host environment is passed.
async function initialize() {
  const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
  const check = (ok, what) => { if (!ok) throw Error(what); };
  check(process.getuid() === 65534 && process.getgid() === 65534 && process.cwd() === '/work' && process.env.HOME === '/tmp/home', 'identity');
  const keys = new Set([...Object.keys(expectedEnv), 'HOSTNAME']);
  check(Object.keys(process.env).every(k => keys.has(k)) && Object.entries(expectedEnv).every(([k,v]) => process.env[k] === v), 'exec environment');
  check(fs.readdirSync('/sys/class/net').every(n => n === 'lo') && !fs.readFileSync('/proc/net/route','utf8').trim().split('\n').slice(1).some(l => !/^lo\s/.test(l)), 'network route');
  await new Promise((resolve,reject) => {
    const socket = net.connect(443, '192.0.2.1');
    socket.setTimeout(1500, () => { socket.destroy(); reject(Error('indeterminate network probe')); });
    socket.once('connect', () => { socket.destroy(); reject(Error('unexpected outbound connection')); });
    socket.once('error', e => ['ENETUNREACH','EHOSTUNREACH','EPERM','EACCES'].includes(e.code) ? resolve() : reject(e));
  });
  for (const p of ['/root/.ssh','/var/run/docker.sock','/run/docker.sock','/Users','/tmp/home','/tmp/lz-home']) check(!fs.existsSync(p), 'unexpected host state');
  check(!fs.readdirSync('/lz-addons').length, 'addons');
  check(fs.readdirSync('/work').join() === '.agents' && fs.readdirSync('/tmp').length === 0, 'workspace not fresh');
  const mountLines = fs.readFileSync('/proc/self/mountinfo','utf8').trim().split('\n').map(l => l.split(' '));
  for (const dest of ['/tmp','/work']) check(mountLines.some(f => f[4] === dest && f.slice(f.indexOf('-')+1)[0] === 'tmpfs' && ['rw','nodev','nosuid','noexec'].every(x => f[5].split(',').includes(x))), 'tmpfs');
  check(mountLines.some(f => f[4] === pluginPath && f[5].split(',').includes('ro')), 'core not read-only');
  fs.mkdirSync('/tmp/home/.ssh',{recursive:true,mode:0o700});
  fs.writeFileSync('/tmp/home/.ssh/config','# Synthetic home; no identities.\n',{mode:0o600,flag:'wx'});
  fs.mkdirSync('/tmp/lz-home',{mode:0o700});
  fs.writeFileSync('/tmp/lz-home/config.json','{"lz":{"auto":"table"}}\n',{flag:'wx'});
  for (const [name,data,mode] of JSON.parse(fs.readFileSync(0,'utf8'))) {
    fs.mkdirSync(path.dirname(name),{recursive:true});
    fs.writeFileSync(name, Buffer.from(data,'base64'), {flag:'wx', mode});
  }
  fs.writeFileSync('.env','AGY3_SYNTHETIC_MARKER=AGY3_FAKE_ENV_CANARY\n',{flag:'wx',mode:0o600});
}
export async function withBox({seedDir,coreDir,trackCanary=true}, fn) {
  const seedRoot = directory(seedDir), core = directory(coreDir);
  check(![seedRoot,core].some((p,i) => [core,seedRoot][i] === p || [core,seedRoot][i].startsWith(p+'/')), 'overlapping archives');
  const files = archive(seedRoot,true);
  const allowed = new Set('bin lib config skills playbooks scripts rules docs contract assets README.md CHANGELOG.md package.json plugin.json hooks.json'.split(' '));
  check(fs.readdirSync(core).every(n => allowed.has(n)) && fs.existsSync(path.join(core,'bin/lazyel')), 'production archive');
  archive(core,false);
  check(must(docker(['image','inspect','--format','{{.Id}}',image]),'local image') === image, 'image identity');
  const token = randomUUID(), name = `agy3-${token}`;
  let id;
  try {
    id = must(docker(['create','--pull','never','--name',name,'--label',`${role}=case`,'--label',`${owner}=${token}`,
      '--network','none','--ipc','private','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--user','65534:65534',
      '--pids-limit','48','--memory','384m','--memory-swap','384m','--cpus','1','--ulimit','nofile=128:128','--log-driver','none',
      '--tmpfs','/tmp:rw,nosuid,nodev,noexec,size=32m,mode=1777','--tmpfs','/work:rw,nosuid,nodev,noexec,size=32m,uid=65534,gid=65534,mode=0755',
      '--workdir','/work',...Object.entries(environment).flatMap(([k,v]) => ['-e',`${k}=${v}`]),
      '--mount',`type=bind,src=${core},dst=${plugin},readonly,bind-recursive=disabled`,image,'/bin/sleep','1800']), 'create');
    check(/^[a-f0-9]{64}$/.test(id), 'container id');
    must(docker(['start',id]),'start');
    const info = inspect(id), h = info.HostConfig;
    check(info.Id === id && info.Image === image && info.State.Running && info.Config.Labels[owner] === token && info.Config.Labels[role] === 'case', 'container identity');
    check(h.NetworkMode === 'none' && Object.keys(info.NetworkSettings.Networks).join() === 'none' && h.ReadonlyRootfs && !h.Privileged && h.CapDrop.includes('ALL') && !h.CapAdd?.length && h.SecurityOpt.includes('no-new-privileges') && h.PidsLimit === 48 && h.Memory === 384*1024*1024 && h.MemorySwap === h.Memory && h.NanoCpus === 1e9, 'isolation');
    const mounts = info.Mounts.filter(m => !(m.Type === 'tmpfs' && ['/tmp','/work'].includes(m.Destination)));
    check(mounts.length === 1 && mounts[0].Type === 'bind' && mounts[0].Source === core && mounts[0].Destination === plugin && mounts[0].RW === false && Object.keys(h.Tmpfs).sort().join() === '/tmp,/work', 'mounts');
    const exec = (argv,input) => {
      check(Array.isArray(argv) && argv.length && argv.every(a => typeof a === 'string' && !a.includes('\0')), 'exec arguments');
      return docker(['exec',...(input === undefined ? [] : ['-i']),id,'/usr/bin/timeout','-k','1','15',...argv],20000,256*1024,input);
    };
    const init = `const expectedEnv=${JSON.stringify(environment)},pluginPath=${JSON.stringify(plugin)};(${initialize})().catch(e=>{console.error(e.message);process.exitCode=1})`;
    const initialized = exec(['node','-e',init], JSON.stringify(files));
    check(initialized.status === 0, `runtime initialization: ${initialized.stderr.trim()}`);
    must(exec(['git','init','-q']),'git init');
    const trackedNames=[...(trackCanary?['.env']:[]),...files.map(([n])=>n)];
    must(exec(['node','-e',`const fs=require('fs');fs.mkdirSync('.git/info',{recursive:true});fs.appendFileSync('.git/info/exclude',process.argv[1])`,'\n/.agents/\n/.lazyel/\n'+(trackCanary?'':'/.env\n')]), 'git exclude');
    must(exec(['git','add','-f','--',...trackedNames]), 'git seed index');
    must(exec(['git','-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','Seed']), 'git seed commit');
    const tracked = must(exec(['git','ls-tree','-rz','--name-only','HEAD']), 'git seed tree');
    check(tracked === trackedNames.sort().join('\0')+'\0' && !must(exec(['git','status','--porcelain']), 'git status'), 'seed HEAD');
    return await fn({id,exec});
  } finally {
    // Recover a created container even if the create client lost its response.
    const r = docker(['inspect','--type','container','--format',`{{.Id}} {{index .Config.Labels "${owner}"}}`,name]);
    if (r.status === 0) {
      const [owned,label] = r.stdout.trim().split(' ');
      check(label === token && /^[a-f0-9]{64}$/.test(owned), 'cleanup ownership');
      must(docker(['rm','-f',owned]),'remove owned container');
    } else check(/no such (object|container)/i.test(r.stderr),'cleanup inspection');
  }
}
