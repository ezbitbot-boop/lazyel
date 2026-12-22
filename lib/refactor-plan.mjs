import {existsSync,lstatSync,readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {UsageError} from './util.mjs';
import {approvedChecks} from './verify-skill.mjs';

const REFACTOR=/리팩터|리팩토|마이그레이션|\b(?:refactor(?:s|ed|ing)?|migrat(?:e[sd]?|ing|ions?))\b/i;
// `리팩터링은 하지 말고`, `without refactoring` names the work it keeps out.
const NOT_ASKED=/(?:리팩[터토]링?|마이그레이션)[은는을를]?\s*(?:절대\s*)?(?:하지\s*(?:말|마|않)|금지|없이|말고|제외)|\b(?:not|don['’]t|never|without|avoid|no)\s+(?:any\s+|be\s+)?(?:refactor|migrat)\w*/gi;

export function goldenPlan(ctx,run,explicit) {
  const selected=run.classification.kinds?.includes('refactor') || REFACTOR.test(run.task.replace(NOT_ASKED,' '));
  if(!selected){if(explicit?.length)throw new UsageError('--golden은 리팩터·마이그레이션 일에만 쓴다');return null;}
  let commands=explicit;
  if(!commands?.length){const file=join(ctx.workspace,'.lazyel/golden.md');if(!existsSync(file))return null;
    const st=lstatSync(file);if(realpathSync.native(file)!==file||!st.isFile()||st.nlink!==1||st.size>16384)throw new UsageError('golden.md 파일을 안전하게 읽을 수 없다');
    const text=readFileSync(file,'utf8').replace(/\r\n/g,'\n'), blocks=[...text.matchAll(/^```golden[ \t]*\n([^`]+)\n```[ \t]*$/gm)];
    commands=blocks[0]?.[1].split('\n').map(line=>line.trim()).filter(Boolean);
    if(blocks.length!==1||!commands.length)throw new UsageError('golden.md는 golden 코드 블록 하나에 명령을 줄마다 넣는다');
  }
  if(!ctx.config.ok||run.classification.protected.is||!commands.length||commands.length>16||commands.some(cmd=>typeof cmd!=='string'||!cmd.trim()||cmd!==cmd.trim()||cmd.length>1024))throw new UsageError('골든 캡처 불가: 보호 또는 잘못된 명령 목록');
  const pinned=approvedChecks(ctx.home,ctx.workspace);if(commands.some(cmd=>!pinned.includes(cmd)))throw new UsageError('골든 명령은 사람이 작업 공간 밖 Lazyel 홈의 approved-checks.json에 직접 승인해야 한다',4);
  return commands;
}
