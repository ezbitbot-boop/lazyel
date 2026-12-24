// Slop lint: flags hollow filler, clichés, and ungrounded generic prose in model output.
// Skips fenced code blocks; exports word lists as constants. Word rules read a line with its
// mentions taken out: a word inside a code span, a quotation or a URL is being talked about, not used.

const KO_INTENSIFIERS = Object.freeze([
  '혁신적', '핵심적', '획기적', '게임 체인저', '패러다임', '극대화', '시너지',
]);

// `unlock` is hype before what it promises; an account or a phone is unlocked too.
const EN_INTENSIFIERS = Object.freeze([
  'crucial', 'pivotal', 'transformative', 'groundbreaking', 'revolutionary',
  'seamless', 'game-changer', 'cutting-edge', 'delve', 'leverage', 'empower',
  "unlock(?=\\s+(?:[\\w'’]+\\s+){0,3}(?:potential|power|value|growth|productivity|creativity|innovation|success|insights?|possibilit(?:y|ies)|opportunit(?:y|ies))\\b)",
]);

const KO_AUTHORITIES = Object.freeze([
  '연구에 따르면', '전문가들은', '많은 사람들이', '일반적으로 알려진',
]);

const EN_AUTHORITIES = Object.freeze([
  'studies show', 'research shows', 'experts say', 'experts agree', 'experts believe', 'it is widely known',
]);

const KO_SUMMARY_STARTERS = Object.freeze([
  '결론적으로', '요약하면', '정리하면', '종합하면',
]);

const EN_SUMMARY_STARTERS = Object.freeze([
  'In conclusion', 'In summary', 'Overall(?=\\s*,)', 'To sum up',
]);

const KO_METAPHORS = Object.freeze([
  '여정', '교향곡', '퍼즐의 마지막 조각', '나침반', '등대',
]);

// A radio or a network beacon is a thing; `a beacon of hope` is the figure.
const EN_METAPHORS = Object.freeze([
  'journey', 'symphony', 'tapestry', 'beacon(?=\\s+of\\b)', 'north star', 'landscape of',
]);

// 상투어: openers, closers and stock generalities. Any topic could carry them, so they report nothing.
// Each is the shape of the phrase, not the bare verb: "살펴보고 원인을 적었다" is work.
const KO_STOCK_PHRASES = Object.freeze([
  /(?:에\s*대해서?|함께|자세히|하나씩|차근차근)\s*[^.!?\n]{0,20}?(?:살펴|알아)보(?:도록\s*하)?(?:겠습니다|겠다|자|죠|아요)/,
  /(?:이번|이)\s*글에서는/,
  /도움이\s*(?:되(?:었|셨)?(?:기를|길)|(?:되었|되셨|됐)으면)/,
  /궁금한\s*(?:점|것|사항|부분)이?\s*있으(?:시면|면|신가요)/,
  /언제든지?\s*(?:말씀|문의|질문|알려|물어)/,
  /빠르게\s*변화하는|급변하는/,
  /선택이\s*아닌\s*필수/,
  /중요한\s*역할을\s*(?:합니다|한다|하고|하는|해\s*왔)(?![가-힣])/,
  /그\s*어느\s*때보다/,
  /주목할\s*만한|눈여겨볼/,
  /과언이\s*아니/,
  /아무리\s*강조해도\s*지나치지/,
  /라고\s*할\s*수\s*있(?:습니다|다|어요|죠)(?![가-힣])/,
  /단순(?:한|히)\s+[^.!?\n]{1,30}?넘어(?:서|선)?(?![가-힣])/,
  /다양한\s*측면/,
  /시사하는\s*바가\s*크/,
  /잘\s*알려진\s*바와\s*같이|주지하다시피/,
  /양날의\s*검|두\s*마리\s*토끼|빙산의\s*일각|새로운\s*지평/,
  /지금\s*바로\s*[^.!?\n]{0,12}?해\s*보세요/,
  /(?:핵심|비결|해답)은\s*바로/,
  /한\s*(?:단계|차원)\s*(?:더\s*)?(?:끌어올|도약|업그레이드)/,
]);

// 과장: praise of the work's own result with no measure behind it. A word that starts mid-word is
// another word ("적극적으로"), and one that is denied in the same clause is an honest limit.
const KO_HYPE = Object.freeze([
  '압도적', '비약적', '폭발적', '독보적', '눈부신', '놀라운', '놀랍게도', '놀라울 정도', '탁월한', '탁월하게',
  '엄청난', '무궁무진', '차원이 다른', '최첨단', '세계 최고', '업계 최고', '최상의', '극적인', '극적으로',
  '완벽한', '완벽하게', '완벽히', '강력하고 유연한',
]);

// Adjectives that are hype only before these nouns: "강력한 비밀번호" and "최고 정확도" are plain terms.
const KO_HYPE_PAIRS = Object.freeze({
  강력한: ['기능', '도구', '성능', '솔루션', '플랫폼', '엔진', '조합', '무기'],
  최고의: ['선택', '경험', '성능', '품질', '결과', '솔루션', '도구', '방법'],
});

// 빈 칭찬: a compliment to the reader in place of an answer. The noun must end the clause
// ("좋은 질문입니다!"); "좋은 질문 3개를 골랐다" has an object, not a compliment.
const KO_PRAISE = Object.freeze([
  /(?:좋은|훌륭한|멋진|날카로운|예리한|탁월한|흥미로운|정확한)\s*(?:질문|지적|관찰|아이디어|생각|의견|통찰|포인트|접근|선택)(?:입니다|이에요|예요|이네요|네요|이군요|이십니다|이세요|이야|이다)?\s*[!.~]/,
  /(?:^|[.!?]\s+)(?:네,?\s*)?(?:(?:정말|아주|참|매우|역시)\s*)?(?:(?:훌륭|대단|완벽)(?:합니다|하십니다|해요|하네요|하군요)|멋(?:집니다|져요|지네요|지군요))\s*[!.~]*(?=\s|$)/,
  /(?:정확히|잘|제대로)\s*(?:짚(?:으셨|어\s*주셨)|(?:보셨|파악하셨|이해하셨)(?:습니다|어요|네요))/,
  /전적으로\s*(?:동의|옳|맞)/,
]);

const EN_PRAISE = Object.freeze([
  /\b(?:great|excellent|good|fantastic|wonderful|awesome)\s+(?:question|point|catch|idea|observation|suggestion)\s*[!.,]/i,
  /\byou(?:'|’)re\s+(?:absolutely|completely|totally)\s+right\b/i,
]);

const KO_NOT_X_BUT_Y = /\S(?:가|이)\s+아니라\s+\S/;
// `did not pass on Windows, but passed on Linux` reports two facts; `not just fast but safe` is the figure.
const EN_NOT_X_BUT_Y = /(?:\bnot\s+(?:just|only|merely)\s+|(?<!\b(?:did|could|can|has|have|had)\s)\bnot\s+)[^.!?\n]{1,120}\bbut\b/i;
const EN_ISNT_ITS = /\bisn['’]t\b[^.!?\n]{1,120}\bit['’]s\b/i;

const EN_INTENSIFIER_RE = new RegExp(`\\b(?:${EN_INTENSIFIERS.join('|')})\\b`, 'i');
const EN_AUTHORITY_RE = new RegExp(`\\b(?:${EN_AUTHORITIES.join('|')})\\b`, 'i');
const EN_METAPHOR_RE = new RegExp(`\\b(?:${EN_METAPHORS.join('|')})\\b`, 'i');

const HANGUL_BEFORE = '(?<![가-힣])';
const spaced = (word) => word.replace(/\s+/g, '\\s*');
const KO_METAPHOR_RE = new RegExp(`${HANGUL_BEFORE}(?:${KO_METAPHORS.map(spaced).join('|')})`);
const KO_HYPE_RE = new RegExp(`${HANGUL_BEFORE}(?:${[
  ...KO_HYPE.map(spaced),
  ...Object.entries(KO_HYPE_PAIRS).map(([word, nouns]) => `${word}\\s*(?:${nouns.join('|')})`),
].join('|')})`, 'g');
const KO_DENIED_AFTER = /^[^.!?\n]{0,14}?(?:않|아니|못|없)/;
const MENTION_RE = /`[^`\n]*`|\b[\w.]+\(\)|"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|「[^」\n]*」|『[^』\n]*』|https?:\/\/\S+/g;

const KO_SUMMARY_RE = new RegExp(`^(?:${KO_SUMMARY_STARTERS.join('|')})(?=[\\s,:.)]|$)`);
const EN_SUMMARY_RE = new RegExp(`^(?:${EN_SUMMARY_STARTERS.join('|')})(?!\\w)`, 'i');

const TRIAD_CONJ_RE = /(?:^|\s)(?:and|or|및|그리고)\s+|(?<=\S)(?:와|과)\s+/i;
const URL_RE = /https?:\/\/\S+/i;
const HAS_PATH_RE = /(?:^|[\s(\["'])(\.{0,2}[\/\\][A-Za-z0-9_.-]+|[A-Za-z0-9_-]+(?:[\/\\][A-Za-z0-9_.-]+)+|[A-Za-z0-9_-]+\.[A-Za-z]{1,6})(?=$|[\s.,;:!?)\]"'])/;
const HAS_COMMAND_RE = /(?:^|\s)--?[A-Za-z][A-Za-z0-9-]*\b|\b(?:npm|npx|node|git|bash|sh|zsh|curl|wget|docker|python3?|cargo|make|lazyel)\b|\b[A-Za-z_$][A-Za-z0-9_$]*\(\)/;
const LIST_MARKER_RE = /^(?:[-*]|\d+[.)])\s+/;
const SENTENCE_SPLIT_RE = /(?:(?<=(?<!\d)\.)|(?<=[!?。]))(?:\s+|$)/;

const snippet = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);

function matchTriad(line) {
  if (/[\d`]/.test(line)) return false;
  const m = TRIAD_CONJ_RE.exec(line);
  if (!m) return false;
  const before = line.slice(0, m.index).replace(/,\s*$/, '');
  if (!before.includes(',')) return false;
  const items = before.split(',').map((item) => item.trim());
  if (items.length !== 3) return false;
  return items.every((item) => item.length > 0 && item.split(/\s+/).length <= 2);
}

function hasHype(prose) {
  for (const hit of prose.matchAll(KO_HYPE_RE)) {
    if (!KO_DENIED_AFTER.test(prose.slice(hit.index + hit[0].length))) return true;
  }
  return false;
}

function hasStaccato(paragraph) {
  const sentences = paragraph
    .split(SENTENCE_SPLIT_RE)
    .map((s) => s.trim())
    .filter((s) => /[\p{L}\p{N}]/u.test(s));
  for (let i = 0; i < sentences.length - 1; i += 1) {
    const a = sentences[i].split(/\s+/).filter(Boolean).length;
    const b = sentences[i + 1].split(/\s+/).filter(Boolean).length;
    if (a <= 3 && b <= 3) return `${sentences[i]} ${sentences[i + 1]}`;
  }
  return null;
}

export function lintSlop(text) {
  // `[source:a.md:3]` says where a line was read; it is no sentence.
  const lines = String(text ?? '').replace(/[ \t]*`?\[(?:source|출처):[^\]\n]*\]`?/g, '').split(/\r?\n/);
  const findings = [];
  let fence = '';
  const paragraphs = [];
  let current = null;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const lineNo = i + 1;
    // ``` or ~~~, closed by the same mark at least as long. Backticks closed on their own line are a code span.
    const mark = /^\s*(`{3,}(?!.*`)|~{3,})/.exec(raw)?.[1];
    if (mark && (!fence || (mark.startsWith(fence) && raw.trim() === mark))) {
      fence = fence ? '' : mark;
      if (current) {
        paragraphs.push(current);
        current = null;
      }
      continue;
    }
    if (fence) continue;

    const trimmed = raw.trim();
    if (!trimmed) {
      if (current) {
        paragraphs.push(current);
        current = null;
      }
      continue;
    }

    if (LIST_MARKER_RE.test(trimmed)) {
      if (current) paragraphs.push(current);
      const body = trimmed.replace(LIST_MARKER_RE, '');
      current = { startLine: lineNo, lines: body ? [body] : [] };
    } else if (!current) {
      current = { startLine: lineNo, lines: [trimmed] };
    } else {
      current.lines.push(trimmed);
    }

    if (KO_NOT_X_BUT_Y.test(raw) || EN_NOT_X_BUT_Y.test(raw) || EN_ISNT_ITS.test(raw)) {
      findings.push({ line: lineNo, rule: 'not-x-but-y', excerpt: snippet(raw) });
    }

    const prose = trimmed.replace(LIST_MARKER_RE, '').replace(MENTION_RE, ' ');

    if (KO_INTENSIFIERS.some((w) => prose.includes(w)) || EN_INTENSIFIER_RE.test(prose)) {
      findings.push({ line: lineNo, rule: 'empty-intensifier', excerpt: snippet(raw) });
    }

    if (!URL_RE.test(raw) && !/\d/.test(raw)) {
      if (KO_AUTHORITIES.some((w) => prose.includes(w)) || EN_AUTHORITY_RE.test(prose)) {
        findings.push({ line: lineNo, rule: 'unsourced-authority', excerpt: snippet(raw) });
      }
    }

    if (KO_STOCK_PHRASES.some((re) => re.test(prose))) {
      findings.push({ line: lineNo, rule: 'stock-phrase', excerpt: snippet(raw) });
    }

    if (hasHype(prose)) {
      findings.push({ line: lineNo, rule: 'hype', excerpt: snippet(raw) });
    }

    if (KO_PRAISE.some((re) => re.test(prose)) || EN_PRAISE.some((re) => re.test(prose))) {
      findings.push({ line: lineNo, rule: 'empty-praise', excerpt: snippet(raw) });
    }

    if (matchTriad(trimmed)) {
      findings.push({ line: lineNo, rule: 'triad', excerpt: snippet(raw) });
    }

    if (KO_METAPHOR_RE.test(prose) || EN_METAPHOR_RE.test(prose)) {
      findings.push({ line: lineNo, rule: 'grand-metaphor', excerpt: snippet(raw) });
    }
  }
  if (current) paragraphs.push(current);

  for (const para of paragraphs) {
    const joined = para.lines.join(' ').trim();
    if (KO_SUMMARY_RE.test(joined) || EN_SUMMARY_RE.test(joined)) {
      findings.push({ line: para.startLine, rule: 'summary-only', excerpt: snippet(joined) });
    }
    const staccatoPair = hasStaccato(joined);
    if (staccatoPair) {
      findings.push({ line: para.startLine, rule: 'staccato', excerpt: snippet(staccatoPair) });
    }
    // The rows of a table state facts without saying a sentence, so they do not fill a paragraph.
    if (
      joined.length >= 120
      && para.lines.filter((line) => !/^\|.*\|$/.test(line)).join(' ').length >= 120
      && !/\d/.test(joined)
      && !joined.includes('`')
      && !URL_RE.test(joined)
      && !HAS_PATH_RE.test(joined)
      && !HAS_COMMAND_RE.test(joined)
    ) {
      findings.push({ line: para.startLine, rule: 'generic-paragraph', excerpt: snippet(joined) });
    }
  }

  findings.sort((a, b) => a.line - b.line);
  return findings;
}
