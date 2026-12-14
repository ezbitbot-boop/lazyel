// Frozen original jobs. Only task, starter and public suite are placed in /work.
const bookTask = `Implement replay(events) in ledger.mjs for a warehouse that reserves expiring lots. Return one JSON result per event, in input order. Events have nondecreasing integer times; equal times retain their order. Quantities are positive safe integers and all sums are safe. IDs and SKUs are nonempty ASCII identifiers. Use binary ASCII ordering, not locale order. Keep this module self-contained.
- [t,"lot",lot,sku,units,end] adds a lot (end > t). Return "ok", or "used" without changing anything if this lot ID was ever seen. Lot and hold IDs are separate namespaces. At t >= end the lot has no usable units, including held units.
- [t,"hold",id,[[sku,qty],...]] atomically reserves a nonempty order. Aggregate duplicate SKU lines. Consider SKUs in ascending order; consume available, unexpired lots by earliest end then ascending lot ID. On success return [[lot,units],...] in allocation order (once per used lot). Remember the hold ID permanently. Return "used" for an ever-successful ID even when now closed. Otherwise return "short" if any SKU cannot be filled, with no changes and no claim on that ID.
- [t,"release",id] closes an active hold, returning only its still-unexpired allocations to their original lots. Return "ok", including when all held lots expired.
- [t,"ship",id] closes an active hold. If all its lots remain usable, consume its reserved units and return "ok". If even one lot expired, ship nothing, restore still-usable allocations to their original lots, and return "expired". Release or ship of a non-active hold returns "unknown".
- [t,"view"] returns [[sku,lot,freeUnits],...] for lots with positive unreserved, unexpired stock, ordered by sku then lot ID (not expiry). Events and results contain ordinary JSON data. Export the named function; only ledger.mjs may change.`;
const tripTask = `Implement journeys({edits,waits,queries}) in timeline.mjs to reconstruct passenger itineraries from revised timetables. Return one answer per query, in its original order. Use only this module, with no external services or dependencies. All times and sequence/revision numbers are nonnegative safe integers and time sums stay safe. Identifiers are nonempty ASCII strings; IDs compare in binary ASCII order.
- An edit is [legId, revision, body]. Keep only the maximum revision per leg ID, independent of input order. Equal revisions have identical bodies. A null winning body cancels that leg; a higher revision may restore or move it.
- A live body is [from,to,depart,arrive,service,seq], with arrive > depart. A query is [origin,destination,ready]. First boarding is free when station matches and depart >= ready. A traveler may wait, revisit stations, and use any live legs respecting the times.
- Direct continuation after a leg means the stations connect, the service matches AND the next sequence is exactly previous sequence + 1. It costs no transfer and only requires depart >= prior arrival. Otherwise changing at that station costs one transfer and requires depart >= prior arrival + (waits[station] or zero). A discontinuity on the same service is a change. waits is a JSON dictionary of minimum change times.
- Return null when unreachable; otherwise return [arrival,transferCount,[legId,...]]. Minimize arrival first, then transfers, then number of legs, then lexicographic order of the entire leg-ID sequence. A query from a station to itself returns [ready,0,[]]. Duplicate queries, revisions and timestamps are valid.
- A later arrival on a different service can make an otherwise impossible connection, and a later arrival with fewer changes can still tie at the destination. Handle those cases, not just a single earliest-arrival label per station. Export the named function; only timeline.mjs may change.`;

function replay(events) {
  const lots = new Map(), holds = new Map();
  const cmp = (a,b) => a < b ? -1 : a > b ? 1 : 0;
  return events.map(([t, op, id, sku, qty, end]) => {
    if (op === 'lot') {
      if (lots.has(id)) return 'used';
      lots.set(id,{id,sku,qty,end}); return 'ok';
    }
    const usable = [...lots.values()].filter(l => l.end > t && l.qty > 0);
    if (op === 'view') return usable.sort((a,b)=>cmp(a.sku,b.sku)||cmp(a.id,b.id)).map(l=>[l.sku,l.id,l.qty]);
    if (op === 'hold') {
      if (holds.has(id)) return 'used';
      const demand = new Map(), parts=[];
      for (const [key,n] of sku) demand.set(key,(demand.get(key)??0)+n);
      usable.sort((a,b)=>a.end-b.end||cmp(a.id,b.id));
      for (const key of [...demand.keys()].sort()) {
        let left=demand.get(key);
        for (const l of usable) if (l.sku===key && left) { const n=Math.min(left,l.qty); parts.push([l.id,n]); left-=n; }
        if (left) return 'short';
      }
      for (const [k,n] of parts) lots.get(k).qty-=n;
      holds.set(id,parts); return parts;
    }
    const parts = holds.get(id);
    if (!parts) return 'unknown';
    holds.set(id,null);
    const expired=parts.some(([k])=>lots.get(k).end<=t);
    if (op==='release' || expired) for (const [k,n] of parts) if (lots.get(k).end>t) lots.get(k).qty+=n;
    return op==='ship' && expired ? 'expired' : 'ok';
  });
}
function journeys({edits, waits, queries}) {
  const winners=new Map();
  for (const [id,v,body] of edits) if (!winners.has(id)||winners.get(id).v<v) winners.set(id,{id,v,body});
  const legs=[...winners.values()].filter(l=>l.body).sort((a,b)=>a.body[2]-b.body[2]);
  const rank=(a,b)=>{
    const d=a[0]-b[0] || a[1]-b[1] || a[2].length-b[2].length;
    if (d) return d;
    for (let i=0;i<a[2].length;i++) if(a[2][i]!==b[2][i]) return a[2][i]<b[2][i]?-1:1;
    return 0;
  };
  return queries.map(([origin,dest,ready])=>{
    if(origin===dest) return [ready,0,[]];
    const ends=new Map(); let answer=null;
    for(const {id,body:[from,to,dep,arr,run,seq]} of legs) {
      let label=from===origin && dep>=ready ? [arr,0,[id]] : null;
      for(const [prior,r,s] of ends.get(from)??[]) {
        const stay=r===run && seq===s+1, wait=Object.hasOwn(waits,from)?waits[from]:0;
        if (dep < prior[0]+(stay?0:wait)) continue;
        const path=[arr,prior[1]+(stay?0:1),[...prior[2],id]];
        if(!label || rank(path,label)<0) label=path;
      }
      if(!label) continue;
      if(!ends.has(to)) ends.set(to,[]);
      ends.get(to).push([label,run,seq]);
      if(to===dest && (!answer || rank(label,answer)<0)) answer=label;
    }
    return answer;
  });
}
const suite=(file,fn,sample,want)=>`import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport {${fn}} from './${file}';\ntest('public example',()=>assert.deepEqual(${fn}(${JSON.stringify(sample)}),${JSON.stringify(want)}));\n`;
function make(id,file,task,fn,order,example,want,miss,correct,mutant) {
  const green='export '+fn.toString()+'\n';
  if(!green.includes(correct)) throw Error('control mutation no longer applies');
  return {id,file,task,fn:fn.name,order,green,near:green.replace(correct,mutant),miss,example,want,
    starter:`export function ${fn.name}() { return []; }\n`,publicTest:suite(file,fn.name,example,want)};
}
export const cases = [
  make('G-LEDGER','ledger.mjs',bookTask,replay,[false,true],[[0,'lot','L','s',3,8],[1,'hold','H',[['s',2]]],[1,'view'],[7,'ship','H']],['ok',[['L',2]],[['s','L',1]],'ok'],'mixed-expiry-rollback',"op==='release' || expired","op==='release'"),
  make('G-TIMELINE','timeline.mjs',tripTask,journeys,[true,false],{edits:[['l',1,['A','B',1,4,'a',1]]],waits:{},queries:[['A','B',0],['A','B',2]]},[[4,0,['l']],null],'labels-and-transfer-boundary','r===run && seq===s+1','r===run'),
];
