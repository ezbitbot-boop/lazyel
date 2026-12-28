import { resolve } from 'node:path';
import { UsageError,sha256 } from './util.mjs';
import { mentionsPath } from './match.mjs';
import { redactSecrets } from './guards/redact.mjs';
import { readEvidenceFile } from './guards/csv-parity.mjs';
import { vaccineSignal,vaccineGreen } from './vaccine-signal.mjs';
import { approvedVaccine,saveVaccineDraft } from './vaccine-rule.mjs';
import { findOpen,readSteps,receiptTree,checkedOutput,recordVaccineRed } from './run.mjs';
import { latestChecks,openHolds,recordProblems } from './report.mjs';

// This command reads observations only. Regression code is authored in the workspace and
// run through the existing, explicitly approved --done path, never extracted from a log.
export function vaccinate(ctx,logPath,testPath) {
  const found=findOpen(ctx);
  if (!ctx.config.ok || (found && (found.workspace!==ctx.workspace || found.run.classification.protected.is || ['held','awaiting_answer'].includes(found.run.state)))) throw new UsageError('백신: 보호·보류·미승인 실행에서는 원문을 읽지 않는다');
  const protectedPaths=[...ctx.config.routing.protected.paths,...ctx.registry.addons.flatMap(a=>a.protected.paths)];
  const read=file=>{
    if (typeof file!=='string'||protectedPaths.some(p=>mentionsPath(resolve(ctx.workspace,file),p))) throw new UsageError('백신: 보호 경로 또는 파일 누락');
    const evidence=readEvidenceFile(ctx.workspace,file);
    if (!evidence.ok) throw new UsageError(`백신: 파일 전체를 읽을 수 없다 (${evidence.reason})`);
    return evidence.text;
  };
  const log=read(logPath),signal=vaccineSignal(log);
  if (!signal || signal.name.length>100 || redactSecrets(signal.name).count) throw new UsageError('로그의 단일 실패를 안전하게 식별하지 못했다. 오류를 재현하는 최소 시험 하나를 작성해 node --test --test-reporter=tap으로 기록한다. 규칙은 만들지 않는다.',3);
  const reproduce={status:'reproduce',id:signal.id,name:signal.name,category:signal.category,action:'실제 동작을 검사하는 최소 회귀 시험을 작성한다. 열린 실행의 --done으로 실패를 확인한 뒤 vaccinate를 다시 호출한다.'};
  if (!testPath) return reproduce;
  if (!/^(?:[\w-]+\/)*[\w.-]+\.test\.[cm]?js$/.test(testPath)||testPath.startsWith('-')) throw new UsageError('백신: 작업 폴더 안의 단일 *.test.js/mjs/cjs 경로를 지정한다');
  const testDigest=sha256(read(testPath)),rule={...signal,testPath,testDigest};
  const cmd=`node --test --test-reporter=tap ${testPath}`;
  if (!found || !found.run.brief) return {...reproduce,cmd,active:approvedVaccine(ctx,rule)};
  const {run,dir}=found,{steps,chainOk}=readSteps(found,ctx.home);
  if (!chainOk||recordProblems(run,steps).length||openHolds(steps).length) throw new UsageError('백신: 원장이 온전하고 보류가 없어야 한다');
  const i=run.brief.done.findIndex(d=>d.cmd===cmd && d.expect===0);
  const check=i>=0 && latestChecks(run,steps)[i];
  if (!check || check.cmd!==cmd || check.redacted || check.envMoved?.length || check.timedOut || check.signal || !check.fingerprint || check.fingerprint!==receiptTree(ctx.workspace,run,steps)?.hash) throw new UsageError('백신: 현재 작업 폴더의 승인된 회귀 검사 확인 기록이 필요하다');
  const output=checkedOutput(dir,check);
  const red=steps.findLast(s=>s.type==='vaccine-red'&&s.signature===signal.id&&s.testDigest===testDigest&&s.testPath===testPath);
  if (check.verdict==='failed' && vaccineSignal(output)?.id===signal.id) {
    if (red?.check!==check.id) recordVaccineRed(ctx,found,{...rule,check:check.id});
    const active=approvedVaccine(ctx,rule);
    return {status:active?'recurrence':'red',id:signal.id,active,action:active?'사람이 승인한 회귀 규칙 위반. 확인됨으로 닫지 않는다.':'재현됨. 시험을 그대로 두고 구현을 수정한 뒤 lazyel check와 vaccinate를 실행한다.'};
  }
  if (!red || run.state!=='verified' || check.verdict!=='verified' || !vaccineGreen(output,signal.name)) throw new UsageError('백신: 같은 시험의 실패→수정→통과가 증명되지 않았다');
  const draft=saveVaccineDraft(ctx,{...rule,runId:run.id});
  return {status:draft.active?'active':'draft',id:signal.id,...draft,action:'초안은 승인 전 비활성이다. 사람이 내용을 검토하고 Lazyel 홈에 이 작업공간·시험 지문의 승인을 직접 고정한다.'};
}
