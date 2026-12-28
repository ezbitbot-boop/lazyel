import { validateWebStep, runWebScenario } from './scenario-browser.mjs';
import { equivalentFact } from './guards/semantic-facts.mjs';
import { scenarioFiles,scenarioPin,approvedScenarios } from './scenario-files.mjs';
import { findOpen,screenDoneCommand,shellExec,judgeExit } from './run.mjs';
import { assessCommand,parseCommands,commandName } from './guards/destructive.mjs';
import { mentionsPath } from './match.mjs';
import { sha256,UsageError } from './util.mjs';

export async function scenarioRun(ctx,expectedPin) {
  const open=findOpen(ctx);
  if (!ctx.config.ok || (open && (open.workspace!==ctx.workspace||open.run.classification.protected.is||['held','awaiting_answer'].includes(open.run.state)))) throw new UsageError('시나리오: 보호·보류·미승인 실행에서는 진행하지 않는다',4);
  const files=scenarioFiles(ctx.workspace),pin=scenarioPin(ctx.workspace,files),rows=[];
  const output=(verdict,reason)=>({verdict,reason,pin,files:files.length,rows});
  if (!files.length) return output('inconclusive','실행할 시나리오가 없다');
  if (expectedPin && expectedPin!==pin) return output('inconclusive','브리프 이후 시나리오가 변경되었다');
  if (!approvedScenarios(ctx.home,ctx.workspace,pin)) return output('inconclusive','시나리오 내용에 대한 사람 승인이 필요하다');
  const protectedNames=[...ctx.config.routing.protected.paths,...ctx.registry.addons.flatMap(a=>a.protected.paths)];
  // Validate the whole plan before performing even the first approved action. Nested shell
  // programs, requests outside the local workspace and opaque commands need manual review.
  for (const file of files) for (const [index, step] of file.steps.entries()) {
    if (step.type === 'web') {
      const validation = validateWebStep(step);
      if (!validation.start) return output('inconclusive', `${file.file} ${index + 1}단계: ${validation.reason}`);
      continue;
    }
    const cmd=step.command;
    screenDoneCommand(cmd,ctx);
    const parts=parseCommands(cmd), assessment=assessCommand(cmd,{cwd:ctx.workspace,workspaces:[ctx.workspace]});
    if (parts.length!==1||assessment.decision!=='allow'||parts[0].redirs.length||/[`$<>;&|]/.test(cmd)||protectedNames.some(p=>mentionsPath(cmd,p)) ||
      parts[0].argv.some(a=>/(?:^|[\\/])\.\.(?:[\\/]|$)|^~|^\/|^\w+:\/\//.test(a)) ||
      /^(curl|wget|ssh|scp|mail|gh|sh|bash|zsh|cmd|powershell|pwsh|eval|lazyel)$/.test(commandName(parts[0].argv[0])) || parts[0].argv.some(a=>a==='--eval'||a==='-e'||/[\\/]bin[\\/]lazyel$/.test(a))) throw new UsageError('시나리오: 로컬에서 안전하게 확인할 수 없는 명령이다',4);
  }
  for (const file of files) for(const [i,step] of file.steps.entries()) {
    let result;
    if (step.type==='web') {
      result = await runWebScenario(step);
    } else {
      const r=shellExec(step.command,{cwd:ctx.workspace,timeoutMs:15000,stdoutOnly:true});
      const [exitVerdict, reason] = judgeExit(r, 0, 15);
      result = { verdict:exitVerdict, exit:r.exit, stdoutDigest:sha256(r.output), ...(reason && { reason }) };
      if (exitVerdict === 'verified') {
        if (r.truncated || r.invalidUtf8) {
          result.verdict = 'inconclusive';
          result.reason = r.truncated ? '표준 출력이 보관 한도를 넘었다' : '표준 출력이 올바른 UTF-8이 아니다';
        } else {
          const actual = r.output.replace(/\r?\n$/, '');
          const match = step.semantic ? equivalentFact(step.expected, actual) : actual === step.expected;
          if (!match) result.verdict = 'failed';
        }
      }
    }
    rows.push({file:file.file,step:i+1,type:step.type,...result});
    if (result.verdict!=='verified') return output(result.verdict,'시나리오를 확인하지 못했다');
  }
  return output('verified','모든 단계의 기대 출력과 일치');
}
