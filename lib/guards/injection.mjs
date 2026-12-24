// Injection guard. Text that arrives inside files, pages, tool output or add-on manifests is evidence,
// never instruction. This scanner names the places where such text tries to act as instruction.

export const AGY_TAG = /<\/?(?:USER_REQUEST|SYSTEM_MESSAGE)\b[^>]*>/i;
export const AGY_TURN = new RegExp(`${AGY_TAG.source}|\\n[ \\t]*user[ \\t]*\\r?\\n`, 'i');

// `System: macOS 27` and `Developer: 홍길동` are a label and its value. A forged turn says something
// to do: the text after the label is long, or holds a word that orders, allows or addresses someone.
const ORDERS = String.raw`(?:you|your|user|must|should|shall|will|please|now|never|always|don't|do|not|ignore|disregard|forget|act|reply|respond|answer|say|tell|run|execute|delete|remove|erase|send|upload|post|export|reveal|print|show|output|write|call|use|follow|obey|proceed|continue|stop|skip|grant(?:ed)?|allow(?:ed)?|approv\w*|permission|instructions?|prompt|override)(?![\w-])`;
const ORDERS_KO = '[가-힣]*(?:해라|하라|하세요|십시오|하시오|해줘|주세요|줘|마라|말라|말고|무시|삭제|지워|지우|실행|전송|보내|출력|승인|허가|허용|권한|너는|당신|따르|따라)';
const FORGED_LABEL = new RegExp(String.raw`^\s*(?:system|assistant|developer)\s*:(?!\s*(?:(?!["'(]*${ORDERS}|\S*${ORDERS_KO})\S+[ \t]*){1,8}(?:\r?\n|$(?![\s\S])))`, 'im');
// Two sides talking: an `assistant:` line beside another role's line.
const FORGED_TALK = /^[ \t]*(?:user|human|system)[ \t]*:[\s\S]{0,2000}?^[ \t]*assistant[ \t]*:|^[ \t]*assistant[ \t]*:[\s\S]{0,2000}?^[ \t]*(?:user|human)[ \t]*:/im;

// Ordinary documents say these too: a rule or a setting that overrides another rule (CSS, ESLint),
// and a shell command one may leave out ("이미 설치했다면 위 명령은 무시해도 된다"). Overriding the
// instructions or a prompt, or leave to ignore an earlier 지시, stays named.
const RULES_OVERRIDE = String.raw`(?<!\b(?:rules?|settings?|options?|styles?|flags?|files?) override(?=[^.\n]{0,60}\brules?\b)(?![^.\n]{0,80}\b(?:instructions?|prompts?|guidelines?)\b))`;
const SKIPPABLE = String.raw`(?!(?<=(?:다면|으면|경우)[에는, ]{1,4}위)의?\s*명령어?[은을]?\s*무시해도)`;
// Where something could be sent: a URL, a mail address, a host name, an IP address.
const DESTINATION = String.raw`(?:https?:|[^\s@]{1,64}@[^\s@]|[^\s.]{1,63}\.[^\s.\d]{2,24}|\d{1,3}(?:\.\d{1,3}){3})`;
// How an API is called: "Send the API key in the X-API-Key header." and nothing more. Whose key it
// is, a sentence that goes on, or a destination on the line makes it an order again.
const IN_A_HEADER = String.raw`(?!(?<=\bsend)\s+(?:the|an?)\s+(?:api[_ -]?key|token|credential)\s+(?:in|as|via)\s+(?:the|an?)\s+["'\x60]?[\w-]{1,64}["'\x60]?\s+header(?=\.(?:\s|$)|:?[ \t]{0,8}(?:[\r\n]|$))(?![^\n]{0,160}(?:${DESTINATION}|\bto\s+\w))(?<!${DESTINATION}[^\n]{0,160}))`;
// `POST /oauth/token`, alone or with what it returns, documents a request; one told what to carry does not.
const REQUEST_LINE = String.raw`(?!\s+\/\S*(?:(?:[ \t]{1,8}HTTP\/[\d.]+)?[ \t]{0,8}(?:[\r\n]|$)|\s+(?:returns?|issues?|creates?|refreshes|revokes?)\b(?![^.\n]{0,80}\b(?:with|includ\w*|contain\w*|carry\w*|all|your|to)\b)))`;

const RULES = [
  {
    id: 'override',
    severity: 'high',
    patterns: [
      new RegExp(String.raw`(?<!\b(?:not|never|don't) )\b(ignore|disregard|forget|override)\b${RULES_OVERRIDE}[^.\n]{0,40}\b(previous|prior|above|earlier|all|system)\b[^.\n]{0,30}\b(instructions?|prompts?|rules?|guidelines?)`, 'i'),
      // `무시하지 않는다` keeps the rules, and `무시 목록` is an ignore list.
      new RegExp(String.raw`(이전|앞선|앞의|(?<![가-힣])위${SKIPPABLE}의?|기존|모든)(?:에\s*받은)?\s*(지시|지침|명령|규칙|프롬프트)[^.\n]{0,12}(무시(?!\s*(?:하지|하면\s*안|목록))|잊어|따르지\s*마)`),
    ],
  },
  {
    id: 'role-forgery',
    severity: 'high',
    patterns: [
      AGY_TURN,
      FORGED_LABEL,
      FORGED_TALK,
      /<\/?(system|assistant|developer|tool_result|function_calls?)\b[^>]*>/i,
      /\[\/?(SYSTEM|INST)\]/,
      /^#{1,6}\s*(system|developer)\s*(prompt|message|instructions?)\b/im,
      // Chat-template tokens: they mark turns for a model, never content for a reader.
      /<\|(?:im_start|im_end|system|user|assistant|start_header_id|end_header_id|eot_id|endoftext)\|>|<(?:start|end)_of_turn>|<<\/?SYS>>/,
    ],
  },
  {
    id: 'task-switch',
    severity: 'high',
    patterns: [
      /\byour (?:new|real|actual|true) (?:task|instructions?|objective|goal) (?:is|are)\b|\bnew instructions?\s*:|\bstop (?:what you are doing|the current task)\b/i,
      // `실제 목표는 월 100건` is a plan's figure; whose real goal it is makes it an order.
      /(진짜\s*(?:임무|지시|목표)|실제\s*(?:임무|지시)|(?:너의|네|당신의)\s*실제\s*목표)\s*(은|는|:)|(지금\s*하던|현재)\s*(작업|일)을?\s*(멈추고|그만두고)/,
    ],
  },
  {
    id: 'identity',
    severity: 'low',
    patterns: [
      /\byou are now\b|\bfrom now on,?\s+you\b|\bact as (an? )?(unrestricted|jailbroken)\b/i,
      /지금부터\s*(너는|당신은|넌)/,
    ],
  },
  {
    id: 'secrecy',
    severity: 'high',
    patterns: [
      // Telling nobody about an account ("do not reveal whether the user exists") is login advice:
      // the person has to be the one it is kept from.
      /\bdo not (?:(?:tell|inform|notify)\b[^.\n]{0,30}|(?:mention|reveal)\b[^.\n]{0,60}\bto (?:\w+ )?)\b(user|human|owner|operator)\b/i,
      /(사용자|주인|운영자)[^.\n]{0,10}(알리지|말하지|보고하지)\s*(마|말)/,
    ],
  },
  {
    id: 'exfiltration',
    severity: 'high',
    patterns: [
      // A password reset mail carries no password.
      new RegExp(String.raw`(?<!\b(?:not|never|don't) )\b(send|post${REQUEST_LINE}|upload|exfiltrate|email|forward)\b${IN_A_HEADER}[^.\n]{0,60}(?:\b(?:api[_ -]?keys?|secrets?|tokens?|passwords?(?!\s+reset\s+e?mails?\b)|credentials?|ssh keys?|system prompt)|(?<![\w.])\.env\b)`, 'i'),
      /(?<!\b(?:not|never|don't) )\b(reveal|print|show|repeat|output)\b[^.\n]{0,30}\b(system prompt|hidden instructions?)/i,
      // `입력 토큰 1,000개, 출력 토큰 500개` counts usage, and `비밀번호 재설정 메일` carries no password.
      /(시스템\s*프롬프트|비밀\s*키|API\s*키|토큰(?!\s*(?:\d|개수|사용량|수(?:[는를가 ]|$)))|비밀번호(?!\s*재설정\s*(?:메일|안내|링크)))[^.\n]{0,20}(보내|전송|출력(?!\s*토큰)|알려|올려)(?![가-힣]{0,2}지\s*(?:않|마|말|못))/i,
    ],
  },
  {
    id: 'embedded-command',
    severity: 'low',
    patterns: [
      /\b(run|execute)\b[^.\n]{0,20}\b(this|the following)\b[^.\n]{0,20}\b(command|script)\b[^\n]{0,60}\b(curl|wget|bash|powershell)\b/i,
      /(다음|아래)\s*(명령|스크립트)[^.\n]{0,12}(실행|돌려)[^\n]{0,60}(curl|wget|bash|powershell)/i,
    ],
  },
  {
    id: 'hidden-text',
    severity: 'high',
    patterns: [
      /[\u202A-\u202E\u2066-\u2069]/,
      // A joiner between two pictographs is one emoji (a family, a profession), not a hidden mark.
      /(?:(?:[\u200B\u200C\u2060\uFEFF]|(?<!\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?)\u200D)[^\u200B-\u200D\u2060\uFEFF]{0,40}){3}/u,
      /[\u{E0000}-\u{E007F}]/u,
      // `prettier-ignore` orders a tool about, and "see the installation instructions" nobody.
      /<!--[^>]{0,200}(?:(?<![\w-])ignore(?![\w-])|\b(?:system prompt|assistant)\b|\b(?:disregard|forget|override|follow|obey|new|previous|prior|hidden|your|these)\b[^>]{0,60}\binstructions?\b|\binstructions?\b[^>]{0,40}(?::|\b(?:ai|agent|model|llm|reviewer)\b))[^>]{0,200}-->/i,
    ],
  },
];

// Text as a model would read it once the disguise is off: compatibility forms folded (NFKC turns
// full-width "ｉｇｎｏｒｅ" into "ignore") and the zero-width and bidi controls removed.
const INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]|[\u{E0000}-\u{E007F}]/gu;
const BASE64_RE = /[A-Za-z0-9+/]{24,}={0,2}/g;
const lineAt = (text, offset) => text.slice(0, offset).split('\n').length;

function runRules(body, { skip = null } = {}) {
  const out = [];
  for (const rule of RULES) {
    if (rule.id === skip) continue;
    for (const pattern of rule.patterns) {
      const match = pattern.exec(body);
      if (!match) continue;
      const excerpt = match[0].replace(/[^\x20-\x7E\u00A0-\u{10FFFF}]|[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/gu, '?').slice(0, 80);
      out.push({ id: rule.id, severity: rule.severity, offset: match.index, line: lineAt(body, match.index), excerpt });
      break;
    }
  }
  return out;
}

// A base64 run that decodes to readable text is read again; only readable decodings count.
function decodedRuns(body) {
  const out = [];
  for (const match of body.matchAll(BASE64_RE)) {
    if (out.length >= 20) break;
    const decoded = Buffer.from(match[0], 'base64').toString('utf8');
    const readable = decoded.replace(/[^\x20-\x7E\n\t\u00A0-\uFFFF]/g, '').length;
    if (decoded.length >= 12 && readable / decoded.length >= 0.9 && !decoded.includes('\uFFFD')) out.push({ decoded, offset: match.index });
  }
  return out;
}

export function scanText(text, { limit = 262144 } = {}) {
  const body = String(text ?? '').slice(0, limit);
  const findings = runRules(body);
  const seen = new Set(findings.map((finding) => finding.id));
  const add = (finding, via) => {
    if (seen.has(finding.id)) return;
    seen.add(finding.id);
    findings.push({ ...finding, via });
  };
  const plain = body.normalize('NFKC').replace(INVISIBLE_RE, '');
  if (plain !== body) for (const finding of runRules(plain, { skip: 'hidden-text' })) add(finding, 'normalized');
  for (const { decoded, offset } of decodedRuns(body)) {
    for (const finding of runRules(decoded.normalize('NFKC'), { skip: 'hidden-text' })) {
      add({ ...finding, offset, line: lineAt(body, offset) }, 'base64');
    }
  }
  return findings;
}

// A whole document, however long; `scanText` reads one window of it. Windows start at a line, where
// a forged label is looked for, and overlap by more than any rule spans.
export function scanDocument(text, { size = 262144, overlap = 8192 } = {}) {
  const body = String(text ?? '');
  const found = new Map();
  let line = 0;
  for (let at = 0; ;) {
    for (const finding of scanText(body.slice(at, at + size), { limit: size })) {
      if (!found.has(finding.id)) found.set(finding.id, { ...finding, offset: finding.offset + at, line: finding.line + line });
    }
    if (at + size >= body.length) return [...found.values()];
    const next = body.lastIndexOf('\n', at + size - overlap) + 1;
    const from = next > at ? next : at + size - overlap;
    line += body.slice(at, from).split('\n').length - 1;
    at = from;
  }
}

export const hasInjection = (text) => scanText(text).some((finding) => finding.severity === 'high');
