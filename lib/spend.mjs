import {closeSync, constants, fstatSync, openSync, readSync} from 'node:fs';
import {join} from 'node:path';

export function validEstimate(low, high) {
  return Number.isFinite(low) && Number.isFinite(high) && low >= 0 && high >= low;
}

// The pool ledger stores estimates in percentage points, not provider charges.
export function retainedSpend(home) {
  const unknown = {runs:null, low:null, high:null, actual:null, complete:false};
  let fd;
  try {
    fd=openSync(join(home,'pool-ledger.jsonl'),constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const st=fstatSync(fd);
    if (!st.isFile() || st.size > 8*1024*1024) return unknown;
    const data=Buffer.alloc(st.size);
    let offset=0;
    while (offset < data.length) {
      const n=readSync(fd,data,offset,data.length-offset,offset);
      if (!n) return unknown;
      offset+=n;
    }
    if (fstatSync(fd).size !== st.size) return unknown;
    let low=0, high=0;
    const ids=new Set();
    for (const line of data.toString('utf8').trimEnd().split('\n')) {
      if (!line) continue;
      const row=JSON.parse(line);
      if (!row || row.assumed!==true || typeof row.id!=='string' || !row.id || ids.has(row.id)
          || !Number.isFinite(Date.parse(row.ts)) || !validEstimate(row.low, row.high)) return unknown;
      ids.add(row.id); low+=row.low; high+=row.high;
    }
    if (!Number.isFinite(high)) return unknown;
    return {runs:ids.size,low,high,actual:null,complete:true};
  } catch { return unknown; } finally { if (fd!==undefined) closeSync(fd); }
}
