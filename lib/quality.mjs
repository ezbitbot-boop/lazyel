// Offline checks for a named artifact. Output only counts, never source text, cell values or URLs.
import { resolve } from 'node:path';
import { csvParity } from './guards/csv-parity.mjs';
import { sourceItems } from './guards/cover.mjs';
import { factKey } from './guards/semantic-facts.mjs';
import { extractFigures } from './guards/figures.mjs';
import { lintImagePrompt } from './guards/image-prompt.mjs';
import { lintSlop } from './guards/slop.mjs';
import { researchCitations } from './guards/research-citations.mjs';
import {qualityReader,assessBoundQuality} from './bound-quality.mjs';
const clean=line=>line.trim().replace(/^(?:[-+*]|\d+[.)])\s+/,'').replace(/[.]$/,'').trim();
const visible=text=>text.replace(/<!--[\s\S]*?(?:-->|$)/g,'').replace(/^\s*(```|~~~)[^\n]*\n[\s\S]*?(?:^\s*\1[^\n]*$|(?![\s\S]))/gm,'');
const fact=line=>factKey(line)??`literal:${line}`;
export function assessQuality(ctx,kind,flags,task='') {
  const evidence=[], checks={};
  const stop=reason=>({ok:false,reason,evidence,checks,...(flags.bind!==undefined?{status:'inconclusive'}:{})});
  if (!['report','research','csv','image-prompt','video-plan'].includes(kind)) return stop('unknown artifact kind');
  if (flags.bind !== undefined && kind !== 'report') return stop('source binding is a report check');
  if (flags.bind !== undefined) return assessBoundQuality(ctx,flags);
  const read=qualityReader(ctx,evidence);
  const target=read(flags.artifact);
  if (!target?.trim()) return stop('artifact unavailable, empty or incomplete');
  if (kind==='image-prompt') {
    const {errors,warnings}=lintImagePrompt(target);
    return {ok:!errors.length,evidence,checks:{errors:errors.length,warnings:warnings.length}};
  }
  if (!flags.source||resolve(ctx.workspace,flags.source)===resolve(ctx.workspace,flags.artifact)) return stop('independent source required');
  const source=read(flags.source);
  if (source===null) return stop('source unavailable or incomplete');
  if (kind==='csv') {
    const result=csvParity(source,target,{id:flags.id??'id',amount:flags.amount??'amount'});
    return {ok:result.ok,reason:result.reason,evidence,checks:{rows:result.rows??null}};
  }
  const prose=visible(target), reference=visible(source);
  const sourceLines=reference.split(/\r?\n/);
  const items=sourceItems(reference).map(i=>clean(sourceLines[i.line-1]));
  if (!items.length) return stop('named source has no list or table facts; supply a checkable source');
  const statements=prose.split(/\r?\n/).map(clean), facts=new Set(statements.map(fact));
  const expected=new Set(items.map(k=>fact(clean(k))));
  checks.sourceItems=items.length;
  checks.missing=items.filter(k=>!facts.has(fact(clean(k)))).length;
  const measured=new Set(extractFigures(reference).map(f=>f.text.replace(/\s+/g,'')));
  checks.unsupportedFigures=statements.filter(s=>!expected.has(fact(s))).reduce((n,s)=>n+Number(factKey(s)!==null||extractFigures(s).some(f=>!measured.has(f.text.replace(/\s+/g,'')))),0);
  checks.slop=lintSlop(prose).length;
  if (kind==='research') {
    const {urls,hosts,minUrls,minHosts}=researchCitations(task,prose);
    Object.assign(checks,{urls,hosts,minUrls,minHosts});
    if (urls<Math.max(1,minUrls??0)||hosts<(minHosts??0)) return stop('citation minimum not met');
  }
  return {ok:!checks.missing&&!checks.unsupportedFigures&&!checks.slop,evidence,checks};
}
