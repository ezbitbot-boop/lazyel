// Selection is text-only. Only a guarded brief/check may resolve the proposed inputs.
import { realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { ROOT, isSafeCliPath, sha256 } from './util.mjs';
import { mentionsPath } from './match.mjs';
import { readEvidenceFile } from './guards/csv-parity.mjs';
import { redactSecrets } from './guards/redact.mjs';
import { assessBoundQuality } from './bound-quality.mjs';
import { vaccinate, fixtureDigest } from './vaccinate.mjs';
import { vaccineGreen, vaccineSignal } from './vaccine-signal.mjs';
import { inspectTransplant, compareObservations } from './transplant.mjs';
import { checkedOutput, parityOutput, receiptTree, readSteps, recordParity } from './run.mjs';
import { latestChecks, openHolds, recordProblems } from './report.mjs';

const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const part = '[\\p{L}\\p{N}_-][\\p{L}\\p{N}_.-]*';
const local = `(?:(?:\\.\\.?/)+|/(?!/)|${part}/)(?:${part}/)*${part}`;
const referenceLabel = '(?:\\breference\\s+(?:repo(?:sitory)?|folder)|(?:참고|참조)\\s*(?:저장소|레포|폴더)|--from)';
const refPattern = new RegExp(`${referenceLabel}\\s*(?:[:=]\\s*|at\\s+)?([\x60"']?)(${local})\\1(?=\\s|[,;](?=\\s)|$)`,'giu');
const testPath = /^(?:[\w-]+\/)*[\w.-]+\.test\.[cm]?js$/;
const simplePath = v => typeof v === 'string' && v.length <= 250 && v.split('/').every(p=>/^[\p{L}\p{N}_][\p{L}\p{N} _.\-]*$/u.test(p)) && !redactSecrets(v).count;
function reference(task) {
  const matches = [...task.matchAll(refPattern)].filter(m=>!m[0].startsWith('--from') || /\b(?:transplant|reference repo(?:sitory)?)\b|이식|참고\s*저장소/iu.test(task));
  if (matches.length !== 1) return null;
  const path = matches[0][2];
  return path.length <= 512 && !redactSecrets(path).count ? path : null;
}
const attributedQuote = /(?:[은는이가]\s+["'‘“][^"'‘’“”\r\n]+["'’”](?:이?라고|고)\s*(?:말했다|밝혔다|전했다|설명했다)|\b(?:said|stated|wrote)\s*[:,]?\s*["“][^"”\r\n]+["”])/iu;
const measuredClaim = /(?:[은는이가]\s+(?:약\s*)?[\d,.]+\s*(?:[천만억조]\s*)?(?:명|건|원|개|회|대|톤|km|kg|%)(?:이었|였|이[다며])|\b(?:revenue|ridership|sales|attendance|population|enrollment)\s+(?:was|were|reached|rose|fell|grew)\s+(?:by\s+|to\s+)?[$₩]?[\d,.]+)/iu;
// V is automatic; Y and Z are opt-in through lz.features.
export function selectEvidence(task,classification={},features=[]) {
  if (typeof task !== 'string' || classification.blocked || classification.protected?.is) return {};
  const out={};
  if (classification.deliverable==='report' || /(?:정량|통계|조사|분석)\s*보고서|보고서.{0,24}(?:수치|통계|인용)|(?:수치|인용).{0,24}보고서|(?:수치|숫자|직접\s*인용|인용문).{0,16}(?:주장|검증|대조|근거)|\b(?:quantitative|statistical|analytical|research) report\b|\b(?:numeric(?:al)?|quantitative|quoted?) (?:claims?|assertions?|statements?)\b|\b(?:verify|validate|check) (?:the )?(?:quotation|quote|figures?)\b/i.test(task)) out.V=true;
  if (attributedQuote.test(task) || measuredClaim.test(task)) out.V=true;
  if (features.includes('Y') && /(?:오류|실패|에러)\s*(?:로그|재현)|(?:실패|오류|에러)(?:를|가)?\s*재현|\b(?:error|failure|failing test|crash) logs?\b|\breproduc(?:e|ing|tion of) (?:the |a |this )?(?:failure|error|crash|failing test)\b|\bfailure reproduction\b|\b(?:incident|failure|error)\.(?:tap|log)\b/i.test(task)) out.Y=true;
  if (features.includes('Z') && reference(task)) out.Z=true;
  return out;
}

const inside = (base,path) => {const rel=relative(base,path);return !rel || (!isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+sep));};
// Task text is never used as a path or a shell fragment to fetch approval. No project
// override. The bounded reader rejects links, special files, hardlinks and partial reads.
function settings(ctx,task) {
  try {
    const home=realpathSync.native(ctx.home), ws=realpathSync.native(ctx.workspace);
    if (home!==resolve(ctx.home) || ws!==ctx.workspace || inside(ws,home)) return {};
    const file=readEvidenceFile(home,'auto-evidence.json');
    if (!file.ok) return {};
    const workspaces=JSON.parse(file.text), key=sha256(task);
    if (Object.hasOwn(workspaces,ws) && Object.hasOwn(workspaces[ws],key)) return workspaces[ws][key] ?? {};
  } catch { /* Missing or unreadable pins grant no authority. */ }
  return {};
}
const protectedPath = (ctx,path) => [...ctx.config.routing.protected.paths,...ctx.registry.addons.flatMap(a=>a.protected.paths)].some(p=>mentionsPath(resolve(ctx.workspace,path),p));
const hasCmd = (brief,cmd) => brief.done?.some(d=>d.cmd===cmd && (d.expect??0)===0);

// A bind check that just passed on the current tree already read the catalog, editions and
// artifact; reuse that receipt instead of reading them again. Without one, read the bytes here.
function reportBinding(ctx,brief,pin,terminal,out,receipts=null,tree=null) {
  if (!simplePath(pin?.artifact) || !simplePath(pin.catalog) || pin.artifact===pin.catalog || !hash(pin.sha256) ||
      protectedPath(ctx,pin.artifact) || protectedPath(ctx,pin.catalog)) return 'V: 홈 auto-evidence.json에 이 업무의 산출물·독립 원문 목록·사람이 확인한 목록 SHA-256을 지정한다';
  if (brief.scope?.trim()!==pin.artifact || !isSafeCliPath(ROOT)) return 'V: 승인 산출물을 정확한 --scope로 지정한다';
  const flags={artifact:pin.artifact,source:pin.catalog,bind:pin.sha256};
  const cmd=`node "${join(ROOT,'bin','lazyel')}" quality report --artifact "${pin.artifact}" --bind ${pin.sha256} --source "${pin.catalog}"`;
  if (!brief.done?.length || brief.noCheck) return 'V: 원문 대조에 추가할 관련 --done 검사가 필요하다';
  if (!terminal) {
    const catalog=readEvidenceFile(ctx.workspace,pin.catalog);
    if (!catalog.ok || sha256(catalog.text)!==pin.sha256) return 'V: 승인한 SHA-256과 일치하는 독립 원문 목록을 제공한다';
    if (!hasCmd(brief,cmd)) out.done.push({cmd,expect:0,finalOnly:true});
    out.notes.push('V: 마지막 검사에서 인용 문장과 고정 판본을 대조한다');
  } else {
    const receipt=receipts?.find(c=>c?.cmd===cmd);
    const bound=receipt ? receipt.verdict==='verified' && !!tree && receipt.fingerprint===tree && !receipt.redacted && !receipt.timedOut && !receipt.signal && !receipt.envMoved?.length
      : assessBoundQuality(ctx,flags).ok;
    if (!hasCmd(brief,cmd) || !bound) return 'V: 승인된 검사·목록·판본과 각 문장의 수치/직접 인용이 일치하는지 확인한다';
    out.notes.push('V: 산출물의 각 문장을 고정 원문 판본과 대조했다');
  }
}
function incident(ctx,found,task,brief,pin,terminal,sealed,out,audit) {
  const logs=[...task.matchAll(/(?<![\w./:\\-])([\w-]+(?:\/[\w.-]+)*\.(?:tap|log))(?=[.:]?(?:$|[^\w./:\\-]))/gi)].map(m=>m[1]);
  const log=pin?.log ?? (logs.length===1 ? logs[0] : null);
  if (!simplePath(log) || protectedPath(ctx,log)) return 'Y: 작업 폴더의 단일 실패 TAP 로그 경로를 업무나 홈 설정에 지정한다';
  // At report time do not reopen the incident or make a draft. Replay the sealed
  // red/green receipts below; the brief already holds the original failure identity.
  const observed=audit ? null : vaccinate(ctx,log);
  if (observed) {
    const checkpoint=`Y: 원본 실패 지문 ${observed.id}`;
    if (terminal && !sealed.includes(checkpoint)) return 'Y: 브리프의 원본 실패 지문과 로그가 다르거나 부재한다';
    if (!terminal) out.notes.push(checkpoint);
  }
  const prefix='node --test --test-reporter=tap ';
  const tests=(brief.done??[]).filter(d=>(d.expect??0)===0 && d.cmd.startsWith(prefix)).map(d=>d.cmd.slice(prefix.length)).filter(p=>testPath.test(p));
  const regression=pin?.test ?? (tests.length===1 ? tests[0] : null);
  if (!simplePath(regression) || !testPath.test(regression) || !tests.includes(regression) || protectedPath(ctx,regression)) return 'Y: 최소 회귀 시험을 작성하고 node --test --test-reporter=tap <경로>를 --done으로 승인한다';
  if (audit) {
    const test=readEvidenceFile(ctx.workspace,regression);
    if (!test.ok) return retry.Y;
    const digest=sha256(test.text),cmd=prefix+regression;
    const red=audit.steps.findLast(s=>s.type==='vaccine-red' && s.testPath===regression && s.testDigest===digest && sealed.includes(`Y: 원본 실패 지문 ${s.signature}`));
    const failure=red && audit.steps.find(s=>s.type==='check' && s.id===red.check && s.cmd===cmd && s.verdict==='failed' && s.expect===0 && !s.redacted && !s.timedOut && !s.signal && !s.envMoved?.length);
    const green=audit.checks.find(c=>c.cmd===cmd && c.expect===0);
    if (!failure || !green || (red.inputs ?? null) !== fixtureDigest(ctx,regression,test.text) || audit.steps.indexOf(failure)>=audit.steps.indexOf(red) || audit.steps.indexOf(red)>=audit.steps.indexOf(green)) return retry.Y;
    const signal=vaccineSignal(checkedOutput(found.dir,failure));
    if (!signal || signal.id!==red.signature || !vaccineGreen(checkedOutput(found.dir,green),signal.name)) return retry.Y;
    out.notes.push('Y: 승인된 동일 시험의 실패·수정 후 통과 확인 기록을 재확인했다');return;
  }
  if (terminal) {
    const result=vaccinate(ctx,log,regression);
    if (!['draft','active'].includes(result.status) || result.id!==observed.id) return 'Y: 실패를 기록했다. 같은 시험을 유지하고 구현 수정 후 통과를 확인한다';
    out.notes.push(result.status==='active'?'Y: 실패→통과와 기존 사람 승인 규칙을 확인했다':'Y: 동일 시험의 실패→통과 확인, 규칙 초안은 사람 승인 전 비활성');
  }
}
function transplant(ctx,found,task,pin,terminal,sealed,out,audit) {
  const from=reference(task), root=resolve(ctx.workspace,from);
  if (inside(root,ctx.home)||inside(ctx.home,root)||inside(root,ctx.workspace)) return 'Z: 대상 작업 폴더 및 Lazyel 홈과 구분된 참고 저장소 경로를 지정한다';
  const feature=pin?.feature ?? /--feature\s+([\w$.-]+)(?=\s|$)/.exec(task)?.[1] ?? /\b(?:port|transplant|implement)\s+([A-Za-z_$][\w$]{0,79})\s+from\b/i.exec(task)?.[1];
  if (typeof feature!=='string' || !feature.trim() || feature.length>160) return 'Z: 이식 대상 --feature 이름을 업무나 홈 설정에 명시한다';
  const addon=pin?.addon ?? /--addon\s+([\w.-]+)(?=\s|$)/.exec(task)?.[1],event=pin?.event ?? /--event\s+([\w.-]+)(?=\s|$)/.exec(task)?.[1];
  if ((addon!==undefined || event!==undefined || /--(?:addon|event)\b/.test(task)) && !(addon && event)) return 'Z: 애드온 발화 대조에는 정확한 --addon과 --event를 모두 지정한다';
  const data=inspectTransplant(ctx,from,feature,addon,event);
  if (!data.contract.cases.length || data.contract.unresolved.length) return 'Z: 참고 원문의 대상 기능에 해석 가능한 시험 벡터가 모두 필요하다';
  const checkpoint=`Z: 참고 계약 지문 ${data.digest}`;
  if (pin?.digest!==undefined && pin.digest!==data.digest) return 'Z: 지정한 참고 계약 지문과 현재 원본이 다르다';
  if (!terminal) {
    out.notes.push(checkpoint,`Z: 참고 시험 ${data.contract.cases.length}건 추출. 대상 --done에서 각 입력의 실제 LZ-PARITY 관측값을 출력한다`);
    return;
  }
  if (!sealed.includes(checkpoint)) return 'Z: 브리프 당시와 동일한 참고 계약이 필요하다';
  if (found.run.state!=='verified') return 'Z: 대상 구현의 승인된 검사를 통과하고 LZ-PARITY 실제 관측값을 남긴다';
  if (audit) {
    const ids=audit.checks.map(c=>c.id);
    const receipt=audit.steps.findLast(s=>s.type==='parity' && s.contract===data.digest && s.fingerprint===audit.tree && s.checks?.length===ids.length && ids.every((v,i)=>v===s.checks[i]));
    if (!receipt?.pass || !compareObservations(data.contract,audit.checks.map(c=>parityOutput(found.dir,c)),data.host).pass) return retry.Z;
    out.notes.push('Z: 현재 원본과 대상 동등성 확인 기록을 재확인했다');return;
  }
  const receipt=recordParity(ctx,found.run.id,data,compareObservations);
  if (!receipt.pass) return 'Z: 원본 벡터와 같은 입력의 대상 LZ-PARITY 관측값이 누락되거나 일치하지 않는다';
  out.notes.push('Z: 현재 대상 검사 확인 기록의 관측값과 원본 시험 벡터를 대조했다');
}
const retry={V:'V: 승인된 원문 목록·판본·산출물의 완전한 바이트가 필요하다',Y:'Y: 단일 실패 TAP 원본과 동일 시험의 승인된 현재 실패→통과 확인 기록이 필요하다',Z:'Z: 안전한 참고 원본, 현재 대상 검사 및 지문이 일치하는 동등성 확인 기록이 필요하다'};
function evidence(ctx,found,brief,cfg,terminal,readOnly=false,current=null) {
  const out={done:[],notes:[],pending:[]},run=found?.run;
  if (!ctx.config?.ok || !run || found.workspace!==ctx.workspace || !['briefing','working','verified'].includes(run.state) || run.classification?.protected?.is || run.classification?.blocked || run.classification?.guard?.action==='stop') return out;
  if (cfg?.auto_features===false || ctx.config?.lz?.auto_features===false) {
    if (['V','Y','Z'].some(k=>run.autoFeatures?.[k])) out.pending.push('자동 기능이 꺼져 기존 브리프의 추가 증거를 확인하지 않았다');
    return out;
  }
  const selected=selectEvidence(run.task,run.classification,cfg?.features ?? ctx.config?.lz?.features ?? []), keys=Object.keys(selected);
  if (run.autoFeatures && ['V','Y','Z'].some(k=>!!run.autoFeatures[k]!==!!selected[k])) {
    out.pending.push('자동 증거 선택과 현재 업무가 일치하지 않는다');return out;
  }
  if (!keys.length) return out;
  let sealed=[], audit=null;
  if (terminal && (selected.Y || selected.Z)) {
    try {
      const {steps,chainOk}=current?.steps ? {steps:current.steps,chainOk:true} : readSteps(found,ctx.home);
      if (!chainOk || recordProblems(run,steps).length || openHolds(steps).length) throw new Error();
      sealed=steps.findLast(s=>s.type==='brief')?.autoNotes ?? [];
      if (!Array.isArray(sealed)) throw new Error();
      if (selected.Z && latestChecks(run,steps).some(c=>c?.redacted || c?.timedOut || c?.signal)) sealed=sealed.filter(s=>!s.startsWith('Z:'));
      if (readOnly) {
        const checks=latestChecks(run,steps),tree=current ? current.treeHash : receiptTree(ctx.workspace,run,steps)?.hash;
        if (run.state!=='verified' || !tree || !checks.length || checks.some((c,i)=>!c || c.cmd!==brief.done[i]?.cmd || c.fingerprint!==tree || c.verdict!=='verified' || c.redacted || c.timedOut || c.signal || c.envMoved?.length)) throw new Error();
        audit={steps,checks,tree};
      }
    } catch {out.pending.push(...keys.map(k=>`${k}: 온전한 브리프와 현재 실행의 검사 확인 기록이 필요하다`));return out;}
  }
  const pins=settings(ctx,run.task);
  const receipts=current?.checks ?? (current?.steps ? latestChecks(run,current.steps) : null);
  for (const key of keys) {
    try {
      const reason=key==='V' ? reportBinding(ctx,brief,pins.V,terminal,out,receipts,current?.treeHash) : key==='Y' ? incident(ctx,found,run.task,brief,pins.Y,terminal,sealed,out,audit) : transplant(ctx,found,run.task,pins.Z,terminal,sealed,out,audit);
      if (reason) out.pending.push(reason);
    } catch {out.pending.push(retry[key]);} // Never echo raw observations, exceptions or a reference path.
  }
  return out;
}
export const prepareEvidence=(ctx,found,brief,cfg)=>evidence(ctx,found,brief,cfg,false);
export const finishEvidence=(ctx,found,brief,cfg,current=null)=>evidence(ctx,found,brief,cfg,true,false,current);
export const auditEvidence=(ctx,found,brief,cfg,current=null)=>evidence(ctx,found,brief,cfg,true,true,current);
