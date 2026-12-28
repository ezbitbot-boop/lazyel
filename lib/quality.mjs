// Offline checks for a named artifact. Output only counts and artifact line numbers, never source
// text, cell values or URLs.
import { resolve } from 'node:path';
import { csvParity } from './guards/csv-parity.mjs';
import { sourceItems } from './guards/cover.mjs';
import { factKey } from './guards/semantic-facts.mjs';
import { extractFigures, figureText } from './guards/figures.mjs';
import { lintImagePrompt } from './guards/image-prompt.mjs';
import { lintSlop } from './guards/slop.mjs';
import { researchCitations } from './guards/research-citations.mjs';
import { claimChecks } from './guards/claim-checks.mjs';
import { claimRulesOf } from './claim-report.mjs';
import {qualityReader,assessBoundQuality} from './bound-quality.mjs';
// What a line states, without how it is laid out: list mark, checkbox, emphasis, the padding of
// table cells and the marker that says where it was read are not part of the fact.
const clean=line=>line.replace(/\s*`?\[(?:source|출처):[^\]]*\]`?/g,'').replace(/`([^`]+)`|(?:\*\*|(?<![\p{L}\p{N}])__|__(?![\p{L}\p{N}]))/gu,(_,code)=>code??'').trim().replace(/^(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/,'')
  .replace(/^\|.*\|$/,row=>row.replace(/\s*\|\s*/g,'|')).replace(/\s+/g,' ').replace(/[.]$/,'').trim();
// One spelling per character: `７건` is a figure, and a decomposed Hangul syllable is the same word.
// Superscripts, subscripts and fractions keep their meaning: `10²` is not `102`.
const SQUARED=['mm²','cm²','m²','km²','mm³','cm³','m³','km³'];
const form=text=>text.replace(/[㎟-㎦]/g,c=>SQUARED[c.charCodeAt(0)-0x339f]).replace(/[^\u00b2\u00b3\u00b9\u00bc-\u00be\u2070-\u209c\u2150-\u215e]+/g,part=>part.normalize('NFKC'));
const visible=text=>form(text).replace(/<!--[\s\S]*?(?:-->|$)/g,'').replace(/^\s*(`{3,}(?![^\n]*`)|~{3,})[^\n]*\n[\s\S]*?(?:^\s*\1[`~]*[ \t]*$|(?![\s\S]))/gm,'');
// `55건` beside 1,845건 and 1,790건, `1.7%` beside 27건 and 1,620건: worked out from two figures of one unit.
const unitOf=f=>f.text.replace(/^[-+\d,.\s]+/,'');
function workedOut(f,given) {
  const digits=(/\.(\d+)/.exec(f.text)?.[1]??'').length, near=x=>Math.abs(x-Number(f.number))<=0.5*10**-digits+1e-9;
  return given.some((a,i)=>given.some((b,k)=>i!==k&&unitOf(a)===unitOf(b)&&(unitOf(f)===unitOf(a)?near(Number(a.number)+Number(b.number))||near(a.number-b.number):/^(?:%|퍼센트)/.test(unitOf(f))&&b.number>0&&near(100*a.number/b.number))));
}
// Reserve explicit matches first. An unmarked statement can fill either
// state, but each occurrence can only cover one source item.
function occurrences(lines) {
  const counts = new Map();
  for (const line of lines) {
    const statement = clean(line), key = fact(statement);
    if (!counts.has(key)) counts.set(key, [0, 0, 0]);
    // A checked-off quantitative statement still reports the same figure.
    // On an action item the checkbox is itself the recorded state.
    const declarative = /(?:이다|입니다|였다|이었다|였습니다|이었습니다)$/.test(statement)
      && /\d/.test(statement);
    const mark = !declarative && /^\s*(?:[-+*]|\d+[.)])\s+\[([ xX])\]\s+/.exec(line);
    counts.get(key)[!mark ? 0 : mark[1] === ' ' ? 1 : 2]++;
  }
  return counts;
}

const fact=line=>factKey(line)??`literal:${line}`;
// `inRun`: an open /lz run owns claims of having run tests (its receipts and `lazyel report`).
export function assessQuality(ctx,kind,flags,task='',{inRun=false}={}) {
  const evidence=[], checks={};
  const stop=reason=>({ok:false,reason,evidence,checks,...(flags.bind!==undefined?{status:'inconclusive'}:{})});
  if (!['report','research','csv','image-prompt','video-plan'].includes(kind)) return stop('알 수 없는 결과물 종류다');
  if (flags.bind !== undefined && kind !== 'report') return stop('출처 묶기는 report 확인에서만 쓴다');
  const names=[].concat(flags.source??[]);
  if (flags.bind !== undefined) return names.length===1 ? assessBoundQuality(ctx,{...flags,source:names[0]}) : stop('출처 묶기에는 원문 목록 하나가 필요하다');
  const read=qualityReader(ctx,evidence,{utf16:kind==='image-prompt'});
  const target=read(flags.artifact);
  if (!target?.trim()) return stop('결과물을 쓸 수 없거나 비었거나 불완전하다');
  if (kind==='image-prompt') {
    const {errors,warnings}=lintImagePrompt(target);
    return {ok:!errors.length,evidence,checks:{errors:errors.length,warnings:warnings.length}};
  }
  if (!names.length||names.some(name=>typeof name!=='string'||!name||resolve(ctx.workspace,name)===resolve(ctx.workspace,flags.artifact))) return stop('독립된 원본이 필요하다');
  if (names.length>1&&kind!=='report') return stop('원본 여러 개는 report 확인에서만 쓴다');
  const texts=names.map(read);
  if (texts.includes(null)) return stop('원본을 쓸 수 없거나 불완전하다');
  if (kind==='csv') {
    const result=csvParity(texts[0],target,{id:flags.id??'id',amount:flags.amount??'amount'});
    return {ok:result.ok,reason:result.reason,evidence,checks:{rows:result.rows??null}};
  }
  // The first source is the list the artifact must cover; every source can back a figure.
  const prose=visible(target), reference=visible(texts[0]), all=texts.map(visible).join('\n');
  const sourceLines=reference.split(/\r?\n/);
  const items=sourceItems(reference).map(i=>sourceLines[i.line-1]);
  if (!items.length) return stop('지정한 원본에 목록이나 표 사실이 없다. 확인할 수 있는 원본을 줘야 한다');
  const statements=prose.split(/\r?\n/).map(clean), facts=occurrences(prose.split(/\r?\n/));
  const expected=new Set(items.map(k=>fact(clean(k))));
  checks.sourceItems=items.length;
  checks.missing=0;
  for (const [key,[plain,open,done]] of occurrences(items)) {
    const [free,no,yes]=facts.get(key)??[0,0,0];
    checks.missing+=Math.max(0,done-yes-free,(/\d/.test(key)?plain+open+done:1)-free-no-yes);
  }
  const measured=new Set(extractFigures(all).map(f=>figureText(f.text)));
  const found=kind==='report'?claimChecks({artifact:form(target),sources:names.map((name,i)=>({name,text:form(texts[i])})),rules:claimRulesOf(ctx.config,ctx.registry.addons),skip:line=>expected.has(fact(clean(line)))}):null;
  // A report may write a sum, a difference or a ratio of two of the source's figures that stand on the same line.
  const supported=f=>measured.has(figureText(f.text));
  const unbacked=s=>{ const figures=extractFigures(s), given=figures.filter(supported); return figures.some(f=>!supported(f)&&!(found&&workedOut(f,given))); };
  checks.unsupportedFigures=statements.filter(s=>!expected.has(fact(s))).reduce((n,s)=>n+Number(factKey(s)!==null||unbacked(s)),0);
  checks.slop=lintSlop(prose).length;
  if (kind==='research') {
    const {urls,hosts,minUrls,minHosts}=researchCitations(task,prose);
    Object.assign(checks,{urls,hosts,minUrls,minHosts});
    if (urls<Math.max(1,minUrls??0)||hosts<(minHosts??0)) return stop('최소 인용 수를 채우지 못했다');
  }
  let claims=[];
  if (found) {
    Object.assign(checks,{unsupportedNumbers:found.numbers.length,weakSignals:found.signals.length,citations:found.citations.length,runClaims:found.runClaims.length});
    claims=[...found.numbers,...found.signals,...found.citations,...found.runClaims].sort((a,b)=>a.line-b.line).map(({line,kind,rule})=>({line,kind,...(rule?{rule}:{})}));
  }
  const ok=!checks.missing&&!checks.unsupportedFigures&&!checks.slop&&!checks.unsupportedNumbers&&!checks.weakSignals&&!checks.citations;
  const out={ok,evidence,checks,...(claims.length?{claims}:{})};
  // Outside /lz nothing records whether a test ran: such a claim is unverifiable here, never a pass.
  if (ok&&checks.runClaims&&!inRun) return {...out,ok:false,status:'inconclusive',reason:'실행했다는 주장은 이 검사로 확인할 수 없다 (/lz 확인 기록이나 실행 기록이 필요하다)'};
  return out;
}
