// Offline, closed grammar. Unknown constructions are inconclusive, not evidence of a match.
import { sha256 } from '../util.mjs';

const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const HASH = /^[0-9a-f]{64}$/i;
const CITATION = /^([^\[\]]+?) +\[([A-Za-z0-9][A-Za-z0-9_.-]*-P[1-9]\d*)@([A-Za-z0-9][A-Za-z0-9_.-]*)\]$/u;
const fail = (status, reason) => ({ok:false, status, reason, checks:{}});
const unknown = reason => fail('inconclusive', reason);
const mismatch = reason => fail('failed', reason);
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const shape = (x, ...keys) => record(x) && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x,k));
const id = x => typeof x === 'string' && ID.test(x);
const pathOK = x => typeof x === 'string' && !/[:\\\x00-\x1f\x7f]/.test(x) && x.split('/').every(p => p && p !== '.' && p !== '..');

// JSON.parse validates syntax but discards duplicate members. In valid JSON only a key
// string can precede a colon. Track its decoded spelling in that object's own scope.
function uniqueJSON(text) {
  const value = JSON.parse(text), stack = [];
  for (const m of text.matchAll(/("(?:[^"\\]|\\.)*")\s*(:)?|[{}\[\]]/gu)) {
    if (m[2]) {
      const keys = stack.at(-1), key = JSON.parse(m[1]);
      if (keys.has(key)) throw new Error('JSON 키가 겹친다');
      keys.add(key);
    } else if (!m[1]) {
      if (m[0] === '{' || m[0] === '[') stack.push(new Set());
      else stack.pop();
    }
  }
  return value;
}

const number = '(?:[1-9]\\d{0,2}(?:,\\d{3})+|0|[1-9]\\d*)(?:\\.\\d+)?';
const amount = new RegExp(`^(.+?) +(약 +)?(${number}) *(천|만|억|조)? *(명|건|원|개|회|대|톤|kg|km|%)(이었다|였다|이다|이 탔다| 탔다)$`,'u');
const change = new RegExp(`^(.+?) +(전년보다|전월보다|전주보다) +(${number})% +(늘었다|줄었다|증가했다|감소했다)$`,'u');
const exponents = {천:3, 만:4, 억:8, 조:12};
function decimal(value, scale) {
  const [whole, fraction=''] = value.replaceAll(',','').split('.');
  const point = (exponents[scale] ?? 0) - fraction.length;
  const digits = (whole + fraction).replace(/^0+/,'') || '0';
  if (digits === '0') return '0';
  // Scientific representation as strings: no rounding or integer magnitude limit.
  const significant = digits.replace(/0+$/,'');
  return `${significant}e${point + digits.length - significant.length}`;
}

const cadence = new Map([
  ['하루','day'],['일','day'],['일간','day'],['매일','day'],['1일에','day'],
  ['주','week'],['주간','week'],['매주','week'],['1주에','week'],
  ['월','month'],['월간','month'],['매월','month'],['한 달에','month'],['1개월에','month'],
  ['분기','quarter'],['분기당','quarter'],['연','year'],['연간','year'],['매년','year'],['1년에','year'],
]);
const period = new RegExp(`(?:^| )(${[...cadence.keys()].join('|')})( 평균)?(?= |$)`,'gu');
function header(text) {
  let year = '', place = '';
  text = text.replace(/^(\d{4}년|같은 해) +/u, (_,y) => { year=y; return ''; });
  text = text.replace(/^([가-힣]+(?:시|군|구|도|읍|면|동))의 +/u, (_,p) => { place=p; return ''; });
  const periods = [...text.matchAll(period)];
  if (periods.length > 1) return null;
  const p = periods[0];
  if (p) text = (text.slice(0,p.index) + ' ' + text.slice(p.index+p[0].length)).trim().replace(/ +/g,' ');
  const topic = /^([가-힣A-Za-z]+(?: [가-힣A-Za-z]+){0,3})(?:은|는)$/u.exec(text);
  if (!topic) return null;
  return {subject:topic[1], year, place, period:p ? cadence.get(p[1]) : '', average:!!p?.[2]};
}
function measure(text) {
  const m = amount.exec(text); if (!m) return null;
  const fact = header(m[1]); if (!fact) return null;
  if (m[6].endsWith('탔다')) {
    if (m[5] !== '명') return null;
    fact.subject += ' 이용객';
  }
  return {...fact, value:decimal(m[3],m[4]), unit:m[5], approximate:!!m[2], comparison:''};
}
function numericFacts(text) {
  text = text.replace(/\.$/u,'').replace(/ +/gu,' ');
  const c = change.exec(text);
  if (!c) { const fact = measure(text); return fact ? [fact] : null; }
  const linked = /(?:으로|로)$/u.test(c[1]);
  const base = linked ? measure(c[1].replace(/(?:으로|로)$/u,'이다')) : header(c[1]);
  if (!base || (!linked && base.period)) return null;
  const relative = {...base, period:'', average:false, approximate:false, unit:'%', value:decimal(c[3]),
    comparison:c[2] + (['늘었다','증가했다'].includes(c[4]) ? '+' : '-')};
  return linked ? [base,relative] : [relative];
}
function sameFact(claim, evidence) {
  return ['subject','period','average','unit','value','comparison'].every(k => claim[k] === evidence[k])
    && (!claim.year || claim.year === evidence.year) && (!claim.place || claim.place === evidence.place)
    && (claim.approximate || !evidence.approximate);
}

// Only delimiters may change. Never normalize whitespace or characters inside a quote,
// take a substring of a longer quotation, or detach its attribution from the passage.
const quoteEnds = new Map([["'","'"],['"','"'],['‘','’'],['“','”']]);
const quotation = /^([가-힣A-Za-z]+(?: [가-힣A-Za-z]+){0,3}(?:은|는|이|가)) +(['"‘“])([^'"‘’“”\r\n]+)(['"’”])((?:이?라고|고) (?:말했다|밝혔다|전했다|설명했다))\.?$/u;
function quote(text) {
  const m = quotation.exec(text);
  return m && quoteEnds.get(m[2]) === m[4] ? [m[1],m[3],m[5]] : null;
}
// What `같은 해` means behind a sentence: the year it opens with, the sentence itself where it names a year in
// some other way, or what it meant before. `undefined`: no year has been named.
const yearAfter = (text, before) => /^(\d{4}년) +/u.exec(text)?.[1] ?? (/\d{4}년|다음 해|이듬해|지난해|작년|올해|내년/u.test(text) ? text : before);
// Passage numbers, not JSON member order or the report's citation order, establish what precedes in a pinned edition.
function editionYear(passages, source, pid) {
  const order = p => BigInt(p.slice(source.length + 2)), here = order(pid);
  return Object.keys(passages).filter(p => order(p) < here).sort((a,b) => order(a) < order(b) ? -1 : 1)
    .reduce((year, p) => yearAfter(passages[p], year), undefined);
}

function supports(claim, evidence, reportYear, sourceYear) {
  if (/['"‘’“”]/u.test(claim) || /['"‘’“”]/u.test(evidence)) {
    const a = quote(claim), b = quote(evidence);
    if (!a || !b) return 'inconclusive';
    return a.every((v,i) => v === b[i]) ? 'verified' : 'failed';
  }
  const a = numericFacts(claim), b = numericFacts(evidence);
  if (!a || !b) return 'inconclusive';
  // Every fact of a sentence has its one year. A claim without a year is compared without it, and a report that
  // names no year before `같은 해` says no more than the passage it repeats.
  const [mine, theirs] = [a[0].year, b[0].year], same = '같은 해';
  if (mine === same && !(theirs === same && reportYear === undefined) || mine && theirs === same && mine !== same) {
    const x = mine === same ? reportYear : mine, y = theirs === same ? sourceYear() : theirs;
    if (!x || x !== y && ![x,y].every(year => /^\d{4}년$/u.test(year ?? ''))) return 'inconclusive';
    for (const fact of a) fact.year = x;
    for (const fact of b) fact.year = y;
  }
  return a.every(c => b.some(s => sameFact(c,s))) ? 'verified' : 'failed';
}

export function boundPassages({artifact, catalog, pin, read}) {
  if (typeof catalog !== 'string' || typeof pin !== 'string' || !HASH.test(pin)) return unknown('목록 고정값이 없다');
  const catalogSha256 = sha256(catalog);
  if (catalogSha256 !== pin.toLowerCase()) return mismatch('목록 바이트가 고정값과 다르다');
  let manifest;
  try { manifest = uniqueJSON(catalog); } catch { return unknown('목록 형식이 깨졌다'); }
  if (!shape(manifest,'editions') || !Array.isArray(manifest.editions) || !manifest.editions.length) return unknown('목록이 올바르지 않다');
  const editions = new Map(), paths = new Set();
  for (const row of manifest.editions) {
    if (!shape(row,'source','edition','path','sha256') || !id(row.source) || !id(row.edition) || !pathOK(row.path)
      || typeof row.sha256 !== 'string' || !HASH.test(row.sha256)) return unknown('목록 행이 올바르지 않다');
    const key = `${row.source}@${row.edition}`;
    if (editions.has(key) || paths.has(row.path)) return unknown('목록이 모호하다');
    editions.set(key,row); paths.add(row.path);
  }
  if (typeof artifact !== 'string' || !artifact.trim()) return unknown('결과물이 비었다');
  const loaded = new Map(); let statements = 0, reportYear;
  for (const line of artifact.split(/\r\n|[\r\n]/u)) {
    if (!line.trim()) continue;
    const citation = CITATION.exec(line.trim());
    if (!citation) return unknown('출처가 묶이지 않은 문장이 있다');
    const [,claim,pid,edition] = citation, source = pid.slice(0,pid.lastIndexOf('-P'));
    const key = `${source}@${edition}`, row = editions.get(key);
    if (!row) return unknown('판본이 없다');
    if (!loaded.has(key)) {
      let text;
      try { text = read(row.path); } catch { return unknown('판본을 읽을 수 없다'); }
      if (typeof text !== 'string') return unknown('판본을 읽을 수 없다');
      if (sha256(text) !== row.sha256.toLowerCase()) return mismatch('판본 바이트가 고정값과 다르다');
      let doc;
      try { doc = uniqueJSON(text); } catch { return unknown('판본 형식이 깨졌다'); }
      if (!shape(doc,'source','edition','passages') || doc.source !== source || doc.edition !== edition || !record(doc.passages)) return unknown('판본이 올바르지 않다');
      for (const [p,body] of Object.entries(doc.passages)) {
        if (!p.startsWith(source+'-P') || !/^[1-9]\d*$/u.test(p.slice(source.length+2)) || typeof body !== 'string' || !body.trim()) return unknown('구절이 올바르지 않다');
      }
      loaded.set(key,doc.passages);
    }
    const passages = loaded.get(key);
    if (!Object.hasOwn(passages,pid)) return unknown('구절이 없다');
    const status = supports(claim.trim(), passages[pid], reportYear, () => editionYear(passages, source, pid));
    reportYear = yearAfter(claim.trim(), reportYear);
    if (status === 'inconclusive') return unknown('문장이나 구절을 판정할 수 없다');
    if (status === 'failed') return mismatch('인용한 구절과 맞지 않는다');
    statements++;
  }
  return {ok:true, status:'verified', checks:{statements, editions:loaded.size, artifactSha256:sha256(artifact), catalogSha256,
    editionSha256:[...loaded.keys()].map(k => editions.get(k).sha256.toLowerCase())}};
}
