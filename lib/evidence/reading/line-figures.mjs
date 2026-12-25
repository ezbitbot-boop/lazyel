// What the words around a marker's value say of it (docs/evidence-markers.md §4.5): whether the
// line states the value at all, in words or in another form, or writes a different one where it
// should stand. Only spellings are compared; no sentence is interpreted.

import { canon, decimal, number, sameDecimal, sumDecimals, negated, text, unitKey } from './values.mjs';

// --- a figure stated without its digits ------------------------------------------------------

const COUNTER = '(?:개|건|명|곳|가지|종류?|번|회|장|쪽|줄|행|대|통|벌|편|분|시간|초|일|주|달|년|사람|파일|묶음|쌍)';
const KO_WORDS = [null, '한|하나|일', '두|둘|양|이', '세|셋|석|삼', '네|넷|넉|사', '다섯|오', '여섯|육', '일곱|칠', '여덟|팔', '아홉|구', '열|십'];
const EN_WORDS = [null, 'one|single|once|sole', 'two|both|twice|pair', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const NONE = /없|전무|않|일치|같|동일|\b(?:no|none|not|never|nothing|zero|without|same|identical|equal|match(?:es|ed)?|agree)\b/iu;
const ALIKE = /같|동일|하나|단일|유일|모두|전부|\b(?:same|identical|only|all|every)\b/iu;
export const MORE = /많|높|크[다고며]|큰|늘|증가|올랐|오른|상승|초과|상회|남[는았]|\b(?:more|higher|greater|larger|above|increase[ds]?|rose|over)\b/iu;
export const LESS = /적[다은어고었]|낮|작|줄|감소|내렸|하락|부족|모자|하회|미달|빠[지졌]|\b(?:less|fewer|lower|smaller|below|decrease[ds]?|fell|short|under)\b/iu;

// `두 건`, `한 가지`, `차이가 없다`, `both files`: the figure `v` in words.
export function inWords(line, v) {
  const n = number(v);
  if (n === 0) return NONE.test(line);
  if (!Number.isInteger(n) || n < 1 || n > 10) return false;
  if (n === 1 && ALIKE.test(line)) return true;
  return new RegExp(`(?<![가-힣])(?:${KO_WORDS[n]})\\s?${COUNTER}|(?<![가-힣])(?:하나|둘|셋|넷|다섯|여섯|일곱|여덟|아홉|열)(?=[\\s은는이가을를과와의뿐,.)]|$)(?<=${KO_WORDS[n]})|\\b(?:${EN_WORDS[n]})\\b`, 'iu').test(line);
}

// `세 건`, `열두 건`, `삼만 원`: a number in words with what it counts, as [value, counter], for the
// first ones on the line. `두 대장` counts nothing the markers do.
const ONES = { 하나: 1, 한: 1, 둘: 2, 두: 2, 셋: 3, 세: 3, 석: 3, 넷: 4, 네: 4, 넉: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9 };
const TENS = { 열: 10, 스물: 20, 스무: 20, 서른: 30, 마흔: 40, 쉰: 50 };
const SINO = { 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 }, POWER = { 십: 10, 백: 100, 천: 1000 };
const NATIVE = new RegExp(`(?<![가-힣])(열|스물|스무|서른|마흔|쉰)?(${Object.keys(ONES).join('|')})?\\s?(건|개|명|곳|가지|종|회|통|줄|사람)(?![가-힣]*(?:째|씩))`, 'gu');
export function countsInWords(line) {
  const out = [];
  for (const m of line.matchAll(NATIVE)) if (m[1] || m[2]) out.push((TENS[m[1]] ?? 0) + (ONES[m[2]] ?? 0));
  for (const m of line.matchAll(/(?<![가-힣])([일이삼사오육칠팔구십백천만억]{2,})\s?(?:원|건|개|명)/gu)) {
    let total = 0, section = 0, open = 0;
    for (const c of m[1]) { if (SINO[c]) open = SINO[c]; else if (POWER[c]) { section += (open || 1) * POWER[c]; open = 0; } else { total += (section + open || 1) * (c === '만' ? 1e4 : 1e8); section = 0; open = 0; } }
    out.push(total + section + open);
  }
  const en = EN_WORDS.slice(1).map((words) => words.split('|')[0]);
  for (const m of line.matchAll(new RegExp(`\\b(${en.join('|')})\\s+(?:\\w+\\s+)?(?:rows?|orders?|messages?|files?|records?|items?|entries|payments?|transfers?|people)\\b`, 'giu'))) out.push(en.indexOf(m[1].toLowerCase()) + 1);
  return out;
}

// A figure below zero told without its sign: the size of a difference (`8,720원 적다`, `차이
// 8,720원`), or a sign in a word (`영하 3.5도`), unless the line says it went the other way.
const SIGN_WORD = /영하|적자|마이너스|부족|모자|차이|차액|격차|손실|미달|\b(?:minus|deficit|loss|difference|short(?:fall)?)\b/iu;
export function asSize(line, n, v, isDifference) {
  const d = decimal(v), said = decimal(String(n.scaled ?? n.text));
  if (d === null || said === null || d.digits >= 0n || !sameDecimal(negated(d), said)) return false;
  return LESS.test(line) || SIGN_WORD.test(line) || isDifference && !MORE.test(line);
}

// Whether a code span of the line gives the figure as `name = 709`.
export const spanned = (line, v) => [...line.matchAll(/`[^`\n]*[=:]\s*([-+]?[\d,]+(?:\.\d+)?)\s*`/g)].some((m) => { const a = decimal(m[1]), b = decimal(v); return a !== null && b !== null && sameDecimal(a, b); });

// How many things the line lists right before the number (`a.jpg`, `b.jpg`, `c.jpg` 3개) or right
// after it in brackets (3개(`a`, `b`, `c`)); 0 where it lists none.
export function listedBefore(line, n) {
  // A comma inside a figure (`-1,200,000`) separates nothing.
  const flat = (s) => s.replace(/(?<=\d),(?=\d{3}(?!\d))/g, '');
  const ITEM = '(?:`[^`\\n]+`|[^\\s,·`()]+)';
  const before = new RegExp(`${ITEM}(?:\\s*[,·]\\s*${ITEM})+\\s*(?:등|의)?\\s*$`, 'u').exec(flat(line.slice(0, n.index)))?.[0];
  const after = /^[^()\n]{0,16}\(\s*([^()\n]*[,·][^()\n]*)\)/u.exec(flat(line.slice(n.end)))?.[1];
  const list = before ?? after;
  return list ? list.split(/\s*[,·]\s*/u).length : 0;
}

// --- a different value in its place ----------------------------------------------------------

const DIGITS = /\d+(?:[.,]\d+)*/g;
// Letters only, for telling a name from a near miss of it: case, spacing, quoting, the kind of
// hyphen, `×` for `x` and thousands commas in figures are not part of a name.
const unquoted = (value) => text(value).toLowerCase().replace(/[`*_"'“”‘’「」『』]/g, '').replace(/[‐‑‒–—−]/g, '-').replace(/(?<=\d\s?)[×✕](?=\s?\d)/g, 'x').replace(/(?<=\d),(?=\d{3}(?!\d))/g, '');
export const plainText = (value) => unquoted(value).replace(/\s/g, '');
// The same words as `value` with other digits in them, and nowhere `value` itself: `Linocut 23.6`
// or `640x480` where the marker verified `Linocut 23.5` and `640x482`.
export function otherDigits(line, value) {
  const v = unquoted(value);
  if (number(value) !== null || !/\d/.test(v) || /^\d{4}-\d{2}-\d{2}|^\d{1,2}:\d{2}/.test(canon(value))) return false;
  const words = v.split(DIGITS);
  if (words.join('').trim().length < 2 && v.match(DIGITS).length < 2) return false;
  if (plainText(line).includes(plainText(value))) return false;
  const shape = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*')).join('\\d+(?:[.,]\\d+)*');
  // A Korean particle may follow (`Linocut 23.6으로`).
  return new RegExp(`(?<![\\p{L}\\p{N}])${shape}(?![\\d]|[.,]\\d|[^\\P{L}가-힣])`, 'u').test(unquoted(line));
}

const amount = (n) => decimal(String(n.scaled ?? n.text));
const LIMIT_AFTER = /^[`*]*\s?(?:원|건|개|명|회|점|도|℃|%|퍼센트|초|ms|분|시간|바이트|bytes?|[kmgt]i?b)?\s?(?:이상|이하|초과|미만|넘[는은어]|or\s+(?:more|less|fewer|above|below|over|under))/iu;
const LIMIT_BEFORE = /(?:at\s+least|at\s+most|more\s+than|less\s+than|fewer\s+than|over|under|above|below)\s*$/iu;
// Whether the line writes `n` as a limit (`8.0도 초과`, `at least 5`).
export const isLimit = (line, n) => LIMIT_AFTER.test(line.slice(n.end)) || LIMIT_BEFORE.test(line.slice(Math.max(0, n.index - 12), n.index));
// `limits`: { op, value } of the conditions the evidence was narrowed or counted by
// (`amount>=5000000`). A limit the line writes (`800만 원 이상`) must be one of them, give or take
// the one that `>` and `>=` differ by, on the same side of it. `touches(limit)`: a row stands on it.
const UP = /이상|초과|넘|부터|이후|\b(?:or\s+more|at\s+least|more\s+than|over|above)/iu, DOWN = /이하|미만|못\s?미|이전|까지|\b(?:or\s+(?:less|fewer)|at\s+most|less\s+than|fewer\s+than|under|below)/iu;
export function otherLimit(line, numbers, limits, touches = () => false) {
  const wanted = limits.map((l) => ({ ...l, n: number(l.value) })).filter((l) => l.n !== null);
  if (!wanted.length) return false;
  // For every limit the line writes: null where it is none of the conditions, else whether its
  // words are on the side of the condition.
  const sides = numbers.flatMap((n) => {
    const after = line.slice(n.end, n.end + 24);
    const far = /^[`*]*\s?(?:원|건|개|명|도|℃|%)?(?:에|을|를|이)?\s?(?:못\s?미|넘)/u.test(after);
    if (!isLimit(line, n) && !far) return [];
    const x = n.scaled ?? n.value, own = wanted.filter((w) => w.n === x || Number.isInteger(w.n) && Math.abs(w.n - x) === 1);
    if (!own.length) return [{ x, none: true }];
    const said = `${/(?:at\s+least|at\s+most|more\s+than|less\s+than|fewer\s+than|over|under|above|below)\s*$/iu.exec(line.slice(Math.max(0, n.index - 12), n.index))?.[0] ?? ''} ${after}`, found = LIMIT_WORD.exec(said);
    if (!found) return [];
    const [word] = found, turned = TURNED.test(said.slice(found.index + word.length)) || DENIED.test(said.slice(found.index + word.length)) || /\b(?:not?|never)\s+$/i.test(line.slice(Math.max(0, n.index - 24), n.index).replace(LIMIT_BEFORE, ''));
    const [up, down] = turned ? [DOWN.test(word), UP.test(word)] : [UP.test(word), DOWN.test(word)], strict = turned !== /초과|미만|넘|못\s?미|more\s+than|less\s+than|fewer\s+than|over|above|under|below/iu.test(word);
    return [{ x, wrong: own.every((w) => up && w.op.startsWith('<') || down && w.op.startsWith('>') || w.n === x && strict !== !w.op.endsWith('=') && touches(w)) }];
  });
  // `100만 원 이상 3건을 뺀 100만 원 미만 5건`: said rightly once, the other side of it may stand beside.
  return sides.some((s) => s.none || s.wrong && !sides.some((o) => o.x === s.x && !o.wrong));
}
// `넘지 않는`, `초과하지 못한`: the other side of the limit, with the limit itself.
export const TURNED = /^(?:하|되)?지\s?(?:는\s?|도\s?)?(?:않|못|아니)/u;
// `미만이 아닌`, `넘은 적 없는`.
const DENIED = /^(?:이|가)?\s?아[니닌]|^[은는]?\s?(?:적|일)(?:이|은)?\s?없/u;
const LIMIT_WORD = /이상|이하|초과|미만|못\s?미|넘|or\s+(?:more|less|fewer)|at\s+least|at\s+most|more\s+than|less\s+than|fewer\s+than|over|under|above|below/iu;

const UNIT = /^\s?(?:건|개|명|회|곳|줄|행|통|번|[천만억]\s?원|원|달러|%|bytes?|바이트|[kmgt]i?b|ms|초|분|시간|(?:messages?|rows?|items?|lines?|entries|records?|files?|times)\b)/iu;
// A subtraction the line writes out with its result, `1건(신고 41건 − 내역 40건)`, `(41건 − 40건):
// 1건`, `41 − 40 = 1` or in words, that does not come out.
export function wrongSubtraction(line, numbers) {
  const between = (a, b) => line.slice(a.end, b.index);
  const unitless = (s) => s.replace(UNIT, '');
  const kind = (n) => (UNIT.exec(line.slice(n.end))?.[0] ?? '').replace(/\s/g, '').toLowerCase();
  for (let k = 0; k + 1 < numbers.length; k += 1) {
    const [a, b] = [numbers[k], numbers[k + 1]];
    if (a.approx || b.approx || kind(a) !== kind(b) || !/^[^\d,;()]*−[^\d,;()]*$/u.test(between(a, b))) continue;
    // One of a longer row of terms is not the whole subtraction.
    const c = numbers[k + 2], z = numbers[k - 1];
    if (c && /[−+×÷]/u.test(between(b, c).split(/[()=:]/u)[0]) || z && /[−+×÷]\s*[^\d()]*$/u.test(between(z, a).split('(').at(-1)) && !/\(/.test(between(z, a))) continue;
    const results = [];
    if (z && /^\s*\([^\d()]*$/u.test(unitless(between(z, a)))) results.push(z);
    if (c && /^\s*(?:=|\)\s*[:=]?\s*[은는이]?\s*)\s*$/u.test(unitless(between(b, c)))) results.push(c);
    const difference = sumDecimals([amount(a), negated(amount(b))]);
    const same = results.filter((r) => !r.approx && kind(r) === kind(a));
    if (same.length && !same.some((r) => sameDecimal(amount(r), difference) || sameDecimal(amount(r), negated(difference)))) return true;
  }
  // The same said in words: `신고 41건, 내역 40건으로 1건 차이`, `(41건)가 (40건)보다 1건 많다`.
  for (let k = 2; k < numbers.length; k += 1) {
    const [z, a, b, c] = [numbers[k - 3], numbers[k - 2], numbers[k - 1], numbers[k]];
    if ([a, b, c].some((n) => n.approx || kind(n) !== kind(c)) || z && kind(z) === kind(c) && !/[.;:]\s/.test(between(z, a))) continue;
    if (!/^[^.;\n]{0,40}$/u.test(between(a, b))) continue;
    const link = unitless(between(b, c)), said = unitless(line.slice(c.end));
    if (!(/^\)?\s*보다\s*$/u.test(link) && /^\s*(?:더\s*)?(?:많|적|크|작|높|낮)/u.test(said) || /^\)?\s*(?:으로|로|이므로)?,?\s*$/u.test(link) && /^\s*(?:의\s*)?차이/u.test(said))) continue;
    const difference = sumDecimals([amount(a), negated(amount(b))]);
    if (!sameDecimal(amount(c), difference) && !sameDecimal(amount(c), negated(difference))) return true;
  }
  return false;
}

// --- worked out on the line ------------------------------------------------------------------

const amountText = (line, a, b) => line.slice(a.end, b.index).replace(UNIT, '').replace(/[`*]/g, '');
// An operator, and what the next term is called (`+ 입금`, `− 7번`).
const OPERATOR = /^\s*(?:([+＋−×÷*])|(-)(?=\s))\s*(?:[^\d+＋−×÷*=＝():;,.]{0,14}|\d+번\s?)$/u;
// The calculations the line writes out, `6,261건(1,626 + 1,425 + 1,530 + 1,680)` or `48 + 40 = 88`:
// [{ terms, total, result, holds }], `result` the figure it is given as, if any, and `holds` whether it
// comes out. Mixed × and + are left alone.
export function calculations(line, numbers) {
  const out = [];
  for (let i = 0; i + 1 < numbers.length; i += 1) {
    const terms = [numbers[i]], ops = [];
    let k = i;
    for (; k + 1 < numbers.length; k += 1) {
      const op = OPERATOR.exec(amountText(line, numbers[k], numbers[k + 1]));
      if (!op) break;
      ops.push(op[1] ?? '-');
      terms.push(numbers[k + 1]);
    }
    if (!ops.length) continue;
    const ds = terms.map(amount), next = numbers[k + 1], prev = numbers[i - 1];
    let result = null;
    if (next && /^\s*\)?\s*[=＝][^\d()=]{0,10}$/u.test(amountText(line, numbers[k], next))) result = next;
    else if (prev && /^\s*(?:\(\s*|[=＝]\s*)[^\d()=]{0,10}$/u.test(amountText(line, prev, terms[0])) && /^[^\d(),]{0,4}\)|^\D*$/u.test(line.slice(numbers[k].end))) result = prev;
    i = k;
    if (ds.some((d) => d === null)) continue;
    const want = result && amount(result);
    if (ops.every((o) => /[+＋−-]/u.test(o))) {
      const total = sumDecimals(ds.map((d, n) => (n && /[−-]/u.test(ops[n - 1]) ? negated(d) : d)));
      out.push({ terms, total, result, holds: result ? sameDecimal(total, want) || result.approx || sameDecimal(negated(total), want) : null });
    } else if (ops.length === 1 && result) {
      const product = { digits: ds[0].digits * ds[1].digits, scale: ds[0].scale + ds[1].scale };
      const exact = /[×*]/u.test(ops[0]) ? Number(product.digits) / 10 ** product.scale : (Number(ds[0].digits) / 10 ** ds[0].scale) / (Number(ds[1].digits) / 10 ** ds[1].scale);
      const x = result.scaled ?? result.value, close = (v) => Math.abs(v - x) <= result.grain * (result.approx ? 1 : 0.5) * (1 + 1e-9);
      out.push({ terms, total: null, result, holds: close(exact) || !/[×*]/u.test(ops[0]) && close(exact * 100) });
    }
  }
  return out;
}

// --- the same quantity in another unit --------------------------------------------------------

const SIZES = [{ b: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12 }, { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4 },
  { ms: 1, s: 1e3, min: 6e4, h: 36e5, d: 864e5 }, { mg: 1e-3, g: 1, kg: 1e3, t: 1e6 }, { mm: 1e-3, cm: 1e-2, m: 1, km: 1e3 }, { bps: 1, kbps: 1e3, mbps: 1e6, gbps: 1e9 }];
// Whether `n`, with its own unit, is `v` `unit` to the places it is written with; null where the
// two units do not measure the same thing.
export function convertsTo(n, v, unit) {
  const to = unitKey(n.unit ?? ''), from = unitKey(unit ?? ''), value = number(v);
  if (!to || !from || to === from || value === null) return null;
  let known = null;
  for (const family of SIZES) {
    if (!(to in family) || !(from in family)) continue;
    const exact = value * family[from] / family[to], x = n.scaled ?? n.value;
    if (Math.abs(exact - x) <= n.grain * (n.approx ? 1 : 0.5) + 1e-9) return true;
    known = false;
  }
  return known;
}

// --- a direction the words turn round ---------------------------------------------------------

export const BIGGEST = /최대|최고|가장\s*(?:큰|크|많|높|긴|길|비싼|비싸|무거|무겁)|\b(?:max(?:imum)?|largest|highest|most|biggest)\b/iu, SMALLEST = /최소|최저|가장\s*(?:작|적|낮|짧|싼|싸|가벼|가볍)|\b(?:min(?:imum)?|smallest|lowest|least|fewest)\b/iu;
// A column where the first has the smallest number: `3위 이상` is ranks 1 to 3, `순위가 가장 높은` is rank 1.
export const RANKED = /순위|등수|등급|\brank|\bgrade/iu;
const EARLIEST = /첫|처음|최초|가장\s*(?:먼저|이른|빠른|오래)|\b(?:first|earliest|oldest)\b/iu, LATEST = /마지막|최종|최근|가장\s*(?:늦|나중)|\b(?:last|latest|newest|final)\b/iu;
const AVERAGE = /평균|\b(?:average|mean)\b/iu, TOTAL = /합계|총액|총합|합산|모두\s*합|\b(?:total|sum)\b/iu;
const ORDINAL = { 첫: 1, 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10, 스무: 20 };
const NTH = new RegExp(`(${Object.keys(TENS).join('|')})?(${Object.keys(ORDINAL).join('|')})\\s?번째`, 'u');
// `3번째로 큰`, `3rd largest`: a place in an order. `3번째 이체` may be the number of a row.
const NTH_OF = /(?<!\d)(\d{1,4})\s?번째로?\s*(?:큰|작은|많은|적은|높은|낮은|비싼|싼|긴|짧은|빠른|이른|늦은)|(?<!\d)(\d{1,4})(?:st|nd|rd|th)[\s-](?:largest|smallest|biggest|highest|lowest|most|least|longest|shortest|earliest|latest)\b/giu;
// Whether the line calls the marker's result by the opposite word and not by its own.
export function contraryWord(line, op, { descending = false, n = null } = {}) {
  const against = (own, other) => other.test(line) && !own.test(line);
  if (op === 'max') return against(BIGGEST, SMALLEST) || against(BIGGEST, TOTAL) || against(BIGGEST, AVERAGE);
  if (op === 'min') return against(SMALLEST, BIGGEST) || against(SMALLEST, TOTAL) || against(SMALLEST, AVERAGE);
  if (op === 'sum') return against(TOTAL, AVERAGE);
  if (op === 'avg') return against(AVERAGE, TOTAL);
  if (op === 'first' && !descending || op === 'last' && descending) return against(EARLIEST, LATEST);
  if (op === 'last' && !descending || op === 'first' && descending) return against(LATEST, EARLIEST);
  if (op === 'rank' && n) {
    const m = NTH.exec(line);
    if (m) return (TENS[m[1]] ?? 0) + ORDINAL[m[2]] !== n;
    const nth = [...line.matchAll(NTH_OF)].map((r) => Number(r[1] ?? r[2]));
    if (nth.length) return !nth.includes(n);
    if (/\d\s?(?:위|번째)|\d(?:st|nd|rd|th)\b|\b(?:second|third|fourth|fifth)\b/iu.test(line)) return false;
    return n > 1 ? BIGGEST.test(line) || SMALLEST.test(line) : against(descending ? BIGGEST : SMALLEST, descending ? SMALLEST : BIGGEST);
  }
  return false;
}
export const SUPERLATIVE = new RegExp([BIGGEST, SMALLEST, EARLIEST, LATEST].map((re) => re.source).join('|'), 'iu');
// `서울이 대구보다 적다`: whether the line says the first thing is more (1) or less (-1) than the
// second, by where the names of each stand; 0 where that cannot be told.
export function saidOrder(line, first, second) {
  // `서울 대비 대구는 1건 증가했다`: the other way round of `대구가 서울보다`.
  const at = /보다|대비/u.exec(line)?.index;
  if (at === undefined) return 0;
  const tail = line.slice(at), way = LESS.test(tail) ? -1 : MORE.test(tail) ? 1 : 0;
  if (!way || LESS.test(tail) && MORE.test(tail)) return 0;
  const near = (names) => Math.max(-1, ...names.filter((n) => n.length >= 2).map((n) => line.slice(0, at).lastIndexOf(n)));
  const a = near(first), b = near(second);
  // The thing compared with stands right before `보다`; the subject before it, or after it.
  const later = (names) => names.some((n) => n.length >= 2 && tail.includes(n));
  if (a < 0 && b >= 0 && later(first)) return way;
  if (b < 0 && a >= 0 && later(second)) return -way;
  if (a < 0 || b < 0 || a === b) return 0;
  return b > a ? way : -way;
}
export const SAME_WORD = /일치|같(?:다|습니다|음|은)|동일|\b(?:same|equal|identical|match(?:es)?)\b/iu, NOT_SAME = /불일치|일치하지|같지\s*않|다르|다른|다릅|달라(?!고)|달랐|\b(?:differ|not\s+(?:equal|the\s+same)|mismatch)\b/iu;
