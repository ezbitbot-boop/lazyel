// Keep requirements literal and reviewable. Source-derived facts use the same
// terms array; all terms of one fact must be supported by one local text unit.
const withoutComments = (text) => text.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
const bullet = /^\s*(?:[-*+] |\d+[.)] )/;
const atx = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;

function markdownLines(text) {
  const lines = [];
  let fence = '';
  for (const line of withoutComments(text).split(/\r?\n/)) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && (!fence || (mark.startsWith(fence) && line.trim() === mark))) {
      fence = fence ? '' : mark;
      lines.push({ line: '' });
    } else {
      lines.push({ line, heading: !fence && atx.exec(line) });
    }
  }
  return lines;
}

const affirmative = /^(?:(?:please|also|must)\s+)*(?:document|cover|include|describe|explain|list|address|discuss)\b\s*(?:(?:all )?(?:the )?(?:following|required) (?:topics|items|sections)\b)?\s*:?\s*/i;
const koreanRequest = /(?:을|를)?\s*(?:설명|문서화|포함|기술|명시|다루|다뤄|정리|작성|나열|적어|적으)(?:해|하|할|시|세|주|십|어|고|니|오|요|다|라|\s)*$/u;
const manner = /(?:(?:^|\s+)(?:(?:한|두|세|네|\d+)\s*)?[가-힣]+(?:게|히|로))+$/u;
const excluded = /\b(?:not|never|omit|exclude|ignore|example|e\.g\.)\b|제외|금지|하지\s*마|말고|예시|예를\s*들/i;
const mechanics = /\b(?:template|headings?|markdown|formatting|save|write to|output file|backticks?)\b|템플릿|섹션 제목|백틱|저장|형식|작업 디렉터리/i;
const pathLike = /[/\\]|\.(?:md|txt|rst|py|[cm]?[jt]sx?|json|yaml|yml|toml|go|rs|java)$/i;

function addTopics(text, add) {
  for (let item of text.split(/\s*,\s*|\s+(?:and|및|그리고)\s+|(?<=[가-힣])(?:와|과)\s+/i)) {
    item = item.trim().replace(/^(?:and |the |a |an )/i, '').replace(/(?:을|를)$/u, '').trim();
    if (!item || excluded.test(item) || mechanics.test(item)) continue;
    // Quantified categories expand to declarations, not literal prose that the author must copy.
    if (/^(?:(?:all|every|each|available|supported|the)\s+)*(?:CLI\s+)?(?:options?|flags?|subcommands?|environment variables?|endpoints?|routes?|headers?|exit codes?)$|^(?:(?:their|its|the corresponding)\s+)(?:default(?: value)?s?|meaning|status codes?)$/i.test(item)) continue;
    const literals = [...item.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    if (literals.length) {
      if (!literals.some((t) => pathLike.test(t))) add(literals);
    } else if (!pathLike.test(item) && /^[\p{L}\p{N}_-]+(?:[ \t]+[\p{L}\p{N}_-]+){0,3}$/u.test(item) && !/\b(?:how|why|when|that|using|from|with)\b|(?:에는|에서는|마다|기준으로)\s/i.test(item)) {
      add([item]);
    }
  }
}

export function taskDocRequirements(task, templates = []) {
  const requirements = [];
  const seen = new Set();
  function add(terms, kind) {
    const key = JSON.stringify([kind, ...terms]);
    if (!seen.has(key)) requirements.push({ label: terms.join(' · '), terms, ...(kind && { kind }) });
    seen.add(key);
  }

  // Template prose, examples and author comments are not required output.
  if (/(?:headings?|sections?|template|섹션|템플릿)/i.test(task)) {
    for (const { file, text } of templates) {
      const name = file.split('/').pop();
      const requested = task.split(/\n|(?<=[.!?])\s+/).some((s) => (s.includes(file) || s.includes(name)) && !excluded.test(s) && /(?:headings?|sections?|use (?:the |this )?template|follow|섹션|템플릿.{0,20}(?:따라|사용))/i.test(s));
      if (requested) for (const { heading } of markdownLines(text)) {
        if (heading && heading[1].length > 1) add([heading[2]], 'heading');
      }
    }
  }

  let list = false;
  for (const raw of withoutComments(task).split('\n')) {
    if (!raw.trim()) continue;
    const inList = list && bullet.test(raw);
    if (!inList) list = false;
    for (let s of raw.replace(bullet, '').split(/(?<=[.!?;])\s+|,?\s+but\s+|(?:읽고|참고하여|참고해)\s*,?\s*/i)) {
      s = s.trim().replace(/[.!?;]+$/, '');
      if (excluded.test(s)) continue;
      s = s.replace(/^.*?\b(?:must|should|shall)\s+/i, '')
        .replace(/^(?:write|create|draft|produce)\b.*?\b(?:covering|including|describing|that (?:covers|includes|describes))\s+/i, 'include ')
        .replace(/(?:다루는|포함하는|설명하는)\s+(?:문서|가이드|안내서|매뉴얼).*$/, '설명하세요');
      if (mechanics.test(s)) continue;
      if (/^(?:required (?:topics|items)|필수\s*(?:항목|주제|내용))\s*[:：]/i.test(s)) {
        s = s.slice(s.search(/[:：]/) + 1).trim();
        list = !s;
      } else if (affirmative.test(s)) {
        s = s.replace(affirmative, '');
        list = !s;
      } else if (koreanRequest.test(s)) {
        // Prose such as “옵션은 기본값과 의미를 적으세요” requests source
        // facts, not the literal words ‘meaning’ or ‘default’ in the document.
        if (/(?:은|는|마다|에는)\s|^모든\s/.test(s)) continue;
        const [verb] = koreanRequest.exec(s);
        s = s.slice(0, -verb.length);
        // “쉽게 설명하세요”, “한 문단으로 작성하세요” say how, not what.
        if (!/^[을를]/.test(verb)) s = s.replace(manner, '');
      } else if (!inList) continue;
      addTopics(s, add);
    }
  }
  return requirements;
}

// A heading is the same one under a section number, in other letter case, or marked up.
const headingKey = (title) => title.replace(/[`*]/g, '').replace(/^\d+(?:\.\d+)*[.)]?\s+/, '').replace(/\s*[:：]$/, '').trim().toLowerCase();

function docEvidence(text) {
  const units = [];
  const populated = new Set();
  const sections = [];
  const endpointSections = new Map();
  let endpointBody;
  let title = '', first = false, paragraph = [];
  function flush() {
    const body = paragraph.join(' ').trim();
    paragraph = [];
    if (!/[\p{L}\p{N}]/u.test(body) || /^(?:TODO|TBD|placeholder|작성 예정)[.!…]*$/i.test(body)) return;
    units.push(first ? `${title} ${body}` : body);
    if (endpointBody) endpointBody.push(body);
    for (const section of sections) if (section) populated.add(headingKey(section));
    first = false;
  }
  for (const { line, heading } of markdownLines(text)) {
    if (heading) {
      flush();
      title = heading[2];
      sections.length = heading[1].length;
      sections[sections.length - 1] = title;
      // Resolve the closest enclosing HTTP heading, including its response subsections.
      const route = sections.findLast((s) => s && /^`?(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS) (?:\/[^\s`]*?)`?$/.test(s));
      endpointBody = undefined;
      if (route) {
        const key = route.replaceAll('`', '').replace(/\{[\w-]+\}|<[\w-]+>|:[\w-]+/g, '');
        if (!endpointSections.has(key)) endpointSections.set(key, []);
        endpointBody = endpointSections.get(key);
      }
      first = true;
    } else if (!line.trim()) flush();
    else if (line.includes('|') || bullet.test(line)) {
      flush();
      paragraph.push(line);
      if (line.includes('|')) flush();
    } else paragraph.push(line);
  }
  flush();
  return { units, populated, endpointSections };
}

// `1000` is also written `1,000`.
const grouped = (digits) => digits.replace(/\B(?=(?:\d{3})+$)/g, ',?');

function termPattern(term) {
  const literal = /^-?\d+(?:\.0+)?$/.test(term)
    ? `${grouped(term.split('.')[0])}(?:\\.0+)?`
    : term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      // Korean compounds are written with and without a space; a listed plural may be told of one.
      .replace(/(?<=[가-힣])\s*(?=[가-힣])/g, '\\s?').replace(/\s+/g, '\\s+').replace(/^([a-z][a-z\\+ ]*[a-rt-z])s$/i, '$1s?');
  // ASCII identifier punctuation matters, Korean postpositions may immediately
  // follow a literal. A decimal component isn't a standalone numeric default.
  const number = /^-?\d+(?:\.\d+)?$/.test(term);
  return new RegExp(`(?<![a-z0-9_-])${number ? '(?<!\\d[.,])' : ''}${literal}(?![a-z0-9_-])${number ? '(?!\\.\\d|,\\d{3})' : ''}`, 'iu');
}

// Match count + period as one quantity, not two words anywhere in a paragraph.
function ratePattern([count, unit]) {
  const koPeriod = {
    second: '(?:(?:1\\s*)?초)',
    minute: '(?:(?:1\\s*)?분|60\\s*초)',
    hour: '(?:(?:1\\s*)?시간|60\\s*분|3600\\s*초)',
  }[unit];
  const number = `(?<![\\d.,-])${grouped(count)}(?![\\d.])`;
  const ko = `(?:매\\s*${koPeriod}|${koPeriod}\\s*(?:당|마다|에|(?:고정\\s*)?(?:구간|동안)(?:에|당)?))\\s*(?:최대\\s*)?(?:요청\\s*)?${number}\\s*(?:회|건|번)`;
  const each = `${number}\\s*(?:회|건|번)\\s*/\\s*${koPeriod}(?=$|[^가-힣]|[을를이가은는의로으까마에당])`;
  const en = `${number}\\s*(?:requests?\\s*)?(?:per\\s+|/\\s*)(?:one\\s+|1\\s+)?${unit}\\b`;
  // `10 분 동안` is not one minute either.
  return new RegExp(`(?<!\\d\\s*|\\d\\.)${ko}|${each}|${en}`, 'iu');
}

export function missingDocRequirements(requirements, text) {
  const { units, populated, endpointSections } = docEvidence(text);
  return requirements.filter(({ kind, terms }) => {
    if (kind === 'heading') return !populated.has(headingKey(terms[0]));
    if (kind === 'rate') {
      const pattern = ratePattern(terms);
      return !units.some(unit => [...unit.matchAll(new RegExp(pattern, 'giu'))].some(match => {
        const tail = unit.slice(match.index + match[0].length);
        return !/^(?:이|가|은|는)?\s*(?:아니(?:다|라|고|며|었|에|죠)|아님|아닙니다|아닌)/u.test(tail);
      }));
    }
    if (kind === 'endpoint') {
      const route = `${terms[0]} ${terms.slice(1, -1).join('')}`;
      const outcome = termPattern(terms.at(-1));
      if (endpointSections.get(route)?.some((body) => outcome.test(body))) return false;
    }
    const patterns = terms.map(termPattern);
    return !units.some((unit) => patterns.every((pattern) => pattern.test(unit)));
  });
}
