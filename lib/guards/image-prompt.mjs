// Image-prompt lint: the house rules for a prompt that is pasted into an image model as it stands.
// The job LAZYANTIGRAVITY's image-prompt skill did; the rules are written anew and cover the
// labelled form only (playbooks/image-prompt.md). Pattern checks, no model call.

const SECTIONS = ['Scene', 'Camera', 'Lighting', 'Color grading', 'Texture/Medium'];
const TEXT_SECTION = 'Text-in-image';
const AR = /\bAR\s+(\d+)\s*:\s*(\d+)/g;
const HEX = /#[0-9A-Fa-f]{6}(?![0-9A-Fa-f])/g;
// Tags from tag-list models: they ask for nothing a renderer can draw.
const QUALITY_TAGS = /\b(masterpiece|best[ _]quality|[48]k|uhd|trending on artstation|(?:ultra|hyper)[- ]?detailed|highly detailed|intricate details?|sharp focus|award[- ]winning|raw photo|octane render|unreal engine)\b/gi;
// An image model draws what a prompt names, so naming a thing to leave it out puts it in.
const NEGATIVE = /\b(?:no|not|none|nothing|never|without|avoid(?:s|ing)?|exclud(?:e|es|ing)|free of|devoid of|don['’]t|doesn['’]t|isn['’]t|aren['’]t)\s+[A-Za-z][A-Za-z'-]*/gi;
const GUARD = /또렷|가독|한 번씩만|legible|appears? once/i;
// The one place a negative earns its keep: fixed guards against stray lettering, and only beside
// copy that is really drawn.
const TEXT_GUARDS = /\b(?:verbatim, no extra characters|no (?:extra (?:text|words)|duplicate text|invented glyphs|watermark|logo))\b/gi;

const LABEL = new RegExp(`^[ \\t]*(${[...SECTIONS, TEXT_SECTION].join('|')})[ \\t]*:`, 'gm');
const QUOTE = /"([^"\n]+)"|“([^”\n]+)”/g;
const quoted = text => [...text.matchAll(QUOTE)].map(m => (m[1] ?? m[2]).replace(/\s+/g, ' ').trim()).filter(Boolean);

// Keep continuation lines with their label. Only quoted copy inside a
// lettering section is exempt from checks on rendering instructions.
function sections(text) {
  const labels = [...text.matchAll(LABEL)];
  const filled = new Set();
  let instructions = text.slice(0, labels[0]?.index), lettering = false;
  for (const [index, match] of labels.entries()) {
    const body = text.slice(match.index + match[0].length, labels[index + 1]?.index);
    if (body.trim()) filled.add(match[1]);
    if (match[1] === TEXT_SECTION) lettering = true;
    instructions += match[0] + (match[1] === TEXT_SECTION ? body.replace(QUOTE, ' ') : body);
  }
  return { filled, instructions, lettering };
}
const unique = (items) => [...new Set(items)];

export function lintImagePrompt(raw) {
  const text = String(raw ?? '').replace(/^\uFEFF/, '').trim();
  const errors = [];
  const warnings = [];
  const error = (id, message) => errors.push({ id, message });
  const warn = (id, message) => warnings.push({ id, message });
  if (!text) {
    error('empty', '프롬프트가 비어 있다');
    return { ok: false, errors, warnings };
  }

  const ratios = [...text.matchAll(AR)];
  const last = ratios.at(-1);
  if (!last || last.index + last[0].length !== text.length || !/[1-9]/.test(last[1]) || !/[1-9]/.test(last[2])) {
    error('ar-end', '맨 끝에 양의 정수로 `AR 가로:세로`를 쓴다. 예: `AR 3:4`. 그 뒤에는 아무것도 두지 않는다');
  }
  if (ratios.length > 1) error('ar-once', `\`AR\` 토큰이 ${ratios.length}개다. 맨 끝에 하나만 둔다`);
  if (text.startsWith('[')) error('head-bracket', '맨 앞 대괄호 머리를 뺀다. 비율은 끝의 `AR`로, 픽셀 크기는 호출 인자로 준다');
  const slots = unique(text.match(/\[[A-Z_]{3,}\]/g) ?? []);
  if (slots.length) error('slot', `채우지 않은 자리표가 남았다: ${slots.join(', ')}`);
  const flags = unique(text.match(/(?<![\w-])--[a-z][a-z-]*/g) ?? []);
  if (flags.length) error('flag', `명령줄 꼴 플래그를 쓰지 않는다: ${flags.join(', ')}`);
  if (/\([^()\n]*:\s*\d*\.\d+\s*\)/.test(text)) error('weight', '`(낱말:1.3)` 꼴 가중치를 쓰지 않는다. 중요한 것은 앞쪽에 풀어 적는다');
  const { filled, instructions, lettering } = sections(last ? text.slice(0, last.index) : text);
  const tags = unique((instructions.match(QUALITY_TAGS) ?? []).map((tag) => tag.toLowerCase()));
  if (tags.length) error('quality-tag', `품질 태그를 뺀다: ${tags.join(', ')}. 원하는 결과를 구체로 적는다`);
  if (/\bNegative(?:\s+prompt)?\s*:/i.test(text)) error('negative-section', '`Negative:` 절을 두지 않는다. 원하는 상태로 바꿔 적는다');
  // "negative space" is a layout term, and a flag already reported is not a second finding.
  const copies = quoted(text);
  // The copy itself ("NO ENTRY") is lettering to draw, not an instruction.
  const scanned = text.replace(QUOTE, ' ').replace(/negative\s+space/gi, '').replace(/--[a-z][a-z-]*\s+\S+/g, '');
  const negatives = unique(((copies.length ? scanned.replace(TEXT_GUARDS, '') : scanned).match(NEGATIVE) ?? []).map((hit) => hit.toLowerCase()));
  if (negatives.length) error('negative', `영어 부정문을 쓰지 않는다: ${negatives.slice(0, 5).join(', ')}. 빼려는 것 대신 있어야 할 상태를 적는다`);
  const colours = unique((text.match(HEX) ?? []).map((hex) => hex.toUpperCase()));
  if (colours.length < 3 || colours.length > 5) error('hex-count', `\`#RRGGBB\` 색이 ${colours.length}개다. 3~5개를 적는다`);
  const missing = SECTIONS.filter((name) => !filled.has(name));
  if (missing.length) error('section', `라벨이나 본문이 없다: ${missing.map((name) => `\`${name}:\``).join(', ')}`);

  if (lettering && !copies.length) error('text-quote', `\`${TEXT_SECTION}:\`이 있는데 큰따옴표로 묶은 문구가 없다. 찍힐 글자는 큰따옴표 안에 그대로 적는다`);
  const repeated = unique(copies.filter((copy, index) => copies.indexOf(copy) !== index));
  if (repeated.length) error('text-dup', `같은 문구를 두 번 적었다: ${repeated.join(' / ')}. 적은 만큼 그려진다`);
  const mixed = copies.find((copy) => /[가-힣]/.test(copy) && /[A-Za-z]/.test(copy));
  if (mixed) warn('text-mixed', `한 문구에 한글과 영문이 섞였다: "${mixed}". 언어마다 문구를 나눈다`);
  if (copies.length && !GUARD.test(text)) warn('text-guard', '글자가 있는데 "모든 글자는 한 번씩만, 또렷하게" 같은 문장이 없다');
  if ([...text].length < 220) warn('short', '짧다. 장면, 구도, 빛, 색, 재질을 더 구체로 적는다');
  return { ok: errors.length === 0, errors, warnings };
}
