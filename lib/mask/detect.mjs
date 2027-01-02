// Personal data and secrets in a text, as spans. General shapes, check digits and the words that stand beside
// a number; nothing leaves this file but positions and kinds. What a shape alone cannot tell (an account
// number, a passport number) needs its label on the line or in the column's heading.
import { redactSecrets } from '../guards/redact.mjs';
import { REGION_BEFORE } from './regions.mjs';

// What stands in a token, and what a person is told was found.
export const KIND_NAMES = Object.freeze({
  주민: '주민등록번호', 외국인: '외국인등록번호', 전화: '전화번호', 카드: '카드번호', 계좌: '계좌번호', 이메일: '이메일',
  차량: '차량번호', 주소: '주소', 여권: '여권번호', 비밀: '비밀값', 지정: '지정한 낱말',
});

const LABELS = [
  ['rrn', '주민(?:등록)?\\s?번호|주민(?=[\\s:|]{0,3}(?:\\d|$))|\\bssn\\b|외국인\\s?(?:등록)?\\s?번호|(?:resident|alien)[_ ](?:registration|reg)(?:[_ ]?(?:no|number|num))?|\\brrn\\b|\\bjumin\\w{0,6}'],
  ['neg', '주문|오더|\\border|로트|\\blot|송장|invoice|접수|시리얼|serial|\\bs/n|버전|version|(?:거래|승인|사원|제품|추적|문서|관리|등기|일련|상품|품목|청구|예약|계약|견적|회원|고객|학생|수험)\\s?번호|사번|학번|견적|공고|고시|사업자|법인|모델|model|품번|바코드|barcode|\\bean|isbn|\\bsku|timestamp|\\bts\\b|시각|일시|created|updated|expires|hash|해시|commit|build|빌드|tracking|금액|잔액|합계|총액|가격|매출|단가|수량|amount|price|total|balance|qty|_id\\b|\\bid\\b|uuid|\\bseq|\\bport\\b'],
  ['account', '계좌(?:\\s?번호)?|예금주|통장|bank[_ ]?account\\w{0,3}|account[_ ]?(?:no|number|num)\\b|\\biban\\b|(?:국민|신한|우리|하나|기업|제일|씨티|카카오|케이|토스|산업|부산|대구|광주|전북|경남|제주|아이엠)\\s?(?:은행|뱅크)|카뱅|케뱅|토뱅|(?<![가-힣])(?:국민|신한|우리|하나|기업|KB|NH|IBK|SC)(?=\\s?(?:$|\\d{2,6}-\\d))|농협|수협|우체국|새마을|신협|은행|\\bbank\\b'],
  ['passport', '여권(?:\\s?번호)?|passport'],
  ['plate', '차량(?:\\s?번호)?|번호판|차번호?|차\\s번호|자동차|주차|plate'],
  ['phone', '전화|휴대폰|핸드폰|연락처|휴대전화|mobile|phone|\\btel\\b|\\bhp\\b|팩스|\\bfax\\b'],
  ['card', '카드(?:\\s?번호)?|\\bcard'],
  ['secret', '비밀번호|비번|패스워드|암호(?!화)|password|passwd|passcode|(?<![A-Za-z])pwd?(?![A-Za-z])'],
];
const LABEL = new RegExp(LABELS.map(([name, source]) => `(?<${name}>${source})`).join('|'), 'gi');
const LABEL_ANY = new RegExp(LABELS.map(([, source]) => source).join('|'), 'i');
const has = (name) => { const re = new RegExp(LABELS.find(([n]) => n === name)[1], 'i'); return (text) => re.test(text); };
const HAS = { rrn: has('rrn'), phone: has('phone'), account: has('account'), passport: has('passport'), secret: has('secret') };
const LINE_LOOK = 48;
// Between a label and its own value: marks, brackets and particles, no other word.
const OWN = /^[\s:=#"'`()[\]|.,·-]*(?:등록\s?)?(?:번호|코드|no|number)?(?:은|는|이|가)?[\s:=#"'`()[\].-]*$/i;

function lastLabel(part) {
  let found = null;
  for (const m of part.matchAll(LABEL)) found = { cat: Object.keys(m.groups).find((key) => m.groups[key] !== undefined), end: m.index + m[0].length };
  return found;
}

// Full-width letters, digits and marks, the spaces that do not break, and the other hyphens and dashes where a number may go on.
const WIDE = /[\uff10-\uff19\uff21-\uff3a\uff41-\uff5a\uff20\uff08\uff09\uff0b\uff0d\uff0e\uff1a\u00a0\u202f\u2007\u3000]/g;
const DASH = /(?<=\d\s?)[\u2012-\u2015\u2212\ufe63\u3161](?=\s?\d)|(?<=[A-Za-z\d]\s?)[\u2010\u2011](?=\s?\d)/g;
const ODD = /[\uff08-\uff5a\u2010-\u2015\u2212\ufe63\u3161\u00a0\u202f\u2007\u3000]/;
const plainSigns = (text) => (ODD.test(text) ? text.replace(WIDE, (c) => (c >= '\uff01' ? String.fromCharCode(c.charCodeAt(0) - 0xfee0) : ' ')).replace(DASH, '-') : text);
const digitsOf = (text) => text.replace(/\D/g, '');
const validDate = (yy, mm, dd) => mm >= 1 && mm <= 12 && dd >= 1 && dd <= new Date(Date.UTC(yy, mm, 0)).getUTCDate();

function luhn(d) {
  let sum = 0;
  for (let i = d.length - 1, twice = false; i >= 0; i -= 1, twice = !twice) {
    let n = d.charCodeAt(i) - 48;
    if (twice && (n *= 2) > 9) n -= 9;
    sum += n;
  }
  return sum % 10 === 0;
}

// The check digit of numbers given out before October 2020. Later ones are random behind the seventh digit.
function rrnCheck(d) {
  const sum = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5].reduce((n, w, i) => n + w * Number(d[i]), 0);
  const foreign = d[6] >= '5' && d[6] <= '8';
  return ((foreign ? 13 : 11) - (sum % 11)) % 10 === Number(d[12]);
}

// null, or whether the birth date and the century digit go together for someone alive.
function rrnShape(d, now = new Date()) {
  const s = Number(d[6]), yy = Number(d.slice(0, 2));
  if (s < 1 || s > 8) return null;
  const year = ([1, 2, 5, 6].includes(s) ? 1900 : 2000) + yy, age = now.getFullYear() - year;
  if (!validDate(year, Number(d.slice(2, 4)), Number(d.slice(4, 6))) || age < 0) return null;
  return { foreign: s >= 5, likely: age <= 100 };
}

const RRN = /(?<![A-Za-z0-9.]|[A-Za-z0-9]-)(\d{6})(\s?[-–]\s?|[\s_*])?(\d{7})(?![A-Za-z0-9-]|\.\d)/g;
// Its two halves in two cells of a row, or in two fields of a record.
const RRN_HALVES = /(?<![A-Za-z0-9.]|[A-Za-z0-9]-)(\d{6})("?\s?[|,;\t]\s?"?|"\s?,\s?"[\w가-힣 ]{1,16}"\s?:\s?")(\d{7})(?![A-Za-z0-9-]|\.\d)/g;
// `TEL010-…` has its label glued on.
const MOBILE = /(?:(?<=(?<![A-Za-z])(?:[Tt][Ee][Ll]|[Pp]hone|PHONE|[Mm]obile|MOBILE|[Ff][Aa][Xx]|H\.?P|[Cc]ell))|(?<![A-Za-z0-9.+]|[A-Za-z0-9]-))(?:(?:\+|00)?82[-. ]?(?:\(0\))?|\(?0)1[016789]\)?(\s?[-–]\s?|[. ]?)\d{3,4}(?:\s?[-–]\s?|[. ]?)\d{4}(?![A-Za-z0-9]|-[A-Za-z0-9]|\.\d)/g;
const LANDLINE = /(?:(?<=(?<![A-Za-z])(?:[Tt][Ee][Ll]|[Pp]hone|PHONE|[Ff][Aa][Xx]))|(?<![A-Za-z0-9.+]|[A-Za-z0-9]-))(?:\+82[- ]?|\(?0)(?:2|3[1-3]|4[1-4]|5[1-5]|6[1-4]|70|50[2-8]?)(?:\)[- ]?|\s?[-–]\s?|(\.))\d{3,4}(?:\s?[-–]\s?|\.)\d{4}(?![A-Za-z0-9-]|\.\d|\s?호)/g;
// Beside its label alone: a spreadsheet drops the 0 in front (`1023456789`), and people leave gaps or nothing between the parts.
const LABELLED_PHONE = /(?<![A-Za-z0-9.+]|[A-Za-z0-9]-)(?:1[016789]\d{7,8}|01[016789]([/_·])\d{3,4}\1\d{4}|\(?0(?:2|3[1-3]|4[1-4]|5[1-5]|6[1-4]|70|50[2-8]?)\)? ?\d{3,4} ?\d{4})(?![A-Za-z0-9-]|\.\d)/g;
const CARD = /(?<![A-Za-z0-9.]|[A-Za-z0-9]-)(?:\d{4}( - |  |[-. _])\d{4}\1\d{4}\1\d{4}|\d{4}([- ])\d{6}\2\d{5}|\d{15,16})(?![A-Za-z0-9-]|\.\d)/g;
const LONG_NUMBER = /(?<![A-Za-z0-9.]|[A-Za-z0-9]-)\d(?:-?\d){8,15}(?![A-Za-z0-9-]|\.\d)/g;
// Behind its label alone: `110 234 567890`, and a passport number in small letters or with gaps.
const SPACED_ACCOUNT = /(?<![A-Za-z0-9.]|[A-Za-z0-9]-)\d{2,6}(?: \d{2,7}){2,3}(?![A-Za-z0-9-]|[ .]?\d)/g;
const LOOSE_PASSPORT = /(?<![A-Za-z0-9]|[A-Za-z0-9]-)(?:[A-Za-z]{1,2} ?\d{3,4} ?\d{4}|[A-Za-z]\d{3}[A-Za-z]\d{4})(?![A-Za-z0-9-])/g;
const PASSPORT = /(?<![A-Za-z0-9]|[A-Za-z0-9]-)[A-Z]\d{3}[A-Z0-9]\d{4}(?![A-Za-z0-9-])/g;
const PLATE = /(?<![\d.,-])\d{2,3}(\s?)[가나다라마거너더러머버서어저고노도로모보소오조구누두루무부수우주아바사자하허호배](\s?)\d{4}(?![\d,.]\d|\d|\s*(?:억|만|천|원|년|월|개|명|건|호|회|대|번|권|점|쪽|%|rpm|km|kg|mm|cm|[mgL]\b))/g;
// These letters also count or order things (`12조 3000`, `25도`, `10주`, `제12호`).
const COUNTS = /[조주호도부자수구고로소오사]/;
const PLATE_REGION = /(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)\s?$/;
// A flat by its house: no road and no lot number.
const FLAT = /(?<![가-힣\d])[가-힣][가-힣\d]{0,7}?(?:동|읍|면)\s[가-힣A-Za-z0-9]{1,14}(?:아파트|빌라|타워|오피스텔|맨션|하이츠|자이|래미안|푸르지오)\s?\d{1,4}동(?:\s?\d{1,4}호)?(?![가-힣\d])/g;
const COUNTER = '(?!\\d|\\s*(?:건|개|명|회|%|년|월|원|만|억|천|시간|(?:차|대|일|분|초|배|점|위|등)(?![가-힣])|:\\d|번(?!길|지)))';
const DETAIL = '(?:번길\\s?\\d{1,4}(?:-\\d{1,4})?)?(?:번지)?(?:\\s?,?\\s?\\([가-힣A-Za-z0-9, ]{1,30}\\))?(?:\\s?,?\\s?(?:[가-힣A-Za-z0-9]{1,12}(?:아파트|빌라|빌딩|타워|오피스텔|맨션|하이츠|자이|래미안|푸르지오)\\s?)?(?:지하\\s?)?\\d{1,4}(?:동|층|호)(?![가-힣])(?:\\s?\\d{1,4}(?:동|층|호)(?![가-힣])){0,2})?';
const ROAD = new RegExp(`(?<![가-힣\\d])[가-힣][가-힣\\d]{0,11}?(?:로|길)\\s?(?:\\d{1,4}번?길\\s?)?(?:지하\\s?)?\\d{1,4}(?:-\\d{1,4})?${COUNTER}${DETAIL}`, 'g');
const LOT = new RegExp(`(?<![가-힣\\d])[가-힣][가-힣\\d]{0,7}?(?:동|읍|면|리|가)\\s(?:산\\s?)?\\d{1,4}(?:-\\d{1,4})?${COUNTER}${DETAIL}`, 'g');
const NOT_ROAD = /^(?:.*으로|경로|진로|통로|도로|바로|새로|서로|별도로|따로|홀로|스스로|주로|절대로|그대로|제대로|차례로|차례대로|순서대로|실제로|위로|아래로|뒤로|이대로|예로|결과로|코드로|하나로|다시로|기준으로|평균|갈길)\s?\d/;
const FILE_END = /^(?:png|jpe?g|gif|svg|webp|ico|bmp|pdf|css|s[ac]ss|less|[cm]?[jt]sx?|json|ya?ml|toml|xml|html?|md|txt|csv|py|rb|go|rs|java|kt|swift|php|sh|lock|map|local|localhost|internal|lan|localdomain|invalid)$/i;
const ROLE = /^(?:no-?reply|do-?not-?reply|git|root|user|mailer-daemon|postmaster)$/i;

// A password said in words or in a short label; `password: …` and `비밀번호: …` are for the rules of secrets (guards/redact.mjs).
const PASSWORD = /(?:(비밀번호|비번|패스워드|암호)(은|는|이|가)?|(?<![A-Za-z0-9_-])(pwd?|passcode|password(?=\s+is\s)))(\s{0,3}[:=]\s{0,3}|\s{0,3}(?:is\s)?)([가-힣]{2,12}\d{3,}[!#$%&*+\-./:=?@\\^_~\w]{0,40}|[!#$%&*+\-./:=?@\\^_~\w]{4,64})/gi;
// What stands beside such a word and is none: ways of hashing, sizes, types, and that there is none.
const NO_PASSWORD = /^(?:(?:sha|md|aes|rsa|des|hmac|argon|bcrypt|scrypt|pbkdf|utf|rfc|oauth|tls|ssl|https?|ascii|ntlm|base)[-_]?\d|(?:x?chacha|ed|curve)\d|v?\d+(?:\.\d+)+$|\d+(?:px|r?em|ms|[kmg]b|x\d+|bits?)$|\*{3}|[-:=.]+$|%[({]|\$[({])|^(?:string|text|str|varchar|char|boolean|bool|null|none|undefined|true|false|yes|no|required|optional|expired|active|enabled|disabled|hidden|masked|changed|unset|empty|default|unknown|password|passwd|bcrypt|scrypt|argon|plain|hashed|encrypted|n\/a)$/i;
const DATE = /^\d{2,4}([-./])\d{1,2}(?:\1\d{1,4})?$/;
// How many, how long: no password behind these.
const UNIT = /^\s?(?:자|글자|개|건|명|회|번|년|월|일|시|분|초|차|원|비트|줄|행|종|가지|이상|이하|%|bits?\b|chars?\b)/i;
const mixed = (value) => /[A-Za-z]/.test(value) && /\d/.test(value) && value.length >= 6;
const pathLike = (value) => /[\\/]|^\.|\w\.[a-z]\w{0,4}$/i.test(value);

// A row of two: `| 비밀번호 | abcd1234 |`, `비밀번호,abcd1234`.
const PASSWORD_ROW = new RegExp(`^([ \\t]*\\|?[ \\t]*"?(?:[가-힣A-Za-z]{1,8}[ _-])?(?:${LABELS.find(([name]) => name === 'secret')[1]})"?[ \\t]*([|,;\\t])[ \\t]*"?)([^\\s|,;"]{4,64})(?="?[ \\t]*(?:\\2[ \\t]*)?\\r?$)`, 'gim');
function saidPassword(m, after) {
  const [, korean, particle, short, gap, value] = m, marked = /[:=]/.test(gap);
  if (/^[([]/.test(after) || NO_PASSWORD.test(value) || DATE.test(value) || UNIT.test(after) || pathLike(value)) return false;
  if (/^[가-힣]/.test(value)) return Boolean(korean) && marked;
  if (/^\d+$/.test(value)) return Boolean(korean) && (marked || Boolean(particle) || /^ ?$/.test(gap) && /^\s*(?:[.,)]|$|\n|입니다|이다|이에요|예요)/.test(after)) && value.length <= 12;
  // A name of a field or a variable (`비번 user_1`).
  if (/^[a-z]+(?:_[a-z]+)*_\d+$/i.test(value)) return false;
  return mixed(value) && (korean || gap !== '' && (marked || /^pw$/i.test(short) || /is\s$/i.test(gap)));
}
// A cell below the heading `비밀번호`.
const cellPassword = (value) => value.length >= 4 && value.length <= 64 && !/\s/.test(value) && !NO_PASSWORD.test(value) && !DATE.test(value) && !/^<.*>$/.test(value)
  && (/^[가-힣]/.test(value) ? /\d{3}/.test(value) && !UNIT.test(/\d(\D*)$/.exec(value)[1]) : /^[!-~]+$/.test(value) ? /[^A-Za-z]/.test(value) || value.length >= 6 : !UNIT.test(value.replace(/^\d+/, '')) && /^[!-~]{4}/.test(value));

// The heading of a column, for a value in a table: `계좌번호` stands once at the top. Values are asked in
// the order of the text, so each line is looked at once for each form of table.
function columns(text, first) {
  const states = new Map();
  const DELIMS = ['\t', '|', ',', ';', '  '];
  // A line with an open quote is cut out of something else (JSON): its quotes say nothing of cells.
  const quotes = (line) => line.includes('"') && line.split('"').length % 2 === 1;
  const count = (line, d, marks = quotes(line)) => {
    if (d === '  ') return line.trim().split(/\s{2,}/).length - 1;
    let n = 0, quoted = false;
    if (!marks) { for (let i = line.indexOf(d); i !== -1; i = line.indexOf(d, i + 1)) n += 1; return n; }
    for (const c of line) { if (c === '"') quoted = !quoted; else if (c === d && !quoted) n += 1; }
    return n;
  };
  const cells = (line, d) => {
    if (d === '  ') return line.trim().split(/\s{2,}/);
    if (!quotes(line)) return line.split(d);
    const out = []; let quoted = false, from = 0;
    for (let i = 0; i < line.length; i += 1) { if (line[i] === '"') quoted = !quoted; else if (line[i] === d && !quoted) { out.push(line.slice(from, i)); from = i + 1; } }
    return [...out, line.slice(from)];
  };
  const heading = (line, d, n) => {
    if (line.length > 2000 || !line.includes(d) || /\d{4}/.test(line) || !LABEL_ANY.test(line)) return null;
    const parts = cells(line, d);
    // Names in a program, one behind another, are no heading of passwords.
    const plain = !/[(){}=<>'`\\:]/.test(line) && (d === '|' || parts.every((cell) => cell.trim()));
    return parts.length - 1 === n || (d === '  ' && parts.length === n) ? parts.map((cell) => {
      const last = lastLabel(cell);
      // `비밀번호 변경일` is a day, `password hint` a sentence.
      return last?.cat === 'secret' && (plain === false || /[^\s"`)\]*]/.test(cell.slice(last.end))) ? null : last?.cat ?? null;
    }) : null;
  };
  // The whole cell a place stands in, between two marks `d`.
  const cellAt = (line, d, at) => {
    let from = 0;
    for (const cell of cells(line, d)) { if (at <= from + cell.length) { const inner = /^\s*"?\s*/.exec(cell)[0].length, end = cell.replace(/\s*"?\s*$/, '').length; return inner < end ? [from + inner, from + end] : null; } from += cell.length + d.length; }
    return null;
  };
  const columnOf = (lineStart, lineEnd, at) => {
    if (lineEnd - lineStart > 4000) return undefined;
    const line = text.slice(lineStart, lineEnd);
    for (const d of DELIMS) {
      if (!line.includes(d)) continue;
      const n = count(line, d);
      if (!n) continue;
      const key = d + n;
      if (!states.has(key)) {
        if (states.size >= 12) continue;
        states.set(key, { at: 0, head: first ? heading(first, d, n) : null });
      }
      const state = states.get(key);
      while (state.at < lineStart) {
        let end = text.indexOf('\n', state.at);
        if (end < 0) end = text.length;
        const row = text.slice(state.at, end).replace(/\r$/, ''), named = heading(row, d, n);
        // A table of passwords ends with its last row.
        state.head = named ?? (state.head?.includes('secret') && (!row.includes(d) || count(row, d) !== n) ? state.head.map((cat) => (cat === 'secret' ? null : cat)) : state.head);
        state.at = end + 1;
      }
      if (!state.head) continue;
      const before = count(line.slice(0, at - lineStart) + (d === '  ' ? '.' : ''), d, quotes(line));
      // Columns set by spaces are counted from the right: a row may begin with a number its heading lacks.
      columnOf.by = d;
      return d === '  ' ? state.head[state.head.length - 1 - (n - before)] : state.head[before];
    }
    return undefined;
  };
  columnOf.cell = (lineStart, lineEnd, at) => {
    const found = columnOf.by === '  ' ? null : cellAt(text.slice(lineStart, lineEnd), columnOf.by, at - lineStart);
    return found && found.map((place) => place + lineStart);
  };
  return columnOf;
}

function emails(text, add) {
  for (const { index: at, 0: mark } of text.matchAll(/@|%40|\\u0040/g)) {
    const local = /[A-Za-z0-9](?:[A-Za-z0-9._%+-]*[A-Za-z0-9_])?$/.exec(text.slice(Math.max(0, at - 64), at));
    const domain = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,40}[A-Za-z0-9])?\.){1,4}([A-Za-z]{2,12})(?![A-Za-z0-9]|\.[A-Za-z0-9]|:[A-Za-z_])/.exec(text.slice(at + mark.length, at + 200));
    if (!local || !domain || FILE_END.test(domain[1]) || ROLE.test(local[0])) continue;
    const from = at - local[0].length;
    // `https://token@host.com` is an address of the web, `a@b@1.2` a package.
    if (/(?:\/|@)$/.test(text.slice(Math.max(0, from - 1), from))) continue;
    add('이메일', from, at + mark.length + domain[0].length);
  }
}

const escape = (word) => word.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
export function wordPattern(words) {
  const forms = new Map();
  for (const { kind, word } of words) for (const form of new Set([word.normalize('NFC'), word.normalize('NFD')])) forms.set(form.toLowerCase(), { kind, form });
  const list = [...forms.values()].sort((a, b) => b.form.length - a.form.length);
  if (!list.length) return null;
  const source = list.map(({ form }) => {
    // A short Korean word inside a longer one is another word; what follows it is a particle.
    const left = /^[A-Za-z0-9_]/.test(form) ? '(?<![A-Za-z0-9_])' : form.normalize('NFC').length <= 2 ? '(?<![가-힣])' : '';
    return `${left}${escape(form)}${/[A-Za-z0-9_]$/.test(form) ? '(?![A-Za-z0-9_])' : ''}`;
  }).join('|');
  return { re: new RegExp(source, 'giu'), kindOf: (hit) => forms.get(hit.toLowerCase())?.kind ?? '지정' };
}

// Where the first table with a heading `비밀번호` begins, or -1.
const SECRET = new RegExp(LABELS.find(([name]) => name === 'secret')[1], 'gi');
function passwordHeads(text) {
  for (const { index } of text.matchAll(SECRET)) {
    const from = text.lastIndexOf('\n', index) + 1, end = text.indexOf('\n', index);
    if (end < 0) return -1;
    if (end - from <= 2000 && /[,;|\t]/.test(text.slice(from, end))) return from;
  }
  return -1;
}

// One spelling for what is the same thing: `010-1234-5678`, `+82 10 1234 5678` and `01012345678`.
export const lastDigits = (value, n) => digitsOf(plainSigns(value)).slice(-n);

export function sameAs(kind, written) {
  const value = kind === '비밀' ? written : plainSigns(written);
  if (kind === '전화') return digitsOf(value.replace(/^\(?\+?82[-. ]?(?:\(0\))?/, '0'));
  if (['주민', '외국인', '카드', '계좌'].includes(kind)) return digitsOf(value);
  if (kind === '이메일') return value.toLowerCase().replace(/%40|\\u0040/, '@');
  if (kind === '차량') return value.replace(/\s/g, '');
  if (kind === '여권') return value.replace(/\s/g, '').toLowerCase();
  if (kind === '주소') return value.replace(/[\s,]+/g, ' ');
  return kind === '비밀' ? value : value.normalize('NFC').toLowerCase();
}

// Spans in order, none over another: `{ kind, at, end }`. `header`: the first line of the table a part was cut from.
// `known`: what this conversation already has a token for, found again without its label.
export function findPersonal(given, { words = null, header = '', known = null } = {}) {
  const found = [];
  const add = (kind, at, end) => found.push({ kind, at, end });
  if (words) for (const m of given.matchAll(words.re)) add(words.kindOf(m[0]), m.index, m.index + m[0].length);
  // A text inside JSON or code has its line ends spelled out: `\\n010-…` is a number at the head of a line.
  const signs = plainSigns(given), text = signs.includes('\\') ? signs.replace(/\\([nrt])/g, (_, c) => (c === 'n' ? ' \n' : c === 't' ? ' \t' : '  ')) : signs;
  if (/@|%40|\\u0040/.test(text)) emails(text, add);

  const asked = [];
  // `fits`: what the value alone shows, before anything around it is read. `needs`: no answer without a label of that kind.
  const ask = (re, judge, { fits = null, needs = null } = {}) => { for (const m of text.matchAll(re)) if (!fits || fits(m)) asked.push({ m, at: m.index, end: m.index + m[0].length, judge, needs }); };
  const numbers = /\d{4}/.test(text);
  if (numbers) {
    ask(RRN, ({ m }, label) => {
      const d = m[1] + m[3], shape = rrnShape(d), good = rrnCheck(d), kind = shape.foreign ? '외국인' : '주민';
      if (label.cat === 'rrn') return kind;
      if (label.own === 'neg') return null;
      return m[2] === undefined ? null : m[2].trim() ? (good || shape.likely) && kind : good && kind;
    }, { fits: (m) => rrnShape(m[1] + m[3]) });
    ask(RRN_HALVES, ({ m, at, end }, label) => {
      if (label.cat !== 'rrn') return null;
      const kind = rrnShape(m[1] + m[3]).foreign ? '외국인' : '주민';
      return [{ kind, at, end: at + 6 }, { kind, at: end - 7, end }];
    }, { fits: (m) => rrnShape(m[1] + m[3]), needs: 'rrn' });
    ask(MOBILE, ({ m }, label) => {
      if (label.own === 'neg') return null;
      // Eleven digits in a row are a mobile number when its middle part is one that is given out.
      return m[1] || m[0].includes(')') || label.cat === 'phone' || /^\+|[2-9]\d{7}$/.test(m[0]) ? '전화' : null;
    });
    ask(LANDLINE, ({ m }, label) => (label.own === 'neg' || m[1] && label.cat !== 'phone' ? null : '전화'));
    if (HAS.phone(text) || HAS.phone(header)) ask(LABELLED_PHONE, (_, label) => (label.cat === 'phone' && label.own !== 'neg' ? '전화' : null), { needs: 'phone' });
    ask(CARD, ({ m }, label) => {
      const d = digitsOf(m[0]);
      if (label.own === 'neg') return null;
      if (m[1] || m[2] || label.cat === 'card') return '카드';
      // Without a gap it may be an order number that begins with a date.
      const dated = validDate(2000, Number(d.slice(2, 4)), Number(d.slice(4, 6))) && Number(d.slice(0, 2)) <= 30;
      return !dated && (d.length === 15 ? /^3[47]/ : /^(?:4|5[1-5]|2[2-7]|35|6|9)/).test(d) ? '카드' : null;
    }, { fits: (m) => { const d = digitsOf(m[0]); return /^[2-69]/.test(d) && luhn(d) && !/^(\d)\1+$/.test(d); } });
    const accounts = HAS.account(text) || HAS.account(header), owned = known?.digits;
    if (owned?.size) for (const m of text.matchAll(LONG_NUMBER)) { const kind = owned.get(digitsOf(m[0])); if (kind) add(kind, m.index, m.index + m[0].length); }
    if (accounts) ask(LONG_NUMBER, ({ m }, label) => {
      if (label.cat !== 'account') return null;
      const d = digitsOf(m[0]);
      if (/^(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!\d)/.test(m[0]) || (d.length !== 10 && /^20\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:[01]\d|2[0-3])[0-5]\d/.test(d))) return null;
      return label.col || label.own || m[0].includes('-') || !/^1[5-9]\d{8}(?:\d{3})?$/.test(d) ? '계좌' : null;
    }, { fits: (m) => { const n = digitsOf(m[0]).length; return n >= 10 && n <= 14; }, needs: 'account' });
    if (accounts) ask(SPACED_ACCOUNT, (_, label) => (label.own === 'account' ? '계좌' : null), { fits: (m) => { const n = digitsOf(m[0]).length; return n >= 10 && n <= 14; }, needs: 'account' });
    if (HAS.passport(text) || HAS.passport(header)) {
      ask(PASSPORT, (_, label) => (label.cat === 'passport' ? '여권' : null), { needs: 'passport' });
      ask(LOOSE_PASSPORT, (_, label) => (label.own === 'passport' ? '여권' : null), { needs: 'passport' });
    }
    ask(PLATE, ({ m, at }, label) => {
      if (label.own === 'neg') return null;
      // `70 사 3472`: three words, unless something says it is a car.
      const near = text.slice(Math.max(0, at - 4), at);
      if (label.cat === 'plate' || PLATE_REGION.test(near)) return '차량';
      if (m[1]) return null;
      const letter = COUNTS.test(m[0]);
      return m[2] ? (letter ? null : '차량') : letter && !(m[0].includes('호') && !/제\s?$/.test(near)) ? null : '차량';
    });
  }
  const secret = HAS.secret(text);
  if (secret) for (const m of text.matchAll(PASSWORD)) {
    const end = m.index + m[0].length, value = m[5].replace(/[.:?]+$/, '');
    if (value.length >= 4 && saidPassword(Object.assign([...m], { 5: value }), text.slice(end, end + 8))) add('비밀', end - m[5].length, end - m[5].length + value.length);
  }
  if (secret) for (const m of text.matchAll(PASSWORD_ROW)) if (cellPassword(m[3]) && /\d|[^\w가-힣]/.test(m[3])) add('비밀', m.index + m[1].length, m.index + m[0].length);
  const heads = secret ? passwordHeads(text) : -1;
  if (heads >= 0 || HAS.secret(header)) {
    const words = /[^\s,;|"']{1,64}/g;
    words.lastIndex = HAS.secret(header) ? 0 : heads;
    for (let m = words.exec(text); m; m = words.exec(text)) asked.push({ m, at: m.index, end: m.index + m[0].length, column: 'secret' });
  }
  const addressed = (jibun) => ({ m, at, end }) => {
    if (!jibun && NOT_ROAD.test(m[0])) return null;
    // The number of the next line is none of a house.
    if (m[0].includes('\n')) return null;
    const region = REGION_BEFORE.exec(text.slice(Math.max(0, at - 40, text.lastIndexOf('\n', at - 1) + 1), at));
    if (!region) return null;
    if (jibun === null) return { kind: '주소', at: at - region[0].length, end };
    const detail = /(?:\d-\d|번지|번길|\d(?:동|층|호)|\))/.test(m[0]);
    if (!region[1] && !detail && !/(?:대로|길)\s?\d|\s\d{2,}$/.test(m[0])) return null;
    if (jibun && !detail) return null;
    return { kind: '주소', at: at - region[0].length, end };
  };
  if (/[가-힣\d](?:로|길)\s?(?:지하\s?)?\d/.test(text)) ask(ROAD, addressed(false));
  if (/[가-힣](?:동|읍|면|리|가)\s(?:산\s?)?\d/.test(text)) ask(LOT, addressed(true));
  if (/\d동/.test(text)) ask(FLAT, addressed(null));

  asked.sort((a, b) => a.at - b.at);
  const column = columns(text, header);
  let lineStart = 0, lineEnd = -1;
  // A list of values one below another, under a heading that stands alone.
  const list = { end: -1, cat: null };
  const listed = (one) => {
    if (text.slice(lineStart, one.at).trim() || text.slice(one.end, lineEnd).trim()) return null;
    if (list.end !== lineStart - 1) {
      const from = lineStart > 1 ? text.lastIndexOf('\n', lineStart - 2) + 1 : -1, head = from < 0 ? header : text.slice(from, lineStart - 1), last = head.length <= 40 && !/[,;|\t]|\d{4}/.test(head) ? lastLabel(head) : null;
      list.cat = last && !/[^\s"`)\]*:]/.test(head.slice(last.end)) ? last.cat : null;
    }
    list.end = lineEnd;
    return list.cat;
  };
  for (const one of asked) {
    if (one.at > lineEnd || lineEnd < 0) {
      lineStart = text.lastIndexOf('\n', one.at) + 1;
      lineEnd = text.indexOf('\n', one.at);
      if (lineEnd < 0) lineEnd = text.length;
    }
    const col = column(lineStart, lineEnd, one.at);
    if (one.column) {
      const cell = col === one.column ? column.cell(lineStart, lineEnd, one.at) : null;
      if (cell && cellPassword(text.slice(...cell))) add('비밀', ...cell);
      continue;
    }
    let label;
    const alone = col === undefined ? listed(one) : null;
    if (alone) label = { cat: alone, own: alone, col: true };
    else if (col) label = { cat: col, own: col, col: true };
    else if (one.needs && !HAS[one.needs](text.slice(Math.max(lineStart, one.at - LINE_LOOK), Math.min(lineEnd, one.end + 12)))) continue;
    else {
      const part = text.slice(Math.max(lineStart, one.at - LINE_LOOK), one.at), last = lastLabel(part);
      label = last ? { cat: last.cat, own: OWN.test(part.slice(last.end)) ? last.cat : null } : { cat: null, own: null };
      // `110-234-567890 (신한은행)`.
      if (!label.cat && one.judge.length === 2) { const next = lastLabel(text.slice(one.end, Math.min(lineEnd, one.end + 12))); if (next?.cat === 'account') label.cat = 'account'; }
    }
    const answer = one.judge(one, label);
    if (typeof answer === 'string') add(answer, one.at, one.end); else if (answer) for (const { kind, at, end } of [answer].flat()) add(kind, at, end);
  }
  for (const { kind, value } of known?.texts ?? []) {
    for (let at = given.indexOf(value); at !== -1; at = given.indexOf(value, at + value.length)) add(kind, at, at + value.length);
  }
  // The earlier of two, the longer of two that begin together; the first kinds asked win a tie.
  found.sort((a, b) => a.at - b.at || b.end - a.end);
  const out = [];
  for (const span of found) {
    const last = out.at(-1);
    if (last && span.at < last.end) {
      // What sticks out of the span before it is still the other's.
      if (span.end > last.end) out.push({ ...span, at: last.end });
    } else out.push(span);
  }
  return out;
}

// Colours and marks nobody sees may stand inside a number (`grep --color`).
const UNSEEN = /\u001b\[[0-9;]*[mK]|(?<=\d)[\u200b-\u200d\u2060\ufeff\u00ad]+(?=[\d-])/g;
export const withoutUnseen = (text) => (/[\u001b\u200b-\u200d\u2060\ufeff\u00ad]/.test(text) ? text.replace(UNSEEN, '') : text);

// Made-up values everybody uses in examples. Typed by a person they stop nothing.
export function isSample({ kind, value }) {
  const digits = digitsOf(plainSigns(value));
  if (kind === '전화') return /^(?:82|0)1\d(?:12345678|(\d)\1{7})$/.test(digits) || /^(?:82|0)1\d(?:12341234|00001234)$/.test(digits);
  if (kind === '카드') return /^(?:4111111111111111|4242424242424242|5555555555554444|378282246310005)$/.test(digits);
  return kind === '이메일' && /@(?:(?:[\w-]+\.)*example\.(?:com|org|net|co\.kr|kr)|(?:test|email|domain|sample)\.com|(?:[\w-]+\.)+(?:example|test|invalid))$/i.test(plainSigns(value).replace(/%40|\\u0040/, '@'));
}

// A private key read with the numbers of its lines, with the name of the file before each, or out of a diff: the same key as the
// file holds it. `null`: something stands among its lines and it cannot be told what, so it may not go back into a file.
const KEY_LINE = /^[ \t]*(?:[A-Za-z0-9+/=]*|-----END[^\n]*-----|(?:Proc-Type|DEK-Info|Version|Comment|Hash)\b.*)\r?$/;
// The number of a line as tools write it: `     3<tab>`, `3:`, `3 | `, `[3] `, `(3) `, `L3: `, `3 `.
const NUMBERED = /^[ \t]*([[(]?)L?(\d{1,7})(?:[\])])?(\t|→| ?[|│]|[:.-]|(?= ))/;
function unnumbered(lines, before, file) {
  let last = null;
  const cut = [];
  for (const line of lines) {
    const m = NUMBERED.exec(line), n = m && Number(m[2]);
    // `nl` gives an empty line no number. A number left out is a line left out.
    if (!m) { if (line.trim()) return null; cut.push(['', '']); continue; }
    if (last !== null && n !== last + 1) return null;
    last = n;
    cut.push([m[0], line.slice(m[0].length)]);
  }
  const full = cut.filter(([mark, rest]) => mark && rest.trim()), gaps = full.map(([, rest]) => /^ */.exec(rest)[0].length), gap = Math.min(...gaps);
  if (!full.length) return null;
  // `3: text` of a file tool and `3:` of grep before a line that is set in look the same: the lines around tell, or else that nobody
  // sets a line in by one blank.
  const mark = full[0][0], around = before.split('\n').slice(0, -1).filter((line) => /^\d+[:-]./.test(line));
  const one = gap > 0 && !/[\t→]$/.test(mark) && (!/^\d+[:-]$/.test(mark) || file || (around.length ? around.every((line) => /^\d+[:-] /.test(line)) : gap % 2 === 1));
  return cut.map(([, rest]) => (one ? rest.replace(/^ /, '') : rest));
}
function wholeKey(value, before, file) {
  const [first, ...lines] = value.split('\n');
  if (!lines.length) return value;
  const head = before.slice(before.lastIndexOf('\n') + 1), ends = (made) => (made?.every((line) => KEY_LINE.test(line)) ? [first, ...made].join('\n') : null);
  // In a diff every line has one sign in front, the same for all where the key is one that stood in a file.
  if (/^@@ -\d/m.test(before)) return /^[-+ ]/.test(head) && lines.every((line) => line[0] === head[0] || !line.trim()) ? ends(lines.map((line) => line.slice(1))) : null;
  const odd = lines.filter((line) => !KEY_LINE.test(line));
  // Put together in a program (`'MII…' +`): its own text.
  if (!odd.length || odd.every((line) => /^\s*["'`]/.test(line))) return value;
  const name = /^([^\s:]*[A-Za-z_/\\.~][^\s:]*[:-])(?:\d+[:-])?/.exec(head)?.[1];
  if (name && lines.every((line) => line.startsWith(name))) {
    const bare = lines.map((line) => line.slice(name.length));
    return ends(bare) ?? ends(unnumbered(bare, before.split('\n').map((line) => (line.startsWith(name) ? line.slice(name.length) : line)).join('\n'), file));
  }
  const made = ends(unnumbered(lines, before, file));
  // What a file tool shows without numbers is the file itself (`# MII…`).
  return made ?? (file && !lines.some((line) => NUMBERED.test(line)) ? value : null);
}

// The text cut into what stays (strings) and what was found (`{ kind, value }`; `written`: as it stood, where that is not the value). Secrets come first: their rules
// read the text as it was written (`https://kim:pw@host`).
export function splitPersonal(text, options = {}) {
  let open = 0xE000;
  while (text.includes(String.fromCharCode(open)) || text.includes(String.fromCharCode(open + 1))) open += 2;
  const [a, b] = [String.fromCharCode(open), String.fromCharCode(open + 1)], secrets = [];
  const bare = redactSecrets(text, {
    put: (value) => `${a}${secrets.push(value) - 1}${b}`,
    done: (part) => part.includes(a) || Boolean(options.hasToken?.(part)),
  }).text;
  const spans = findPersonal(bare, options), parts = [], hidden = new RegExp(`${a}(\\d+)${b}`);
  const plain = (part) => {
    if (!secrets.length) { if (part) parts.push(part); return; }
    part.split(hidden).forEach((piece, i) => {
      if (i % 2 === 0) { if (piece) parts.push(piece); return; }
      const written = secrets[piece], value = written.includes('\n') ? wholeKey(written, bare.slice(0, bare.indexOf(`${a}${piece}${b}`)), options.file) : written;
      parts.push({ kind: '비밀', value: value ?? written, ...(value !== written && { written }), ...(value === null && { broken: true }) });
    });
  };
  let at = 0;
  for (const span of spans) {
    plain(bare.slice(at, span.at));
    const value = bare.slice(span.at, span.end);
    if (value.includes(a) || value.includes(b)) plain(value); else parts.push({ kind: span.kind, value });
    at = span.end;
  }
  plain(bare.slice(at));
  return parts;
}
