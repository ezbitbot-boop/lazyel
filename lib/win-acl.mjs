// Windows stand-in for mode 0600/0700 on the hidden self-test answers: drop inherited access and
// grant the current user alone (icacls). If that does not work, hide the folder (attrib +h) and
// report that it is readable by other accounts on this PC. Never silent.

import { spawnSync } from 'node:child_process';

export function restrictToUser(dir, env = process.env, run = spawnSync) {
  const user = env.USERNAME ? `${env.USERDOMAIN ? `${env.USERDOMAIN}\\` : ''}${env.USERNAME}` : null;
  if (user) {
    const result = run('icacls', [dir, '/inheritance:r', '/grant:r', `${user}:(OI)(CI)F`], { encoding: 'utf8', windowsHide: true });
    if (result.status === 0 && !result.error) return { ok: true, method: 'icacls' };
  }
  const hidden = run('attrib', ['+h', dir], { encoding: 'utf8', windowsHide: true });
  return {
    ok: false,
    method: hidden.status === 0 && !hidden.error ? 'hidden' : 'none',
    warning: `숨은 정답 폴더 권한을 현재 사용자로 좁히지 못했다(${user ? 'icacls 실패' : 'USERNAME 없음'}). ${hidden.status === 0 && !hidden.error ? '숨김 표시만 했다.' : '숨김 표시도 못 했다.'} 이 PC의 다른 계정이 읽을 수 있다: ${dir}`,
  };
}
