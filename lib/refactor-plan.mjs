import {existsSync,lstatSync,readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {UsageError} from './util.mjs';
import {approvedChecks} from './verify-skill.mjs';

export function goldenPlan(ctx,run,explicit) {
  const selected=run.classification.kinds?.includes('refactor') || /리팩터|리팩토|마이그레이션|\b(?:refactor(?:ing)?|migrat(?:e|ion))\b/i.test(run.task);
  if(!selected){if(explicit?.length)throw new UsageError('--golden은 리팩터·마이그레이션 일에만 쓴다');return null;}
  let commands=explicit;
  if(!commands?.length){const file=join(ctx.workspace,'.lazyel/golden.md');if(!existsSync(file))return null;
    const st=lstatSync(file);if(realpathSync.native(file)!==file||!st.isFile()||st.nlink!==1||st.size>16384)throw new UsageError('golden.md 파일을 안전하게 읽을 수 없다');
    const text=readFileSync(file,'utf8').trim().replace(/\r\n/g,'\n'), body=/^```golden\n([^`]+)\n```$/.exec(text)?.[1];
    if(!body)throw new UsageError('golden.md는 golden 코드 블록 하나에 명령을 줄마다 넣는다');commands=body.split('\n');
  }
  if(!ctx.config.ok||run.classification.protected.is||!commands.length||commands.length>16||commands.some(cmd=>typeof cmd!=='string'||!cmd.trim()||cmd!==cmd.trim()||cmd.length>1024))throw new UsageError('골든 캡처 불가: 보호 또는 잘못된 명령 목록');
  const pinned=approvedChecks(ctx.home,ctx.workspace);if(commands.some(cmd=>!pinned.includes(cmd)))throw new UsageError('골든 명령은 사람이 작업 공간 밖 Lazyel 홈의 approved-checks.json에 직접 승인해야 한다',4);
  return commands;
}
