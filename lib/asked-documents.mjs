// Documents a request speaks of without a file name (`지난 회의록도 보고`, `compare the two quotes`), looked for by
// name, folder, title and date among the files of the workspace. Only names, the first bytes of text files and
// modification times are looked at; nothing leaves this machine but the names of the files found.
//
// What is said is one line. A word that may mean something else (a template, a page of an app, a document to be
// written) is passed over, and so is a request that several files fit without any of them standing out.

import { closeSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { hasInjection } from './guards/injection.mjs';
import { oneLine } from './util.mjs';

const ENTRIES_MAX = 4000, DEPTH_MAX = 6, TITLES_MAX = 200, HEAD_BYTES = 1024, SHOWN = 3, LIST_MAX = 5, LINE_BYTES = 600, NAME_BYTES = 120;
const DAY = 86_400_000;
const SKIP_DIR = /^(?:\.|node_modules$|vendor$|dist$|build$|target$|venv$|__pycache__$)/;
const DOCUMENT = /\.(?:md|txt|rtf|pdf|docx?|hwpx?|odt|pages|xlsx?|csv|tsv|ods|numbers|pptx?|key|odp|html?|eml|msg|jpe?g|png|heic|tiff?)$/i;
const TITLED = /\.(?:md|txt)$/i;
const SHEET = /\.(?:xlsx?|csv|tsv|ods|numbers)$/i, SLIDES = /\.(?:pptx?|key|odp)$/i;

// `ko`/`en`: how a request names the kind. `named`: what its files are called. `ext`: kinds told by their extension.
const KINDS = [
  { ko: '회의록|회의\\s?(?:기록|노트|메모)|미팅\\s?(?:노트|기록|록)', en: "(?:meeting|call)\\s+(?:notes?|minutes)|(?:notes?|minutes)\\s+(?:from|of)\\s+(?:[\\w'’]+\\s+){0,3}?(?:meeting|call)", named: /회의(?!실)|미팅|meeting|minutes/iu },
  { ko: '계약서|약정서|협약서', en: '(?<!smart\\s)(?:contracts?|agreements?)', named: /계약|약정|협약|contract|agreement/iu },
  { ko: '견적서?', en: 'quotes?|quotations?|estimates?', named: /견적|quote|quotation|estimate/iu },
  { ko: '청구서|세금\\s?계산서|인보이스|거래\\s?명세서', en: 'invoices?', named: /청구서|계산서|인보이스|명세서|invoice/iu },
  { ko: '영수증', en: 'receipts?', named: /영수증|receipt/iu },
  { ko: '제안서|기획서|기획안', en: 'proposals?', named: /제안|기획|proposal/iu },
  { ko: '보고서|리포트', en: 'reports?', named: /보고서|리포트|report/iu },
  { ko: '이력서', en: 'resumes?|résumés?|CVs?', named: /이력서|resume|résumé|(?<![a-z])cv(?![a-z])/iu },
  { ko: '계획서|일정표', en: null, named: /계획|일정|schedule|plan(?![a-z])/iu },
  { ko: '매뉴얼|설명서', en: 'manuals?|handbooks?', named: /매뉴얼|설명서|manual|handbook/iu },
  { ko: '명단|명부', en: 'rosters?', named: /명단|명부|roster/iu },
  { ko: '발표\\s?자료|슬라이드|피피티|PPT', en: 'slides|slide\\s+deck|presentation', named: /발표\s?자료|슬라이드|slides|deck|presentation/iu, ext: SLIDES },
  { ko: '엑셀(?:\\s?(?:파일|표|시트))?|스프레드\\s?시트', en: 'spreadsheets?|workbooks?|excel\\s+(?:files?|sheets?)', named: /(?!)/, ext: SHEET },
];
const NOUN_KO = new RegExp(KINDS.map((k) => `(${k.ko})`).join('|'), 'giu');
const NOUN_EN = new RegExp(`(?<![\\w-])(?:${KINDS.map((k) => `(${k.en ?? '(?!)'})`).join('|')})(?![\\w(]|-\\w)`, 'giu');

// What makes the noun part of another thing (`계약서 양식`, `invoice parser`).
const OTHER_KO = /^\s?(?:(?:[가-힣]+\s){0,2}(?:함수|기능|화면|페이지|버튼|메뉴|클래스|모듈|앱|API|시스템|서비스|파서|팁|요령|방법)|양식|서식|템플릿|틀(?![가-힣])|샘플|예시|쓰는|쓸\s|작성\s?(?:법|방법|요령)|화면|페이지|버튼|메뉴|기능|함수|클래스|모듈|테이블|API|앱|생성|파서|관리|시스템|뷰어|도구|서비스)/iu;
const OTHER_EN = /^\s+(?:templates?|formats?|pages?|functions?|classe?s?|parsers?|components?|screens?|buttons?|apis?|endpoints?|modules?|status|tables?|types?|interfaces?|schemas?|generators?|views?|forms?|services?|tests?|errors?|fields?|models?|records?|builder|writer|number|ids?|code)\b/iu;
const DEFINED_KO = /^(?:이?란|[이가은는]|와|과|이?랑)?\s*(?:뭐|무엇|무슨|어떤\s*(?:것|문서))/u;
// What is said of a document still to be written.
const DUE_EN = /^\s+(?:should|must|shall|will|needs?\s+to|has\s+to|have\s+to)\b/iu;
// What may follow the noun where it stands for the document itself: a particle, a number of them, or what is done
// with it. Another noun (`보고서 검사`) makes it a name of something else.
const PARTICLE_KO = /^들?(이?랑|하고|(?:에서|에|으?로)[는도만]?|대로|처럼|까지|부터|만|도|와|과|의|[을를은는이가])?(?=$|[\s.,!?)’”"'])/u;
const DONE_KO = /^(?:$|[.,!?)’”"']|중(?![가-힣]{2})|(?:모두|모든|전부|다|둘|셋|좀|다시|같이|(?:두|세|네|한|[2-9])\s?(?:개|장|건|부|곳|통))(?=[을를은는이가도의만]?(?![가-힣]))|내용|금액|합계|날짜|항목|조항|숫자|보고(?!서)|보면|봐|읽|참고|참조|확인|검토|비교|대조|반영|요약|정리|분석|바탕|근거|기준|토대|따라|찾|훑|살펴|번역|열어|고쳐)/u;
const itself = (after) => { const m = PARTICLE_KO.exec(after); return Boolean(m && (m[1] || DONE_KO.test(after.trimStart()))); };
// Only as the object of the sentence can it be what is to be written (`계약서랑 같은 조건으로 메일 써 줘`).
// Spoken of as a thing that is there (`이력서에 적힌 경력`), whatever is to be done with it.
const spokenOf = (after) => /^(?:에|의|이?랑|와|과|대로|처럼|으?로|[을를]|$)/u.test(PARTICLE_KO.exec(after)?.[1] ?? '');
const toWrite = (after) => /^(?:[을를은는도]|)$/u.test(PARTICLE_KO.exec(after)?.[1] ?? '') && MAKES_KO.test(after);
// Advice on such documents in general (`계약서 검토할 때 뭘 먼저 봐야 해?`).
const ADVICE_KO = /^[을를]?\s*[가-힣]{0,6}[할쓸을볼릴낼]\s?때(?![가-힣])/u;
// A document that does not exist yet.
const MAKES_KO = /^[을를은는도]?\s*(?:(?:하나\s*)?(?:줘|주세요|내\s?줘|부탁)|(?:(?!보고(?!서)|읽|참고|참조|확인|검토|비교|대조|반영|요약|바탕|근거|기준|토대|따라|이용|활용|풀어|고쳐|이어|내용|바꿔|줄여|옮겨|다시)[^.!?\n]){0,24}?(?:써|쓰[자고면는]|쓸|작성|만들|생성해|초안))/u;
const TO_COME_KO = /(?:다음|새|새로운|내일|앞으로\s*쓸)\s*(?:번\s*)?(?:[가-힣]+\s)?$/u;
const MAKES_EN = /\b(?:write|draft|create|make|prepare|add|generate|build|produce|design|compose)\s+(?:me\s+|us\s+)?(?:(?!(?:from|based|using|with|for|on|of|to|about|in|out|after|and|then|that)\b)[\w'’]+\s+){0,4}$/iu;
const READS_KO = /보고(?!서)|보면|봐|본\s|볼\s|읽|참고|참조|확인|검토|비교|대조|반영|요약|정리|분석|바탕|근거|기준|토대|따라|대로|맞춰|이어|뽑|찾|훑|살펴|번역|열어|내용|합계|이용|활용|고쳐|고칠|같은|처럼|맞게|알려|보여|말해|얼마|언제|골라|옮겨|풀어|줄여/u;
const READS_EN = /\b(?:look|read|check|review|compar\w+|summar\w+|us(?:e|ing)|based|according|go\s+through|open|see|refer|from|consult|cross-check|analy[sz]e|extract|pull|consistent|against|match\w*|update|edit|revise|rewrite|shorten|translate|proofread|convert|merge|put)\b/iu;
// The word nearest before an English noun that says which one is meant.
const DEFINITE = /^(?:the|this|that|these|those|our|my|their|his|her|your|both|two|three|2|3|attached|enclosed|last|latest|previous|recent|all)$|['’]s$/iu;
const INDEFINITE = /^(?:an?|any|some|each|every|another|no|next|tomorrow['’]?s?)$/iu;
const GIVEN = /첨부|보낸|보내\s?준|받은|올린|올려\s?둔|공유한|\b(?:attached|enclosed|shared|sent|uploaded)\b/iu;
const ALL = /모두|모든|전부|(?<![가-힣])다(?=\s)|\ball\b/iu;
const COUNT = [[2, /(?<![가-힣\d])(?:두|둘|양쪽|2)\s?(?:개|장|건|부|곳|통|가지|다)?(?=[을를은는이가도의만]?(?![가-힣\d]))|\b(?:two|both|2)(?=\s)/iu], [3, /(?<![가-힣\d])(?:세|셋|3)\s?(?:개|장|건|부|곳|통|가지)?(?=[을를은는이가도의만]?(?![가-힣\d]))|\b(?:three|3)(?=\s)/iu]];

const MONTHS = ['jan(?:uary)?', 'feb(?:ruary)?', 'mar(?:ch)?', 'apr(?:il)?', "may(?=\\s+\\d|['’]s)", 'june?', 'july?', 'aug(?:ust)?', 'sep(?:t(?:ember)?)?', 'oct(?:ober)?', 'nov(?:ember)?', 'dec(?:ember)?'];
const MONTH_EN = new RegExp(`\\b(?:${MONTHS.map((m) => `(${m})`).join('|')})(?:['’]s)?\\b(?:\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b)?(?:,?\\s+(\\d{4}))?`, 'giu');
const span = (y, m, d) => (d ? [Date.UTC(y, m, d), Date.UTC(y, m, d + 1)] : [Date.UTC(y, m, 1), Date.UTC(y, m + 1, 1)]);

// When the document is said to be from: `{ ranges }`, `{ nth }` counted from the newest, or null.
// Days are kept as UTC midnights of the day on this machine's calendar.
function timeOf(text, today) {
  const now = new Date(today), y = now.getUTCFullYear(), mo = now.getUTCMonth(), d = now.getUTCDate();
  const monday = today - ((now.getUTCDay() + 6) % 7) * DAY;
  const range = (from, to) => ({ ranges: [[from, to]] });
  const year = /(\d{4})\s?년/u.exec(text)?.[1] ?? (/작년|지난해|\blast\s+year/iu.test(text) ? y - 1 : /올해|\bthis\s+year/iu.test(text) ? y : null);
  // `12월이나 1월`: each of them.
  const months = [...text.matchAll(/(?<!\d)(1[0-2]|[1-9])\s?월(?:\s?(3[01]|[12]\d|[1-9])\s?일)?/gu)].map((m) => [m[1] - 1, m[2]]);
  if (!months.length) for (const m of text.matchAll(MONTH_EN)) months.push([MONTHS.findIndex((_, i) => m[i + 1]), m[13], m[14]]);
  if (months.length) {
    return { ranges: months.map(([month, day, named]) => {
      const told = year ?? named, d = Number(day) || null;
      return span(told ? Number(told) : span(y, month, d)[0] > today ? y - 1 : y, month, d);
    }) };
  }
  if (year) return range(Date.UTC(year, 0, 1), Date.UTC(Number(year) + 1, 0, 1));
  if (/(?:지난|저번)\s?달|\blast\s+month/iu.test(text)) return range(...span(y, mo - 1));
  if (/이번\s?달|\bthis\s+month/iu.test(text)) return range(...span(y, mo));
  if (/(?:지난|저번)\s?주(?![가-힣])|\blast\s+week/iu.test(text)) return range(monday - 7 * DAY, monday);
  if (/이번\s?주(?![가-힣])|\bthis\s+week/iu.test(text)) return range(monday, monday + 7 * DAY);
  if (/어제|\byesterday/iu.test(text)) return range(Date.UTC(y, mo, d - 1), today);
  if (/(?<![가-힣])오늘|\btoday/iu.test(text)) return range(today, today + DAY);
  if (/지지난|저저번|전전/u.test(text)) return { nth: 1 };
  if (/지난|저번|직전|이전|최근|마지막|최신|\b(?:last|latest|previous|recent)\b/iu.test(text)) return { nth: 0 };
  return null;
}

// The references of a request, in order.
export function references(request, today) {
  const text = String(request).normalize('NFC').replace(/<\/?[A-Z_]+>/g, ' ').replace(/```[\s\S]*?(?:```|$)/g, ' ')
    // A file that is named needs no guess, whatever its name says.
    .replace(/[`'"“‘]?[\p{L}\p{N}_()~./\\-]+\.[A-Za-z][A-Za-z0-9]{1,5}(?![A-Za-z0-9])/gu, (m) => ' '.repeat(m.length));
  const found = [];
  for (const sentence of text.split(/(?<=[.!?。])\s+|\n+/u)) {
    const korean = [...sentence.matchAll(NOUN_KO)], english = [...sentence.matchAll(NOUN_EN)];
    const nouns = [...korean.map((m) => ({ m, ko: true })), ...english.map((m) => ({ m, ko: false }))].sort((a, b) => a.m.index - b.m.index);
    for (const [i, { m, ko }] of nouns.entries()) {
      const end = m.index + m[0].length, kind = KINDS[m.slice(1).findIndex(Boolean)];
      const prior = i ? nouns[i - 1].m.index + nouns[i - 1].m[0].length : 0;
      const before = sentence.slice(prior, m.index), after = sentence.slice(end), own = nouns[i + 1] && nouns[i + 1].m.index - end < 30 ? '' : after;
      const near = ko ? before.slice(-24) : before.split(/\s+/).slice(-7).join(' ');
      let plain, loose = true, which = before;
      if (ko) {
        if (!PARTICLE_KO.test(after) || OTHER_KO.test(after) || DEFINED_KO.test(after) || ADVICE_KO.test(after) || toWrite(after) || TO_COME_KO.test(before)) continue;
        plain = itself(after) && READS_KO.test(after.slice(0, 40));
        // `회의록 중 제일 최근 것`: what follows says which.
        which = `${before.slice(-24)} ${/^(?:\s?\S{1,2}\s?개)?\s?중에?서?\s[^.!?\n]{1,16}?\s?[것거]/u.exec(after)?.[0] ?? ''}`;
        loose = spokenOf(after);
      } else {
        if (OTHER_EN.test(after) || DUE_EN.test(after) || MAKES_EN.test(sentence.slice(0, m.index))) continue;
        const words = before.trim().split(/\s+/).slice(-5).reverse(), at = words.findIndex((w) => DEFINITE.test(w) || INDEFINITE.test(w) || w.search(MONTH_EN) >= 0);
        if (at < 0 || INDEFINITE.test(words[at])) continue;
        plain = READS_EN.test(sentence) || /\?\s*$/.test(sentence);
        which = `${words.slice().reverse().join(' ')} ${m[0]} ${/^\s+(?:from|of|in|dated)\s+[^,.;]{1,24}/iu.exec(own)?.[0] ?? ''}`;
      }
      const time = timeOf(which, today), strong = Boolean(time) || GIVEN.test(ko ? near : `${near} ${own.slice(0, 32)}`);
      if (!plain && !strong && !loose) continue;
      const counted = `${near.slice(-12)} ${ko ? /^[을를은는도의]?\s?\S{1,2}\s?\S{0,2}/u.exec(after)?.[0] ?? '' : ''}`;
      found.push({ kind, sentence, time, strong, plain, loose: !plain && !strong, all: ALL.test(`${near} ${after.slice(0, 12)}`), count: COUNT.find(([, re]) => re.test(counted))?.[0] ?? null,
        label: labelOf(which, m[0], ko), topic: topicOf(before, ko), before, first: /(?<![가-힣])첫(?:\s?번째)?(?=\s)|\bfirst\b/iu.test(near) });
    }
  }
  return found;
}

// How the line names it: the noun with the words that say when or which.
function labelOf(which, noun, ko) {
  if (!ko) return which.trim().replace(/^.*?\b(?=(?:the|this|that|our|my|their|both|two|three|attached|last|latest|previous)\b)/iu, '').replace(/\s+/g, ' ').slice(0, 60);
  const words = /((?:(?:지난|저번|직전|이전|최근|마지막|최신|이번|작년|올해|어제|오늘|그|두|세|첨부한|받은|보낸|\d{1,4}[년월일])\S{0,2}\s?){0,3})$/u.exec(which)?.[1] ?? '';
  return `${words}${noun}`.replace(/\s+/g, ' ').trim();
}

// A word right before the noun that tells one from another (`용역 계약서`), not one that ends a phrase.
function topicOf(before, ko) {
  const word = before.trim().split(/\s+/).at(-1) ?? '';
  if (word.length < 2 || /\d/.test(word) || timeOf(word, Date.UTC(2000, 5, 15)) || GIVEN.test(word)) return null;
  if (ko) return /^[가-힣A-Za-z]+$/u.test(word) && !/(?:[은는을를이가의에도로와과랑고서한된던줘번달주]|이번|우리|모든|각각)$/u.test(word) ? word : null;
  return DEFINITE.test(word) || /^(?:and|or|with|of|to|most|signed|final)$/iu.test(word) ? null : word;
}

const clock = (ms) => { const at = new Date(ms); return Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()); };
const real = (y, m, d) => { const at = new Date(Date.UTC(y, m - 1, d)); return m >= 1 && m <= 12 && at.getUTCDate() === d && y > 1989 && y < 2100; };

// The day or month a name or a title speaks of, as [from, to), or null.
function dated(text, today) {
  const s = text.normalize('NFC');
  for (const m of s.matchAll(/(?<!\d)(\d{4})(?:[-._/]|년\s?)?(\d{2}|(?<=\D)\d)(?:[-._/]|월\s?)?(\d{2}|(?<=\D)\d)(?!\d)/gu)) if (real(+m[1], +m[2], +m[3])) return span(+m[1], m[2] - 1, +m[3]);
  const month = /(?<!\d)((?:19|20)\d{2})(?:[-._/]|년\s?)(\d{1,2})(?!\d)/u.exec(s);
  if (month && real(+month[1], +month[2], 1)) return span(+month[1], month[2] - 1);
  const short = /(?<!\d)(\d{2})(\d{2})(\d{2})(?!\d)/u.exec(s);
  if (short && real(2000 + +short[1], +short[2], +short[3])) return span(2000 + +short[1], short[2] - 1, +short[3]);
  // Without a year: the last such day that has come.
  const day = /(?<!\d)(0[1-9]|1[0-2])([0-3]\d)(?!\d)/u.exec(s) ?? /(?<!\d)(\d{1,2})월\s?(\d{1,2})일/u.exec(s), y = new Date(today).getUTCFullYear();
  if (day && real(y, +day[1], +day[2])) return span(span(y, day[1] - 1, +day[2])[0] > today + DAY ? y - 1 : y, day[1] - 1, +day[2]);
  return null;
}

// Every document below the workspace; `whole` is false where the walk was cut short.
function documents(workspace, kept, late) {
  const files = [], stack = [['', 0]];
  let seen = 0, whole = true;
  while (stack.length) {
    const [dir, depth] = stack.pop();
    let entries;
    try { entries = readdirSync(join(workspace, dir), { withFileTypes: true }); } catch { whole = false; continue; }
    for (const e of entries) {
      if ((seen += 1) > ENTRIES_MAX || late()) return { files, whole: false };
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP_DIR.test(e.name)) { if (depth < DEPTH_MAX) stack.push([rel, depth + 1]); else whole = false; } }
      else if (e.isFile() && !e.name.startsWith('.') && !e.name.startsWith('~$') && DOCUMENT.test(e.name) && kept(rel)) files.push(rel);
    }
  }
  return { files: files.sort(), whole };
}

function headOf(path) {
  let fd;
  try {
    fd = openSync(path, 'r');
    const data = Buffer.alloc(HEAD_BYTES);
    return data.toString('utf8', 0, readSync(fd, data, 0, HEAD_BYTES, 0)).normalize('NFC');
  } catch { return ''; } finally { if (fd !== undefined) closeSync(fd); }
}

// `{ line, wanted }` for a request, or null where there is nothing to say. `wanted`: what clearly fits and is
// expected to be read, `[{ label, paths }]`. `kept(rel)` is false for a file that is not to be spoken of;
// `first` is false once the conversation has gone on: what is not found may then have been said in it.
export function askedDocuments(request, workspace, { now = Date.now(), deadline = Infinity, kept = () => true, first = true } = {}) {
  if (!request || !workspace || workspace === homedir() || dirname(workspace) === workspace) return null;
  const today = clock(now), pasted = request.length > 2000;
  const asked = references(pasted ? request.slice(0, 1000) : request, today);
  if (!asked.length) return null;
  const late = () => Date.now() > deadline;
  const { files, whole } = documents(workspace, kept, late);
  const heads = new Map();
  const head = (rel) => { if (!heads.has(rel)) heads.set(rel, TITLED.test(rel) && heads.size < TITLES_MAX && !late() ? headOf(join(workspace, rel)) : ''); return heads.get(rel); };
  const titleOf = (rel) => head(rel).split('\n').find((l) => l.trim())?.slice(0, 80) ?? '';
  const when = (rel) => {
    const named = dated(basename(rel), today) ?? dated(dirname(rel), today) ?? dated(head(rel), today);
    if (named) return { span: named, told: true };
    try { const at = clock(statSync(join(workspace, rel)).mtimeMs); return { span: [at, at + DAY], told: false }; } catch { return null; }
  };
  const parts = [], wanted = [], said = new Set();
  for (const ask of asked) {
    const found = pick(ask, files, { today, titleOf, when });
    const key = `${found.state}|${found.paths}|${found.state === 'none' ? ask.label : ''}`;
    if (said.has(key)) continue;
    said.add(key);
    if (found.state === 'none') { if (ask.strong && whole && first && !pasted && !late()) parts.push({ ask, ...found }); continue; }
    // Nothing says that it is to be read: only the one file that fits is worth a line.
    if (ask.loose && found.state !== 'pick') continue;
    if (found.paths.length > LIST_MAX || found.paths.some((p) => hasInjection(p))) continue;
    parts.push({ ask, ...found });
    if (found.state === 'pick' && found.sure && whole && ask.plain) wanted.push({ label: ask.label, paths: found.paths });
  }
  return parts.length ? { line: lineOf(parts, /\p{Script=Hangul}/u.test(request)), wanted } : null;
}

function pick(ask, files, { today, titleOf, when }) {
  const { kind, time, count } = ask;
  const byName = files.filter((f) => kind.named.test(basename(f).normalize('NFC')) || kind.ext?.test(f));
  const byFolder = byName.length ? byName : files.filter((f) => dirname(f).normalize('NFC').split('/').some((d) => kind.named.test(d)));
  let all = byFolder.length ? byFolder : files.filter((f) => kind.named.test(titleOf(f)));
  if (!all.length) return { state: 'none', paths: [] };
  // What the request says of one of them and not of the others (`누리테크 견적서`).
  const hitsIn = (words) => new Map(all.map((f) => [f, ownWords(f, kind).filter((w) => words.toLowerCase().includes(w)).length]));
  let hits = hitsIn(ask.before), best = Math.max(...hits.values());
  if (!best) { hits = hitsIn(ask.sentence); best = Math.max(...hits.values()); }
  if (best) all = all.filter((f) => hits.get(f) === best);
  // A kind alone (`the contract ABI`, `look at the report`) may be anything: a word of the name or a time has to speak for the file.
  let told = true, sure = Boolean(best) || Boolean(time) && !ask.topic;
  if (time) {
    let at = all.map((path) => ({ path, when: when(path) })).filter((c) => c.when);
    if (time.ranges) {
      at = at.filter((c) => time.ranges.some(([from, to]) => c.when.span[0] < to && c.when.span[1] > from));
      if (!at.length) return { state: 'none', paths: [] };
      if (ask.first) { const oldest = Math.min(...at.map((c) => c.when.span[0])); at = at.filter((c) => c.when.span[0] === oldest); }
    } else {
      at = at.filter((c) => c.when.span[0] <= today + DAY).sort((a, b) => b.when.span[0] - a.when.span[0]);
      const days = [...new Set(at.map((c) => c.when.span[0]))], day = days[time.nth];
      if (day === undefined) return { state: 'none', paths: [] };
      at = count ? at.slice(0, count) : at.filter((c) => c.when.span[0] === day);
    }
    told = at.every((c) => c.when.told);
    all = at.map((c) => c.path).sort();
  }
  const fits = all.length === 1 && (!(count > 1) || Boolean(best || time?.ranges)) || all.length === count || ask.all && all.length <= LIST_MAX;
  return { state: fits ? 'pick' : 'ask', paths: all, sure: sure && told, told };
}

// The words of a file's name that are not the kind's own, nor a date.
function ownWords(file, kind) {
  const stem = basename(file).normalize('NFC').toLowerCase().replace(/\.[^.]+$/, '').replace(/계약서|견적서|회의록|보고서|제안서|청구서|영수증|이력서/gu, ' ');
  return stem.split(/[^\p{L}]+/u).filter((w) => w.length >= (/^[a-z]+$/.test(w) ? 3 : 2) && !(kind.named.test(w) && w.length < 10));
}

function lineOf(parts, korean) {
  const names = (paths) => `${paths.slice(0, SHOWN).map((p) => `\`${oneLine(p.replaceAll('`', "'"), NAME_BYTES)}\``).join(', ')}${paths.length > SHOWN ? korean ? ` 외 ${paths.length - SHOWN}개` : ` and ${paths.length - SHOWN} more` : ''}`;
  const one = ({ ask, state, paths, told }) => {
    const label = oneLine(ask.label.replaceAll('`', ''), 80);
    if (state === 'none') return korean ? `‘${label}’: 이 폴더에 맞는 파일이 없다. 대화에 붙인 글도 없으면 지어내지 말고 어느 파일인지 묻는다` : `"${label}": no such file in this folder. If it is not in the chat either, ask which file is meant; do not make it up`;
    if (state === 'ask' && paths.length === 1) return korean ? `‘${label}’: 찾은 것은 ${names(paths)} 하나뿐이다. 나머지는 어느 파일인지 묻는다` : `"${label}": only ${names(paths)} was found. Ask which file the other is`;
    if (state === 'ask') return korean ? `‘${label}’: ${names(paths)} 가운데 어느 것인지 알 수 없다. 묻거나, 어느 것을 썼는지 답에 적는다` : `"${label}": could be any of ${names(paths)}. Ask, or say in the answer which one was used`;
    return `${korean ? `‘${label}’` : `"${label}"`}: ${names(paths)}${told ? '' : korean ? ' (고친 날짜로 고름)' : ' (by modification time)'}`;
  };
  const found = parts.some((p) => p.state === 'pick');
  return oneLine(`${korean ? '라젤: 부탁에 나온 문서를 이 폴더에서 찾아봤다.' : 'Lazyel looked in this folder for the documents the request speaks of.'} ${parts.map(one).join('; ')}.${found ? korean ? ' 열어 보고 맞는지 확인한다.' : ' Open it and see that it is the right one.' : ''}`, LINE_BYTES);
}
