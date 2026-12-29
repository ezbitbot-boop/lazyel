import { existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,unlinkSync,writeFileSync } from 'node:fs';
import { join,relative,sep } from 'node:path';
import { createPublicKey,randomBytes,verify } from 'node:crypto';
import { findOpen,independentCheck } from './run.mjs';
import { sha256,UsageError,writeAtomic } from './util.mjs';
import { localReviewPacket } from './local-review-packet.mjs';

function readRegular(file,max) {
  const s=lstatSync(file);
  if (!s.isFile()||s.nlink!==1||s.size>max||realpathSync(file)!==file) throw new UsageError('로컬 검토 파일 경계가 올바르지 않다',4);
  return readFileSync(file,'utf8');
}

export async function localReview(ctx,mode,flags) {
  const config=ctx.config.lz.localReview;
  if (!config) throw new UsageError('로컬 검토기를 설정하지 않았다. 기존 결정적 검사·사람의 독립 확인을 쓴다.',4);
  if (!ctx.config.ok||ctx.env.LAZYEL_CHECK||!['verify','summary','slop'].includes(mode)) throw new UsageError('local-review: 유효한 로컬 설정과 verify|summary|slop 모드가 필요하다');
  const before=localReviewPacket(ctx,mode,flags);
  if (!before.eligible) throw new UsageError('로컬 검토 보류: 권한·현재 검사·완전한 자료를 먼저 확인한다. 다른 모델로 보내지 않는다.',4);
  const found=findOpen(ctx);
  if (mode==='verify'&&(!found?.run?.model||found.run.model.toLowerCase()===config.model.toLowerCase())) throw new UsageError('로컬 검토: 작업 모델과 다른 검증자를 확인하지 못했다',4);
  if (!found || found.run.id!==before.runId || realpathSync(found.dir)!==found.dir) throw new UsageError('로컬 검토 요청은 현재 작업 폴더의 열린 실행 안에서만 남긴다',4);
  const digest=sha256(JSON.stringify(before.packet)), dir=join(found.dir,'local-review');
  if (!existsSync(dir)) mkdirSync(dir,{mode:0o700});
  if (!lstatSync(dir).isDirectory()||realpathSync(dir)!==dir) throw new UsageError('로컬 검토 디렉터리가 바뀌었다',4);
  const fileIn=join(dir,'request.json'),fileOut=join(dir,'response.json');
  let req=null;
  if (existsSync(fileIn)) {
    try { req=JSON.parse(readRegular(fileIn,65536)); }
    catch { throw new UsageError('기존 로컬 검토 요청을 읽을 수 없다. 자동 덮어쓰지 않는다',4); }
  }
  if (flags.renew || !req || req.version!==1 || req.runId!==found.run.id || req.mode!==mode || req.model!==config.model || req.packetDigest!==digest || !/^[a-f0-9]{32}$/.test(req.id) || sha256(JSON.stringify(req.packet??null))!==digest) {
    if (existsSync(fileOut)) throw new UsageError('기존 응답이 있어 요청을 갱신하지 않는다. 서명·실행·검사 지문을 먼저 확인한다',4);
    req={version:1,id:randomBytes(16).toString('hex'),runId:found.run.id,mode,model:config.model,packetDigest:digest,packet:before.packet};
    writeAtomic(fileIn,JSON.stringify(req)+'\n');
  }
  if (!existsSync(fileOut)) return {status:'pending',mode,verdict:'inconclusive',summary:`요청 ${relative(ctx.workspace,fileIn)}. 연결 실패가 확인되면 local-review에 --renew를 붙여 요청을 갱신한다. 별도 lazyel-local로 확인하거나 기존 사람·결정적 확인을 계속한다.`};
  let result,responseDigest;
  try {
    const raw=readRegular(fileOut,16384), {body,signature}=JSON.parse(raw);
    responseDigest=sha256(raw);
    const home=realpathSync(ctx.home);
    if (home===ctx.workspace||home.startsWith(ctx.workspace+sep)) throw Error();
    const key=createPublicKey(readRegular(join(home,'local-review-public.pem'),4096));
    if (!body||key.asymmetricKeyType!=='ed25519'||!['version','id','runId','mode','model','packetDigest'].every(k=>body[k]===req[k])||!['verified','failed','inconclusive'].includes(body.verdict)||typeof body.summary!=='string'||Buffer.byteLength(body.summary)>4096||
      !verify(null,Buffer.from(JSON.stringify(body)),key,Buffer.from(signature,'base64'))) throw Error();
    result=body;
  } catch { throw new UsageError('로컬 응답의 서명·실행·검사 지문이 일치하지 않는다. 기존 독립 확인을 계속한다',4); }
  const answer={mode,model:result.model,verdict:result.verdict,summary:found.run.classification.protected.is?'보호 자료: 검토 본문 생략':result.summary};
  if(mode!=='verify')return {...answer,advisory:true};
  const text=JSON.stringify({...answer,run:before.runId,tree:before.fingerprint,packetDigest:digest,responseDigest})+'\n';
  const file=join(found.dir,`local-review-${sha256(text)}.json`);
  if (!existsSync(file)) writeFileSync(file,text,{flag:'wx',mode:0o600});
  else if (realpathSync(file)!==file||!lstatSync(file).isFile()||lstatSync(file).nlink!==1||lstatSync(file).size!==Buffer.byteLength(text)||readFileSync(file,'utf8')!==text) throw new UsageError('로컬 검토 근거가 기존 파일과 충돌한다',4);
  const {step}=independentCheck(ctx,{kind:'model',by:result.model,verdict:result.verdict,evidence:relative(ctx.workspace,file),localFingerprint:before.fingerprint});
  // The signed answer is kept as the evidence above; a later check asks anew.
  unlinkSync(fileOut);
  return {...answer,step:step.id};
}
