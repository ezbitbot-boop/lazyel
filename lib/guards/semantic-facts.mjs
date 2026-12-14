// Controlled Korean clauses, not an entailment model. Never match a fragment of a negated
// or conditional sentence. Unknown vocabulary remains unverified rather than a synonym.
const integer = '(0|[1-9]\\d{0,11}|[1-9]\\d{0,2}(?:,\\d{3}){1,3})';
const grammar = [
  ['person/minute', `(?:사용자당|한 사용자가|1인 기준) (?:분당|1분에|매분) (?:최대 )?${integer}(?:회|번|건)`],
  ['file/bytes', `(?:파일당|각 파일은|파일 하나에) (?:최대 )?${integer}\\s*(MiB|MB|바이트)(?: 이하|까지)?`],
  ['log/days', `로그를 ${integer}일 보관`], ['log/days', `로그 보관 기간은 ${integer}일`], ['log/days', `${integer}일이 지나면 로그 삭제`],
  ['request/expiry-seconds', `요청은 ${integer}초 후 만료`], ['request/expiry-seconds', `요청 만료 시간은 ${integer}초`], ['request/expiry-seconds', `${integer}초가 지나면 요청은 무효`],
].map(([dimension,pattern])=>[dimension,new RegExp(`^${pattern}$`)]);
export function factKey(text) {
  const statement=text.trim().replace(/[.]$/,'').replace(/\s+/g,' ');
  for (const [dimension,regex] of grammar) {
    const m=regex.exec(statement);
    if (m) return `${dimension}:${BigInt(m[1].replaceAll(',','')) * (m[2]==='MiB'?1048576n:m[2]==='MB'?1000000n:1n)}`;
  }
  return null;
}
export function equivalentFact(a,b) {
  const key=factKey(a);
  return key!==null && key===factKey(b);
}
