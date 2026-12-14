import path from 'node:path/posix';

const fields = ['input','output','cacheRead','cacheWrite','totalTokens'];
const phases = ['openBrief','checkFinishReport','confirmation','firstRead','repeatedRead','work','mixed','final'];
const empty = () => ({turns:0,input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0});
const natural = n => Number.isSafeInteger(n) && n >= 0;
const mismatch = () => { throw Error('ablation usage mismatch'); };

// Recognize literal commands only. Never evaluate shell syntax. Heredoc bodies
// and quoted option values are data, not evidence of additional commands.
function classify(command, seen, labels) {
  if (typeof command !== 'string' || !command || command.length > 8192 || command.includes('\0')) throw Error('invalid phase command');
  const lines = command.split('\n');
  for (let i=0;i<lines.length;i++) {
    const line=lines[i];
    const delimiter=/<<\s*(['"]?)(\w+)\1\s*$/.exec(line);
    if (delimiter) while (++i<lines.length && lines[i]!==delimiter[2]) { /* skip body */ }
    let words=[];
    const flush=()=>{
      if (!words.length) return;
      const [cmd,...args]=words; words=[];
      const action=cmd==='node' && /(?:^|\/)lazyel$/.test(args[0]) ? args[1] : /(?:^|\/)lazyel$/.test(cmd) ? args[0] : null;
      if (['open','brief'].includes(action)) labels.add('openBrief');
      else if (['check','finish','report'].includes(action)) labels.add('checkFinishReport');
      else if ((cmd==='node' && args.includes('--test')) || (['npm','pnpm','yarn','bun'].includes(cmd) && /^(?:run )?(?:test|check|lint)(?: |$)/.test(args.join(' '))) || cmd==='pytest' || (/^python[3]?$/.test(cmd) && args[0]==='-m' && ['pytest','unittest'].includes(args[1])) || (cmd==='git' && args[0]==='diff' && args[1]==='--check') || cmd==='test' || cmd==='[') labels.add('confirmation');
      else {
        let files=[];
        if (['cat','head','tail','nl','sed'].includes(cmd) && !args.some(a=>/[<>$`*?]/.test(a)) && !(cmd==='sed' && args.some(a=>a.startsWith('-i')))) {
          const operands=args.filter((a,i)=>!a.startsWith('-') && !(i && ['-n','-c'].includes(args[i-1]) && /^\d+$/.test(a)));
          files=cmd==='sed' && /^\d+(?:,\d+)?p$/.test(operands[0]) ? operands.slice(1) : cmd==='sed' ? [] : operands;
        }
        if (!files.length) labels.add('work');
        for (const f of files) { const key=path.resolve('/work',f); labels.add(seen.has(key)?'repeatedRead':'firstRead'); seen.add(key); }
      }
    };
    for (const [token] of line.matchAll(/(?:[^\s'";&|]+|'[^']*'|"(?:\\.|[^"\\])*")+|&&|\|\||[;&|]/g)) {
      if (/^[;&|]+$/.test(token)) flush();
      else words.push(token.replace(/^(['"])(.*)\1$/,'$2'));
    }
    flush();
  }
}

// Whole assistant-request usage, not causal cost of an individual tool or its result.
export function phaseMeter() {
  const byPhase=Object.fromEntries(phases.map(p=>[p,empty()])), totals=empty(), seen=new Set();
  let toolCalls=0;
  return {
    add(message) {
      const u=message.usage;
      if (!fields.every(k=>natural(u?.[k])) || u.input+u.output+u.cacheRead+u.cacheWrite!==u.totalTokens) mismatch();
      const labels=new Set();
      let calls=0;
      for (const part of message.content) if (part.type==='toolCall') {
        if (part.name!=='case_shell') throw Error('invalid phase tool');
        classify(part.arguments?.command,seen,labels); calls++;
      }
      const phase=labels.size>1?'mixed':labels.values().next().value ?? (!calls && message.stopReason==='stop'?'final':'work');
      toolCalls+=calls;
      for (const row of [byPhase[phase],totals]) {
        row.turns++;
        for (const k of fields) { row[k]+=u[k]; if (!natural(row[k])) mismatch(); }
      }
    },
    finish(calls,tokens) {
      if (totals.turns!==calls || totals.totalTokens!==tokens) mismatch();
      return {byPhase,totals,toolCalls};
    },
  };
}
