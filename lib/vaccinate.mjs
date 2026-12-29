import { dirname, join, resolve } from 'node:path';
import { UsageError,sha256 } from './util.mjs';
import { mentionsPath } from './match.mjs';
import { redactSecrets } from './guards/redact.mjs';
import { readEvidenceFile } from './guards/csv-parity.mjs';
import { vaccineSignal,vaccineGreen } from './vaccine-signal.mjs';
import { approvedVaccine,saveVaccineDraft } from './vaccine-rule.mjs';
import { findOpen,readSteps,receiptTree,checkedOutput,recordVaccineRed } from './run.mjs';
import { latestChecks,openHolds,recordProblems } from './report.mjs';

// Pin literal fixture reads as part of the regression. Never evaluate the
// test to discover inputs. A computed read cannot prove an unchanged oracle.
export function fixtureDigest(ctx, path, text) {
  const files = new Set();
  for (const m of text.matchAll(/\b(?:readFileSync|readFile|createReadStream)\s*\(\s*/g)) {
    const rest = text.slice(m.index+m[0].length), arg = /^(['"])([^'"\\\n]+)\1\s*[,)]/.exec(rest);
    if (arg) { files.add(arg[2].replace(/^\.\//,'')); continue; }
    const beside = /^new URL\(\s*(['"])([^'"\\\n]+)\1\s*,\s*import\.meta\.url\s*\)/.exec(rest)
      ?? /^(?:path\.)?join\(\s*(?:import\.meta\.dirname|__dirname)\s*,\s*(['"])([^'"\\\n]+)\1\s*\)/.exec(rest);
    // A path worked out while the test runs (a temporary file) is no input that can be pinned.
    if (beside) files.add(join(dirname(path),beside[2]));
  }
  for (const [,file] of text.matchAll(/(?:from\s*|import\s*|require\s*\(\s*)['"](\.[^'"\n]+\.json)['"]/g)) files.add(join(dirname(path),file));
  if (!files.size) return null;
  const blocked = [...ctx.config.routing.protected.paths,...ctx.registry.addons.flatMap(a=>a.protected.paths)];
  if (files.size > 64) throw new UsageError('백신: 시험 입력 파일이 너무 많다');
  return sha256(JSON.stringify([...files].map(file => {
    if (blocked.some(p=>mentionsPath(resolve(ctx.workspace,file),p))) throw new UsageError('백신: 보호된 시험 입력');
    const data = readEvidenceFile(ctx.workspace,file,undefined,{raw:true});
    if (!data.ok) throw new UsageError('백신: 시험 입력 파일을 확인할 수 없다');
    return [file,sha256(data.data)];
  })));
}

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
  const test=read(testPath),testDigest=sha256(test),inputs=fixtureDigest(ctx,testPath,test),rule={...signal,testPath,testDigest,...(inputs && {inputs})};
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
  if (red && (red.inputs ?? null) !== inputs) throw new UsageError('백신: 실패 당시 시험 입력이 달라졌다');
  if (!red || run.state!=='verified' || check.verdict!=='verified' || !vaccineGreen(output,signal.name)) throw new UsageError('백신: 같은 시험의 실패→수정→통과가 증명되지 않았다');
  const draft=saveVaccineDraft(ctx,{...rule,runId:run.id});
  return {status:draft.active?'active':'draft',id:signal.id,...draft,action:'초안은 승인 전 비활성이다. 사람이 내용을 검토하고 Lazyel 홈에 이 작업공간·시험 지문의 승인을 직접 고정한다.'};
}
