import {resolve} from 'node:path';
import {mentionsPath} from './match.mjs';
import {readEvidenceFile} from './guards/csv-parity.mjs';
import {boundPassages} from './guards/bound-passage.mjs';

export function qualityReader(ctx,evidence,options) {
  const locked=[...ctx.config.routing.protected.paths,...ctx.registry.addons.flatMap(a=>a.protected.paths)];
  return path=>{
    if (typeof path!=='string'||!path||locked.some(p=>mentionsPath(resolve(ctx.workspace,path),p))) return null;
    const {ok,reason,text,readBytes,omittedBytes,totalBytes}=readEvidenceFile(ctx.workspace,path,undefined,options);
    evidence.push({ok,reason,readBytes,omittedBytes,totalBytes,unit:'bytes'});
    return ok ? text:null;
  };
}

// Shared with automatic evidence checks, without loading unrelated diagnostic tools.
export function assessBoundQuality(ctx,flags) {
  const evidence=[],read=qualityReader(ctx,evidence);
  const stop=reason=>({ok:false,reason,evidence,checks:{},status:'inconclusive'});
  const artifact=read(flags.artifact);
  if (!artifact?.trim()) return stop('결과물을 쓸 수 없거나 비었거나 불완전하다');
  if (typeof flags.source!=='string'||!flags.source||resolve(ctx.workspace,flags.source)===resolve(ctx.workspace,flags.artifact)) return stop('독립된 원본이 필요하다');
  const catalog=read(flags.source);
  if(catalog===null) return stop('원본을 쓸 수 없거나 불완전하다');
  const reserved=new Set([flags.artifact,flags.source].map(p=>resolve(ctx.workspace,p)));
  return {...boundPassages({artifact,catalog,pin:flags.bind,read:path=>typeof path==='string'&&!reserved.has(resolve(ctx.workspace,path))?read(path):null}),evidence};
}
