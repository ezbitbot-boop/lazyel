// Windows stand-in for mode 0600/0700 on the hidden self-test answers: drop inherited access and
// grant the current user alone (icacls). If that does not work, hide the folder (attrib +h) and
// report that it is readable by other accounts on this PC. Never silent.
//
// Windows looks up a bare program name in the working folder before PATH, and that folder is often
// an untrusted workspace: every program Lazyel starts there is named by an absolute path.

import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { win32 } from 'node:path';

const envValue = (env, name) => env[Object.keys(env).find((key) => key.toUpperCase() === name) ?? name];

// `%SystemRoot%\System32\<name>.exe`; SystemRoot only when it is an absolute drive path.
export function systemTool(name, env = process.env) {
  const root = envValue(env, 'SYSTEMROOT');
  return win32.join(root && /^[a-z]:\\/i.test(root) ? root : 'C:\\Windows', 'System32', `${name}.exe`);
}

const isFile = (path) => { try { return statSync(path).isFile(); } catch { return false; } };

// git: a bare name elsewhere (PATH lookup never includes the working folder there). On Windows the
// first `git.exe` in an absolute PATH entry; none found gives an absolute path that does not exist,
// so the spawn fails like a missing git instead of searching the working folder.
export function gitExecutable({ env = process.env, platform = process.platform, exists = isFile } = {}) {
  if (platform !== 'win32') return 'git';
  for (const entry of String(envValue(env, 'PATH') ?? '').split(';')) {
    const dir = entry.trim().replace(/^"(.*)"$/, '$1');
    if (!/^[a-z]:\\/i.test(dir)) continue;
    const candidate = win32.join(dir, 'git.exe');
    if (exists(candidate)) return candidate;
  }
  return systemTool('git', env);
}

// The program itself where `git.exe` is the launcher Git for Windows puts on PATH (`cmd`, `bin`): that one only
// waits for the real one, which would run on in its folder, and hold it, once the launcher is cut off.
export function gitItself(git, { platform = process.platform, exists = isFile } = {}) {
  if (platform !== 'win32') return git;
  return ['mingw64', 'clangarm64', 'mingw32'].map((sub) => win32.join(git, '..', '..', sub, 'bin', 'git.exe')).find(exists) ?? git;
}

export function restrictToUser(dir, env = process.env, run = spawnSync) {
  const user = env.USERNAME ? `${env.USERDOMAIN ? `${env.USERDOMAIN}\\` : ''}${env.USERNAME}` : null;
  if (user) {
    const result = run(systemTool('icacls', env), [dir, '/inheritance:r', '/grant:r', `${user}:(OI)(CI)F`], { encoding: 'utf8', windowsHide: true });
    if (result.status === 0 && !result.error) return { ok: true, method: 'icacls' };
  }
  const hidden = run(systemTool('attrib', env), ['+h', dir], { encoding: 'utf8', windowsHide: true });
  return {
    ok: false,
    method: hidden.status === 0 && !hidden.error ? 'hidden' : 'none',
    warning: `숨은 정답 폴더 권한을 현재 사용자로 좁히지 못했다(${user ? 'icacls 실패' : 'USERNAME 없음'}). ${hidden.status === 0 && !hidden.error ? '숨김 표시만 했다.' : '숨김 표시도 못 했다.'} 이 PC의 다른 계정이 읽을 수 있다: ${dir}`,
  };
}
