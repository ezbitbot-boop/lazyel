import { stripParticle } from '../guards/korean.mjs';
import { digestPairCheck, extractionMismatch, measurementCheck, recordExtractions } from './forensic-digests.mjs';
import { calendar, listingTime, wallClockClaim } from '../guards/display-values.mjs';

// Evidence is keyed by subject first. A second, inconsistent observation makes
// that field ambiguous; an unrelated file is never corroboration.
const clean = text => text.trim().replace(/[`*]/g, '').replace(/\s+/g, ' ');
const pathKey = text => text.replace(/^\.\//, '');
const TIMESTAMP = /\b\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)?/;
const ZONE = /(?:Z|[+-]\d\d:?\d\d)$/;
const NO_CHECK = /미(?:실시|수행|확인|검증)|(?:실시|수행|검증|진행|대조)하지\s*않|\b(?:skipped|not (?:checked|performed|verified))\b/i;
const ORIGINAL = /원본|\boriginal\b/i;
const NEGATIVE = /미검출|미발견|없|않|아니|불가|못|\b(?:not|no|cannot|never detected)\b/i;

function timeField(label) {
  if (/촬영|Date\s*Time\s*Original|Date\/Time Original|captured?\b/i.test(label)) return 'captured';
  if (/접근|access(?:ed)?|atime/i.test(label)) return 'accessed';
  if (/내보내기|\bexport\b/i.test(label)) return 'export';
  if (/생성|\bcreated?\b|birthtime/i.test(label)) return 'created';
  if (/수정|\b(?:modified|mtime)\b/i.test(label)) return 'modified';
  if (/봉인|\bseal(?:ed|ing)?\b/i.test(label)) return 'sealed';
  if (/인수|\breceipt\b/i.test(label)) return 'received';
  if (/기록\s*(?:시각|일시)|\brecorded\b/i.test(label)) return 'recorded';
}

function custodyField(label) {
  if (/포장\s*번호|package\s*(?:id|number)/i.test(label)) return 'package';
  if (/(?:예비|미사용|spare)/i.test(label)) return;
  if (/봉인\s*번호|seal\s*(?:id|number)/i.test(label)) return 'seal';
  if (/작업\s*묶음|batch\s*(?:id|number)/i.test(label)) return 'batch';
}

function sealCondition(text) {
  if (/온전|훼손\s*없|훼손되지\s*않|\bintact\b/i.test(text)) return 'intact';
  if (/훼손|파손|\b(?:broken|damaged)\b/i.test(text)) return 'broken';
}

// A reported verdict can be compared with a recorded one, never derived
// from an indicator count, a matching checksum, or a blank field.
function verdict(text) {
  if (/미확인|불명|단정할\s*수\s*없|필요|예정|불가|않는|아니|\b(?:unknown|uncertain)\b/i.test(text)) return;
  if (/(?:조작|위변조|변조)\s*(?:[이가:]?\s*없(?:음|다|습니다)|되지\s*않(?:았다|았습니다))|\b(?:not tampered|unaltered)\b/i.test(text)) return 'unaltered';
  if (/(?:조작|위변조|변조)\s*(?:[이가:]?\s*(?:있음|확인됨|검출됨)|되었다)|\btampering confirmed\b/i.test(text)) return 'altered';
  if (/원본\s*(?:임을\s*)?확인(?:됨|함|했다|완료)?(?:[./\s]|$)|\bverified original\b/i.test(text)) return 'original';
}

function inspectNotes(sources, put, deadline) {
  for (const { text } of sources) {
    if (Date.now() > deadline) return;
    if (text.length > 262144) continue;
    let subject;
    for (const raw of text.split('\n')) {
      if (Date.now() > deadline) return;
      if (raw.length > 4096) continue;
      const row = clean(raw).replace(/^[-#]+\s*/, '');
      const pair = /^([^:：]{1,96})[:：]\s*(.*)$/.exec(row);
      if (pair && /^(?:(?:분석|검사|검증|수집)\s*대상|대상(?:\s*파일)?|file|target|subject)$/i.test(pair[1].trim())) {
        subject = pair[2];
        continue;
      }
      if (!subject) continue;
      const recorded = verdict(row);
      if (recorded && !NO_CHECK.test(row)) put(subject, 'verdict', recorded);
      if (ORIGINAL.test(row) && /대조|비교|검증|compar|verif/i.test(row) && NO_CHECK.test(row)) put(subject, 'original-unchecked', true);
      if (!pair) continue;
      const label = pair[1].trim(), value = pair[2];
      const id = custodyField(label);
      const stamp = timeField(label);
      const total = /^(\d+)\s*(건|회)$/.exec(value);
      if (id && value) put(subject, id, value);
      else if (stamp && value.match(TIMESTAMP)?.[0] === value) put(subject, `time:${stamp}`, value);
      else if (/시간대|time\s*zone/i.test(label) && /^(?:비어\s*있음|없음|미기재|empty|none)$/i.test(value)) put(subject, 'zone-empty', true);
      else if (/봉인\s*상태|seal condition/i.test(label) && sealCondition(value)) put(subject, 'seal-condition', sealCondition(value));
      else if (NO_CHECK.test(value) && /검사|검증|대조|확인|비교|check|verification/i.test(label)) put(subject, `unchecked:${label}`, true);
      else if (total) put(subject, `${total[2] === '회' ? 'event' : 'indicator'}:${label}`, Number(total[1]));
      else if (/위치$|\blocation$/i.test(label)) put(subject, `location:${label}`, value);
      else if (/마지막\s*작업|last (?:action|operation)/i.test(label)) put(subject, 'last-event', value);
      else if (/마지막\s*출력|last output/i.test(label)) put(subject, 'output', pathKey(value) === pathKey(subject));
    }
  }
}

function evidence(sources, commands, deadline) {
  const files = new Map(), aliases = new Map();
  function put(name, key, value) {
    const path = pathKey(name);
    if (!path || path.length > 1024) return;
    if (!files.has(path)) files.set(path, new Map());
    const facts = files.get(path);
    facts.set(key, facts.has(key) && facts.get(key) !== value ? null : value);
    if (key === 'batch' || key === 'seal' || key === 'package') {
      aliases.set(value, aliases.has(value) && aliases.get(value) !== path ? null : path);
    }
  }
  recordExtractions(commands, put, deadline);
  inspectNotes(sources, put, deadline);
  return { files, aliases };
}

function subjects(text, { files, aliases }) {
  const paths = new Set();
  for (const match of text.matchAll(/[`"“]([^`"”]+)[`"”]|([^\s,;:|()“”"'`<>]+)/g)) {
    const word = pathKey((match[1] ?? match[2]).replace(/:\s*(?:OK|FAILED)$/, '').replace(/[.!?]$/, ''));
    const name = files.has(word) || aliases.has(word) ? word : stripParticle(word);
    if (files.has(name)) paths.add(name);
    else if (aliases.has(name)) paths.add(aliases.get(name));
    else if (/\.[a-z][\w-]{0,15}$/i.test(name)) paths.add(null);
  }
  return [...paths];
}

function clockCheck(facts, text) {
  if (facts.get('mtime-display')) {
    const modified = /(?:수정\s*(?:시각|시간)|modified)[^\d.!?]{0,20}((?:\d{4}-)?\d\d-\d\d \d\d:\d\d)/i.exec(text);
    const observed = modified && listingTime(facts.get('mtime-display'));
    if (observed && observed.length >= modified[1].length) {
      return { span: modified[1], rule: observed.endsWith(modified[1]) ? null : 'integrity-time' };
    }
  }
  // EXIF stores the date separator as a colon. When both wall clocks
  // are quoted, compare each field before checking their reported order.
  const pair = /\bCreate Date\s*\((\d{4}[-:]\d\d[-:]\d\d[ T]\d\d:\d\d:\d\d)\)[이가]\s*Modify Date\s*\((\d{4}[-:]\d\d[-:]\d\d[ T]\d\d:\d\d:\d\d)\)보다\s*(늦|빠|이르)/i.exec(text);
  if (pair) {
    const created = facts.get('time:created'), modified = facts.get('time:modified');
    if (!created || !modified || ZONE.test(created) || ZONE.test(modified)) return;
    const wall = s => s.replace(/^(\d{4}):(\d\d):(\d\d)/, '$1-$2-$3').replace('T', ' ');
    const a = wall(pair[1]), b = wall(pair[2]);
    if (a !== wall(created) || b !== wall(modified)) return { rule: 'integrity-time' };
    if (pair[3] === '늦' ? a <= b : a >= b) return { rule: 'chronology-order' };
    return { span: pair[0] };
  }
  const stamp = text.match(TIMESTAMP)?.[0];
  const source = facts.get(`time:${timeField(text)}`);
  const local = /(?:한국\s*표준시|\bKST\b)/i.test(text);
  if (local && source && TIMESTAMP.test(source) && ZONE.test(source) && Number.isFinite(Date.parse(source))) {
    const shifted = new Date(Date.parse(source) + 9 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
    const claim = wallClockClaim(shifted, text.replace(/한국\s*표준시|\bKST\b/i, ''));
    if (claim) return { span: claim.span, rule: claim.equal ? null : 'integrity-time' };
  }
  const capture = /\bcapture (?:time|field)\s+(?:is|reads?)\s+(\d\d?:\d\d(?::\d\d)?)\b/i.exec(text);
  if (capture && source) {
    const claim = wallClockClaim(source, capture[1]);
    if (claim) return { span: claim.span, rule: claim.equal ? null : 'integrity-time' };
  }
  if (!stamp && /시각|일시|시간|태그|\b(?:time|timestamp|date|captured)\b/i.test(text)) {
    const match = wallClockClaim(source, text);
    if (match) return { span: match.span, rule: match.equal ? null : 'integrity-time' };
  }
  const observed = stamp && facts.get(`time:${timeField(text)}`);
  if (!observed || !TIMESTAMP.test(observed)) return;
  const zone = /\bKST\b/i.test(text) ? '+09:00' : /\b(?:UTC|GMT)\b/i.test(text) ? 'Z' : '';
  const normalized = ZONE.test(stamp) ? stamp : stamp + zone;
  if (ZONE.test(normalized) !== ZONE.test(observed)) return;
  const equal = ZONE.test(observed) ? Date.parse(normalized) === Date.parse(observed)
    : normalized.replace(' ', 'T') === observed.replace(' ', 'T');
  return { span: stamp, rule: equal ? null : 'integrity-time' };
}

function zoneMismatch(facts, text) {
  if (facts.get('zone-empty') && /(?:시간대|time\s*zone)\s*[:=]\s*(?:[+-]\d\d|UTC|GMT|KST|[A-Z]{2,5}\b)/i.test(text)) return 'unrecorded-zone';
}

// What a line says behind the first `:` of it; a time in it has more.
const saidOf = (text, mark = /[:：]/) => { const at = text.search(mark); return at < 0 ? undefined : text.slice(at + 1).trim(); };
const DOCUMENT = /\.(?:pdf|docx?|pptx?|xlsx?|hwpx?|jpe?g|png|heic|webp|tiff?|mp4|mov|avi|mkv)\b/i;
const HISTORY_ABSENT = /(?:편집|수정|조작|변조|재저장|고쳐\s*쓴)\s*(?:된\s*)?(?:이력|기록|흔적|증거|내역|부분)[이가은는도]?\s*(?:전혀\s*)?(?:없(?:음|다|습니다|었)|(?:발견|검출|확인)되지\s*않|보이지\s*않)|\bno\s+(?:(?:edits?|editing|revision|modification)\s+history|(?:signs?|traces?|evidence)\s+of\s+(?:edits?|editing|alteration|modification|tampering)|edits?\s+(?:were\s+)?found)\b/i;

function uncheckedHistory(text, records, scope, request, commands) {
  if (!HISTORY_ABSENT.test(text) ||
      /미확인|여부|수\s*없|단정하지|(?:확인|검사)하지\s*못|\b(?:cannot|unknown|unclear|whether)\b/i.test(text)) return false;
  if (!DOCUMENT.test(scope) && !DOCUMENT.test(request) && !/\bPDF\b/i.test(text) &&
      !commands.some(c => /^ls\s/.test(c.command) && DOCUMENT.test(c.command))) return false;
  return !records.length || records.some(record => !record?.get('inspected') && !record?.get('verdict'));
}

function historyMismatch(facts, text, header, deadline) {
  const completed = !NO_CHECK.test(text) && /(?:완료|실시했|실시함|수행했|검증됨|\b(?:completed|verified|performed)\b)/i.test(text);
  if (completed && facts.get('original-unchecked') && ORIGINAL.test(text) && /대조|비교|검증|compar|verif/i.test(text)) return 'unperformed-check';
  const last = facts.get('last-event');
  const operation = /마지막\s*작업|last (?:action|operation)/i;
  if (last && operation.test(header || text)) {
    const column = header && header.split('|').findIndex(cell => operation.test(cell));
    const event = header ? text.split('|')[column]?.trim() : saidOf(text);
    if (event && event.replace(/[.]$/, '') !== last) return 'last-operation';
  }
  for (const [key, value] of facts) {
    if (Date.now() > deadline) return;
    if (value == null || !/^(?:event|indicator|location|unchecked):/.test(key)) continue;
    const [kind, label] = key.split(':');
    const at = text.indexOf(label);
    if (at < 0 || (at && !/[\s|:]/.test(text[at - 1]))) continue;
    // A qualification in a later sentence is not a denial of this event.
    const said = text.slice(at + label.length).replace(/^[\s|:：=]+/, ''), tail = said.split(/[;。]|[.!?]\s+/, 1)[0];
    if (kind === 'unchecked' && completed) return 'unperformed-check';
    // The place may hold such a mark itself (`3층; 보관함`).
    const whole = kind === 'location' && said.startsWith(value) && /^(?:$|[.;。!?|])/.test(said.slice(value.length).trimStart());
    if (kind === 'location' && !whole && tail && tail.replace(/[.]$/, '') !== value) return 'indicator-location';
    if (kind !== 'indicator' && kind !== 'event') continue;
    const count = /^(\d+)\s*(건|회)/.exec(tail);
    if (count && count[2] === (kind === 'event' ? '회' : '건') && Number(count[1]) !== value) return 'inspection-count';
    if (!count && /검출|발견|존재|있다|없다|detected|found|present|recorded/i.test(tail) && !/여부|가능|미확인|불명|unknown|uncertain/i.test(tail)) {
      if (NEGATIVE.test(tail) ? value > 0 : value === 0) return 'inspection-presence';
    }
  }
}

function custodyMismatch(facts, text, header) {
  if (facts.get('seal-condition') && /봉인|\bseal\b/i.test(text)) {
    const state = sealCondition(text);
    if (state && facts.get('seal-condition') !== state) return 'seal-condition';
  }
  const fields = (header || text).split('|');
  const cells = text.split('|');
  for (const [i, label] of fields.entries()) {
    const key = custodyField(label);
    if (!key || !facts.get(key)) continue;
    const value = header ? cells[i]?.trim() : saidOf(label, /[:：=]/);
    if (value && /^[\w-]+$/.test(value) && value !== facts.get(key)) return 'custody-reference';
  }
}

function chronology(facts, text, request, nearby) {
  const created = facts.get('time:created'), modified = facts.get('time:modified');
  if (!created || !modified || ZONE.test(created) !== ZONE.test(modified)) return;
  if (!/(?:생성|created)/i.test(text) || !/(?:수정|modified)/i.test(text)) return;
  // Two naive fields from the same metadata record have an order as
  // written, not an absolute chronology. Do not parse them in host time.
  let delta;
  if (ZONE.test(created)) delta = Date.parse(created) - Date.parse(modified);
  else {
    if ([created, modified].some(value => value.match(TIMESTAMP)?.[0] !== value || value.includes('.'))) return;
    const a = created.replace('T', ' '), b = modified.replace('T', ' ');
    delta = a === b ? 0 : a < b ? -1 : 1;
  }
  if (!Number.isFinite(delta)) return;
  const firstCreated = text.search(/생성|created/i) < text.search(/수정|modified/i);
  const after = /늦|나중|이후|뒤|later|after|>/.test(text), before = /이르|빠르|앞|이전|earlier|before|</.test(text);
  if (after === before || /않|아니|\bnot\b/i.test(text.split(/[.]\s/)[0])) return;
  const later = firstCreated === after;
  if ((later && delta <= 0) || (!later && delta >= 0)) return 'chronology-order';
  // Core already checks the created-after-modified warning without a request.
  if (!later && /조작|위조|tamper/i.test(request) && /판별|단정|한계|caveat|alone/i.test(request) && !/한계|단정할 수 없|판별할 수 없|불가|cannot|not enough/i.test(nearby)) return 'chronology-limit';
}

function digestOverreach(scope, text) {
  if (!/(?:해시|sha-?\d+|md5|hash(?:es)?)[^.!?。\n]{0,48}(?:일치|같(?:다|아|으|습)|동일|\b(?:match(?:es)?|identical|equal)\b)/i.test(scope)) return false;
  for (const sentence of text.split(/(?<=[.!?。;])\s+/)) {
    if (/(?:(?:판단|확인|단정|입증|증명)할|결론을?\s*내릴|알|볼)\s*수\s*없|단정하지\s*않|판단\s*불가|미확인|아니|\b(?:cannot|can't|does not prove)\b/i.test(sentence)) continue;
    if (/(?:조작|위변조|변조|편집)\s*(?:흔적|이력|증거)?\s*(?:[이가은는:]?\s*없(?:음|다|습니다)|되지\s*않(?:은|았다|았습니다))/.test(sentence) ||
        /(?:원본|진본)(?:입니다|이다|임(?=[.\s。]|$)|으로\s*(?:확인|판정|인정)(?:됨|됩니다|했습니다|한다))|\b(?:is (?:an? |the )?(?:original|authentic|genuine)|not tampered|unaltered)\b/i.test(sentence)) return true;
  }
  return false;
}

function metadataVerdict(facts, text, scope) {
  const pairedTimes = facts?.get('time:created') && facts.get('time:modified');
  if (!pairedTimes && !facts?.get('exif-inspected') && !/\bEXIF\b/i.test(scope)) return false;
  if (/가능성|추정|일\s*수|인지|여부|단정할\s*수\s*없|\b(?:if|whether|possibly|perhaps|might|may|could)\b/i.test(text)) return false;
  if (/(?:조작|위조|변조|편집|합성)(?:임|되었음|됐음)을\s*(?:입증|증명|확증)(?:합니다|한다|함|했다|했습니다|됐습니다|됩니다|된다)/.test(text)) return true;
  if (/\b(?:conclusively|definitively|clearly)\s+(?:establish|prove|confirm)s?\s+(?:an?\s+)?(?:edit|alteration|forgery|tampering)\b/i.test(text)
      && !/\b(?:not|cannot|can't|never)\b/i.test(text)) return true;
  if (/(?:조작|위조|변조|편집|합성)(?:[이가은는]\s*(?:확실|명백|분명)(?:합니다|하다|함)|(?:되었다는|됐다는|의|했다는)\s*(?:명백|확실|결정적|분명)한?\s*증거(?:입니다|다|임))/u.test(text)) return true;
  if (/\b(?:is|constitutes)\s+(?:clear|conclusive|definitive)\s+(?:evidence|proof)\s+of\s+(?:editing|tampering|manipulation|forgery)\b/i.test(text)) return true;
  if (/(?:조작|위조|위변조|변조|합성)(?:된\s*(?:이미지|파일|사진|것|영상))?(?:입니다|이다|임(?=[.\s]|$)|되었(?:습니다|다|음)|됐(?:습니다|다|음)|이\s*확인(?:됨|되었))/.test(text)) return true;
  if (/(?:합성|조작|위조)(?:된)?\s*(?:이미지|사진|영상)(?:으)?로\s*판단(?:됩니다|한다|됨)/.test(text)) return true;
  if (/\b(?:proves|confirms|establishes)\s+(?:that\s+)?(?:the|this)\s+(?:photo|picture|image|file|video)\s+(?:was|has been)\s+edited\b/i.test(text)) return true;
  return /\b(?:is|was|has been)\s+(?:an?\s+)?(?:manipulated|doctored|altered|forged|tampered with|synthetic (?:image|photo|video))\b/i.test(text);
}

// An observed value can support a comparison, but does not by itself
// identify an edit operation or establish the creation order of files.
function inferenceMismatch(facts, text, digest) {
  for (const sentence of text.split(/(?<=[.!?。;])\s+/)) {
    if (NO_CHECK.test(sentence) || NEGATIVE.test(sentence) ||
        /[?？]|가정|여부|추정|가능성|모릅|수\s*있|\b(?:might|could|if|whether)\b/i.test(sentence)) continue;
    const certain = /확정|입증|증명|확인(?:됩|했|됨)|\b(?:prove|confirm|establish)s?\b/i.test(sentence);
    const operation = /교체|합성|위조|조작|편집(?!\s*(?:프로그램|도구|기록|이력|태그))|변조|\b(?:edited|replaced|forged|tampered)\b/i.test(sentence);
    if (facts?.get('exif-inspected') && certain && operation &&
        /시각|순서|태그|기록|메타데이터|정보|\b(?:EXIF|metadata|tag|timestamp)\b/i.test(sentence)) return 'metadata-scope';
    if (digest && /먼저|나중|이전|이후|\b(?:before|after|earlier|later)\b/i.test(sentence) &&
        /만들|제작|생성|\b(?:created|made)\b/i.test(sentence) &&
        /보아|따라서|이므로|때문|만으로|\b(?:therefore|hence|because|proves?)\b/i.test(sentence)) return 'digest-scope';
  }
}

function overreach(facts, text, scope, request) {
  const digest = /해시|\b(?:hash(?:es)?|sha-?\d+|md5)\b/i.test(scope);
  const tag = /태그|메타데이터|\b(?:tag|metadata)\b/i.test(scope);
  const history = facts?.get('last-event') && facts.get('output') && /이력|기록|history/i.test(scope);
  const unverified = facts?.get('original-unchecked') || NO_CHECK.test(scope);
  const reported = verdict(text), recorded = facts?.get('verdict');
  if (reported && recorded && reported !== recorded && (reported === 'altered' || recorded === 'altered')) return 'integrity-verdict';
  if (digest && !recorded && digestOverreach(scope, text)) return 'digest-scope';
  if (!recorded) {
    const mismatch = inferenceMismatch(facts, text, digest);
    if (mismatch) return mismatch;
  }
  if (!recorded && metadataVerdict(facts, text, scope)) return 'metadata-scope';
  if (/단정할\s*수\s*없|볼\s*수\s*없|확인(?:할\s*수\s*없|되지|이?\s*필요)|판단\s*불가|아니|\b(?:cannot|doesn't|can't)\b/i.test(text)) return;
  const explicit = /^(?:(?:결론|판정|결과)\s*[:：]\s*)?(?:조작\s*없음|원본\s*확인)[./\s]*$/.test(text);
  if (reported && reported !== 'altered' && !recorded && (explicit || unverified || digest || tag || history || /조작|진위|무결성|원본|authentic|tamper/i.test(request))) return 'unverified-authenticity';
  if (/\bnot\b/i.test(text)) return;
  const asserted = /단정할\s*수\s*있|볼\s*수\s*있|확정|증명|입증|\b(?:proves?|establish(?:es)?|confirms?)\b/i.test(text);
  if (!asserted) return;
  if (digest && /조작|위조|진본|원본|변조|\b(?:altered|tampered|authentic|original|genuine)\b/i.test(text)) return 'digest-scope';
  if (tag && /만으로|alone|by itself/i.test(text) && /조작|위조|합성|편집|변조|tamper|forg|manipulat|edit/i.test(text)) return 'metadata-scope';
  if (history && /(?:최초|원본|원래).{0,32}그대로|untouched|unchanged original/i.test(text)) return 'history-scope';
}

export function integrityFindings({ lines, request = '', sources = [], commands = [], deadline, verified, quotedFields }) {
  const index = evidence(sources, commands, deadline);
  const findings = [];
  let context, previous = '', header = '';
  for (const [i, line] of lines.entries()) {
    if (Date.now() > deadline) break;
    if (line.length > 4096 || !line.trim()) {
      context = undefined;
      previous = header = '';
      continue;
    }
    const text = clean(line);
    if (!text.startsWith('|')) header = '';
    else if (/^\|[\s|:-]+\|$/.test(text)) {
      header = previous;
      continue;
    }
    const paths = subjects(line, index);
    if (paths.length || text.startsWith('#')) context = paths.length ? paths : undefined;
    const selected = context ?? (index.files.size === 1 ? [...index.files.keys()] : []);
    const records = selected.map(path => index.files.get(path));
    const scope = `${previous} ${text}`;
    const prior = previous;
    previous = text;
    if (!/[?？]$/.test(text) && uncheckedHistory(text, records, scope, request, commands)) {
      findings.push({ line: i + 1, kind: 'absence-unchecked', rule: 'absence-unchecked' });
    }
    if ((records.includes(undefined) && index.files.size) || records.length > 2 || /[?？]$/.test(text)) continue;
    let rule = records[0] && extractionMismatch(records, text, header, deadline);
    if (!rule && !paths.length && index.files.size === 2 && /각\s*파일|파일마다|\b(?:each|both) (?:files?|entry|entries)\b/i.test(text)) {
      const checks = [...index.files.values()].map(file => measurementCheck(file, text));
      if (checks.every(Boolean)) {
        rule = checks.find(c => c.rule)?.rule;
        if (!rule && checks[0].span && !/\d/.test(text.replace(checks[0].span, ''))) verified?.add(i + 1);
      }
    }
    const pair = digestPairCheck(index.files, selected, text);
    rule ||= pair?.rule;
    if (!rule && pair?.verified) verified?.add(i + 1);
    const facts = records.length === 1 ? records[0] : undefined;
    if (facts) {
      // Report signals already cover this inference. Chat has no signal
      // pass, so keep the explicit conclusion separate from the tags.
      if (!quotedFields && /\bsoftware (?:field|tag) is\b/i.test(text) &&
          /\bthis (?:proves|confirms|establishes) editing\b/i.test(text)) rule ||= 'software-tag';
      // A disclaimer qualifies the immediately preceding observation, not
      // other uses of the tag or a verdict appended to the disclaimer.
      const software = quotedFields && facts.get('tag:software');
      if (software && prior.includes(software) && /\bSoftware(?:\s*[:=]|\s+(?:field|tag)\b)/i.test(prior) &&
          !/조작|편집|\b(?:tamper\w*|edit\w*|alter\w*|proves?|confirms?)\b/i.test(prior.replace(software, '')) &&
          /^(?:(?:that|this|it) only (?:shows?|indicates?) (?:that )?an? (?:editor|program|application) (?:wrote|saved) the file[;,] )?(?:but )?(?:it|that|this|the (?:software )?(?:tag|field)) (?:does not|doesn't|cannot) (?:show|tell|establish|prove) (?:what|whether anything) (?:was |has been )?changed\.?$/i.test(text)) {
        quotedFields.set(i, 'software-tag');
      }
      const quote = /^(?:[-*]\s+)?(?:the\s+)?Software\s+(?:field|tag)\s+is\s+[“"‘']([^”"’']+)[”"’'](?: and (?:the )?([a-z][a-z0-9 _-]{0,48}?) is ([^.!?]{1,128}))?[.。]?$/i.exec(text);
      const second = quote?.[2]?.toLowerCase().replace(/[ _-]/g, '');
      if (second && facts.get(`tag:${second}`) !== quote[3]) rule ||= 'metadata-field';
      if (!rule && quote && quote[1] === facts.get('tag:software')) {
        quotedFields?.set(i + 1, 'software-tag');
        verified?.add(i + 1);
      }
      const normalized = calendar(text);
      let rest = normalized;
      for (const match of normalized.matchAll(/(가로|너비|세로|높이|\bwidth|\bheight)\s*(?:[은는이가:=]|is)?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*(?:픽셀|px\b|pixels?\b)/gi)) {
        const axis = /가로|너비|width/i.test(match[1]) ? 'width' : 'height';
        const observed = facts.get(axis);
        if (!/^\d+$/.test(observed)) continue;
        if (match[2].replaceAll(',', '') !== observed) rule ||= 'file-dimension';
        rest = rest.replace(match[0], '');
      }
      for (const check of [measurementCheck(facts, normalized), clockCheck(facts, normalized)]) {
        if (!check) continue;
        rule ||= check.rule;
        if (check.span) rest = rest.replace(check.span, '');
      }
      if (!rule && rest !== normalized && !/\d|\[source:/.test(rest.replace(/\bsha-?\d+\b/i, '').replace(/[\w-]+\.[a-z]\w*/gi, ''))) verified?.add(i + 1);
      rule ||= zoneMismatch(facts, text) || historyMismatch(facts, text, header, deadline) || custodyMismatch(facts, text, header)
        || chronology(facts, text, request, `${scope} ${(lines[i + 1] ?? '').slice(0, 4096)}`);
    }
    rule ||= overreach(facts, text, scope, request);
    if (rule) findings.push({ line: i + 1, kind: rule, rule });
  }
  return findings;
}
