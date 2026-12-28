import {randomUUID} from 'node:crypto';
import {constants,linkSync,unlinkSync,openSync,closeSync,lstatSync,realpathSync,mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {UsageError} from './util.mjs';
import {approvedHomePin} from './scenario-files.mjs';
import {distillRecords} from './distill-records.mjs';
import {makeProposals} from './distill-template.mjs';
import {findOpen} from './run.mjs';

// Only called on a proposal freshly derived from this workspace's records. Historical
// permissions are not inputs. No invocation, executable mode, overwrite or implicit save.
export function saveProposal(ctx,p) {
  if (!approvedHomePin(ctx.home,ctx.workspace,p.digest,'distill-approvals.json')) throw new UsageError('distill: 작업 폴더 밖 Lazyel 홈 distill-approvals.json에 사람이 초안 지문을 먼저 승인해야 한다',4);
  if (!/^scripts\/lz-[\w-]+\.sh$/.test(p.path)||realpathSync.native(ctx.workspace)!==ctx.workspace) throw new UsageError('distill: 저장 경로가 안전하지 않다');
  const dir=join(ctx.workspace,'scripts');
  try {mkdirSync(dir,{mode:0o700});} catch(e){if(e.code!=='EEXIST')throw e;}
  if(!lstatSync(dir).isDirectory()||realpathSync.native(dir)!==dir)throw new UsageError('distill: 연결된 scripts 폴더에는 저장하지 않는다');
  const temp = join(dir, `.lz-${randomUUID()}.tmp`);
  const fd=openSync(temp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  try {
    try { writeFileSync(fd, p.body); } finally { closeSync(fd); }
    // Link only the completed file. A competing save wins without being overwritten.
    linkSync(temp, join(ctx.workspace, p.path));
  } finally { unlinkSync(temp); }
  return p.path;
}
export function distill(ctx,save) {
  const opened=findOpen(ctx);
  if(!ctx.config.ok||opened&&(opened.workspace!==ctx.workspace||opened.run.classification.protected.is||['held','awaiting_answer'].includes(opened.run.state)))throw new UsageError('distill: 보호·보류된 작업에서 기록을 읽지 않는다',4);
  const proposals=makeProposals(distillRecords(ctx));
  if(save===undefined)return {proposals};
  const p=proposals.find(item=>item.digest===save);if(!p)throw new UsageError('distill: 지금 제안한 지문만 저장할 수 있다');
  return {saved:saveProposal(ctx,p)};
}
