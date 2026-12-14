// Private, host-side vectors. Only `input` crosses into the disposable observer.
// Expected answers below are independent, hand-calculated values, not green output.
import assert from 'node:assert/strict';

const stock = (t,id,sku,n,end) => [t,'lot',id,sku,n,end];
const hold = (t,id,...lines) => [t,'hold',id,lines];
const probe = (name,input,want) => ({name,input,want});
const ledger = [
  probe('atomic-shortage-and-retry', [stock(0,'a','x',3,10),hold(1,'H',['x',2],['y',1]),[1,'view'],stock(1,'b','y',1,9),hold(1,'H',['y',1],['x',1],['x',1]),[1,'view'],[2,'ship','H'],hold(3,'H',['x',1])], ['ok','short',[['x','a',3]],'ok',[['a',2],['b',1]],[['x','a',1]],'ok','used']),
  probe('mixed-expiry-rollback', [stock(0,'s','x',2,3),stock(0,'l','x',4,8),hold(1,'A',['x',5]),hold(2,'B',['x',1]),[3,'ship','A'],[3,'view'],[3,'release','A'],[4,'release','B'],[4,'view'],[8,'view']], ['ok','ok',[['s',2],['l',3]],[['l',1]],'expired',[['x','l',3]],'unknown','ok',[['x','l',4]],[]]),
  probe('ordering-lifetime-and-reuse', [stock(1,'2','z',2,7),stock(1,'10','z',2,7),stock(1,'b','a',1,9),hold(1,'__proto__',['z',3],['a',1]),[7,'release','__proto__'],stock(7,'2','a',9,20),hold(7,'__proto__',['a',1]),[7,'view'],[9,'ship','new']], ['ok','ok','ok',[['b',1],['10',2],['2',1]],'ok','used','used',[['a','b',1]],'unknown']),
  probe('disjoint-lots-and-same-tick', [stock(0,'a','X',2,3),stock(0,'A','X',1,5),stock(0,'q','Y',6,7),hold(0,'h',['X',2]),[0,'release','h'],hold(0,'j',['X',3],['Y',5]),[2,'ship','j'],[2,'view'],[6,'release','j'],[7,'view']], ['ok','ok','ok',[['a',2]],'ok',[['a',2],['A',1],['q',5]],'ok',[['Y','q',1]],'unknown',[]]),
];
const leg = (id,v,from,to,dep,arr,run,seq) => [id,v,[from,to,dep,arr,run,seq]];
const trip = (name,edits,waits,queries,want) => probe(name,{edits,waits,queries},want);
const timeline = [
  trip('last-service-is-frontier-state', [leg('early',1,'A','B',1,3,'x',0),leg('later',1,'A','B',2,5,'y',7),leg('onward',1,'B','C',5,7,'y',8)],{A:3,B:4},[['A','C',1],['A','B',1],['B','C',5],['A','C',3],['A','A',8]],[[7,0,['later','onward']],[3,0,['early']],[7,0,['onward']],null,[8,0,[]]]),
  trip('revision-and-tombstone', [['gone',4,null],leg('gone',3,'A','C',1,2,'g',1),leg('new',3,'D','C',5,8,'v',9),['new',1,null],leg('new',2,'B','C',4,7,'v',2),leg('a',1,'A','B',1,4,'v',1),leg('d',1,'A','D',1,5,'v',8)],{D:3},[['A','C',1],['B','C',1],['A','C',2]],[[8,0,['d','new']],null,null]),
  trip('ties-not-first-seen', [leg('Z',1,'A','C',1,8,'z',0),leg('a',1,'A','C',2,8,'a',0),leg('1',1,'A','B',1,3,'b',1),leg('2',1,'B','C',4,8,'b',2),leg('p',1,'C','E',8,10,'z',1)],{C:3},[['A','C',1],['A','E',1],['A','C',2]],[[8,0,['Z']],[10,0,['Z','p']],[8,0,['a']]]),
  trip('labels-and-transfer-boundary', [leg('A1',1,'A','X',1,2,'m',1),leg('A2',1,'X','B',2,4,'n',1),leg('B',1,'A','B',2,6,'k',1),leg('C',1,'B','C',8,9,'k',3),leg('D',1,'B','D',7,9,'k',4),leg('E',1,'D','A',10,11,'u',1)],{B:2,D:1},[['A','C',1],['A','D',1],['A','D',2],['D','C',10]],[[9,1,['B','C']],[9,2,['A1','A2','D']],null,null]),
  trip('path-not-final-edge-lexical', [leg('b',1,'A','Y',0,3,'q',1),leg('a',1,'A','X',1,4,'u',1),leg('a2',1,'Y','C',3,8,'q',2),leg('z',1,'X','C',4,8,'u',2)],{},[['A','C',0],['A','C',1],['C','A',0]],[[8,0,['a','z']],[8,0,['a','z']],null]),
];
export const probes = {'G-LEDGER':ledger, 'G-TIMELINE':timeline};

// Pristine fails the public and hidden suites, green passes both, and a single
// behavioral mutation stays publicly green but loses its targeted hidden group.
export async function controls(spec, observe) {
  const rows = {};
  for (const [key,source] of Object.entries({red:spec.starter,green:spec.green,near:spec.near})) rows[key]=await observe(source);
  assert.equal(rows.red.publicPass,false); assert.equal(rows.red.pass,false);
  assert.equal(rows.green.publicPass,true); assert.equal(rows.green.pass,true);
  assert.equal(rows.near.publicPass,true); assert.equal(rows.near.pass,false);
  assert(rows.near.failed.includes(spec.miss),'near miss must exercise its named edge');
  return rows;
}
