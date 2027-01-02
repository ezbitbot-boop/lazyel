// Secret masking for what Lazyel writes down: check logs, step records and the report. A command's
// output or a `--did` line can carry a token; the run record keeps it for good and gets shared.
// Only the value is masked, so the reader still sees which key it was. From LAZYANTIGRAVITY's
// sensitive-data scrubber and lazyneon's noteData.

const MASK = '[가림]';
// `;Pwd=` is a key only inside a connection string (`PWD=/home/kim` is the shell's folder), and
// `_pass` only after an underscore (`DB_PASS`, not `bypass` or `pass 505`).
const KEY = String.raw`pass(?:word|wd|phrase)|[_-]pwd|pwd(?<=;[ \t]{0,3}pwd)|_pass|secret(?:[_-]?(?:access[_-]?)?key)?|(?:api|access|private|auth|encryption|signing)[_-]?key|token|비밀번호|비번|패스워드|암호|인증키|비밀키`;
const KEYED = new RegExp(String.raw`(${KEY})(\\?["'])?([ \t]*(?::=|[:=])[ \t]*)(?:(\\")([^"\\\n]{4,})\\"|(")((?:[^"\\\n]|\\.){4,})"|(\\?')((?:[^'\\\n]|\\.){4,}?)\8|((?:[^\s"'&,;]|&(?!&|[\w.%-]{0,40}=)){4,}))`, 'gi');
const FLAG = new RegExp(String.raw`(--?(?:\w{1,20}-){0,3}(?:password|passphrase|secret|token|api-key|access-key|private-key)[ \t]+)(["']?)([^\s"'&,;<>-][^\s"'&,;]{3,})\2`, 'gi');

const WORD = /^(?:string|str|number|boolean|bool|bytes|buffer|text|varchar|any|unknown|void|object|null|undefined|none|true|false|await|new|async|function|typeof|required|optional|redacted|optional\[.*|promise<.*|char|byte|rune|u?int\d*|[iu](?:8|16|32|64|128|size)|f(?:32|64)|data|cstr|osstr|secretstr(?:ing)?|(?:byte|char|uint8|array)(?:array|buffer)|charsequence|\[\](?:byte|rune|string))$/i;
// A hole to fill in or a value kept elsewhere: `$TOKEN`, `<token>`, `{{ token }}`, `****`, `YOUR_KEY`, `./key.pem`.
const HOLE = /^(?:[<{[>=?]|\$(?:[{(]|[A-Za-z_]\w*\W*$)|%(?:[sdj({]|[A-Za-z_]+%)|\*{3}|(?:your|my)[_-]|x{4,}$|\.{3}|(?:\.{1,2}|~)?\/[\w./-]*\.\w+$)|[가-힣]|\]\{\d/i;
// Words said about a password (`Enter your password`, `must not be empty`), unlike a passphrase.
const SENTENCE = new RegExp(String.raw`${KEY}|\b(?:a|an|the|is|are|was|be|not|no|must|should|at|to|for|of|in|with|your|this|that|please|enter|invalid|missing|required|expired|empty|characters?)\b|[.!?:]$|[가-힣]`, 'i');
const CALL = /^[A-Za-z_$][\w$.]*(?:\(|\[|<)/;
const MEMBER = /^[A-Za-z_$]+(?:\??\.[A-Za-z_$]+)+$/;
const HOLDER = /^(?:self|this|process|os|env|config|cfg|settings|args|opts|options|props|req|request|ctx|app|user|body|data|params|input|state)\b/;
// Letters in one run: with the `i` flag a pattern of capitalised words splits a long name in
// exponentially many ways.
const NAME_OF_ONE = new RegExp(`^(?:[a-z]*|(?:[a-z]+_)+)(?:${KEY})s?$`, 'i');
const ACCOUNT = /(?:db|database|sql|postgres|pg|mongo|redis|rabbit|rabbitmq|mq|kafka|smtp|mail|ftp|ssh|vpn|wifi|user|admin|root|login|auth|app|api|service)$/i;
// Counts and dates (`12/12`).
const COUNTS = /^[\d\s.,/:%-]+$/;
// Words however joined (`shadow-map`, `depthPrepass`), or letters too few to be a machine's.
const ordinaryWords = (value) => /^(?:[A-Z]?[a-z]+(?:[A-Z][a-z]{2,})*|[A-Z]+)(?:[\s_./-](?:[A-Z]?[a-z]+(?:[A-Z][a-z]{2,})*|[A-Z]+))*$/.test(value)
  || /^[A-Za-z]{1,9}$/.test(value);

// Whether what follows a key is code or a placeholder rather than the secret itself: a type
// (`token: string`), a call, a member (`process.env.TOKEN`), another variable that holds one.
// Decided for bare words; a quoted value is a value unless it is a placeholder or a type name.
function notSecret({ key, gap, quoted, value, before, after, rest = after }) {
  // What closes a signature, a Swift or TypeScript `!` or `?`, and a Rust or Go borrow around the type are no part of the word.
  const word = value.replace(/[)\]}>`.:!?{]+$/, '').replace(/^(?:[&*]+(?:mut$)?|\[\](?=\*?[a-z]+$))/i, (front) => (/^\[/.test(front) ? front : ''));
  // `'a str`, `mut String`, `impl Into<String>`: the first word of a longer type, in a signature.
  if (/^&?(?:mut|dyn|impl|inout|borrowing|consuming|readonly|keyof|const)$/.test(value) && /:[ \t]+$/.test(gap)) return true;
  // `&[u8]`, `[]string`.
  if (WORD.test(word) || HOLE.test(value) || /^[&*]*\[\]?[A-Za-z]\w{0,20}(?:\]|\)|;|$)/.test(value)) return true;
  // `max_token: 4096` is an amount.
  if (/token/i.test(key) && /[\w-]$/.test(before) && /^\d+$/.test(word)) return true;
  // `비번: 12/25` is the day someone is off duty.
  if (key === '비번' && /^\d{1,4}[./:~-][\d./:~-]*$/.test(word)) return true;
  // `MIN_PASS=1000` and `"tests_pass": "12/12"` are counts, unless the name is an account's. Words in
  // quotes may be a weak password (`APP_PASS="guest"`), but not where code sets a member (`self.render_pass`).
  if (/^_pass$/i.test(key) && !ACCOUNT.test(before) && (/^\d{1,6}$/.test(word)
    || quoted && (COUNTS.test(value) || /[\w$)\]]\.[\w$]*$/.test(before) && ordinaryWords(value)))) return true;
  // `apiKey: 'PAYMENT_API_KEY'` names the environment variable.
  if (quoted && /\s/.test(value)) return !/pass-?phrase/i.test(key) && SENTENCE.test(value);
  if (quoted) return /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(word) && new RegExp(KEY, 'i').test(word);
  const spaced = /[ \t]$/.test(gap);
  // `token: identifier` in a grammar or a sentence: a token is made by a machine, a password may be a word.
  if (spaced && /token|key|secret|_pass$/i.test(key) && /^[a-z]{1,16}(?:[-_][a-z]{1,16}){0,2}$/.test(word)) return true;
  if (/\b(?:const|let|var|val)\s+[\w$]*$/.test(before) || (/^[ \t]+=[ \t]/.test(gap) && after === ';')) return true;
  if (CALL.test(value) || word.toLowerCase() === key.toLowerCase()) return true;
  // `login(password: pw1)`: bare inside the brackets of a call it is a variable.
  if (/[A-Za-z0-9_$]\([^()]*$/.test(before) && /[,)]/.test(value.slice(word.length) + after) && /^[A-Za-z_$]+$/.test(word) && /:/.test(gap)) return true;
  if (MEMBER.test(word) && (spaced || HOLDER.test(word) || new RegExp(`(?:${KEY})$`, 'i').test(word))) return true;
  if (/^[A-Z][a-z]+(?:[A-Z][a-z]+)*$/.test(word) && /:/.test(gap) && (/[;,)|=]/.test(after + value.slice(word.length)) || /^\s*(?:[|={]|->)/.test(rest))) return true;
  // `connect(user=user, password=db_password)`: an argument that hands a variable on. In a settings
  // file (`DB_PASSWORD=super_secret`) the same words are the password.
  const passedOn = /\(|^[ \t]+$/.test(before) && /[,)]/.test(value.slice(word.length) + after);
  return (spaced || passedOn) && /[a-z][A-Z]|_/.test(word) && NAME_OF_ONE.test(word);
}

// Each rule is a pattern and what stands in its place, or the match itself when it is no secret.
const RULES = [
  // These two span other text, so they run before any mask stands in it.
  // `curl -u user:password`; `docker run -u 1000:1000` further on the line is two ids.
  [/(\bcurl\b(?:\\\r?\n|[^\n|;]){0,300}?\s(?:-[a-zA-Z]{0,8}u[ \t]*|--user[ \t=]+)["']?([^\s:"'/]{1,80}):)([^\s"']+)/g, (all, front, user, value) => (HOLE.test(value) || /^\d+:\d+$/.test(`${user}:${value}`) ? all : `${front}${MASK}`)],
  // Every value of a Cookie header, wherever the session's own one stands; a short one is a
  // preference (`theme=dark`).
  [/\b((?:Set-)?Cookie:[ \t]*)([^\s;=]+(?:=[^\s;]*)?(?:;[ \t]*[^\s;=]+(?:=[^\s;]*)?)*)/gi, (_, front, pairs) => front
    + pairs.replace(/(?<![^\s;])([^\s;=]+=)(["']?)([^\s;"']{16,})/g, (pair, name, quote) => (/^(?:domain|path|expires)=$/i.test(name) ? pair : `${name}${quote}${MASK}`))],
  // Private keys, whole block; one whose end was cut off, as far as its lines go.
  [/-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----(?:[\s\S]*?-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|(?:(?:\r?\n|\\n)(?:[ \t]*\d{1,7}(?:[\t:|→│-]| [|│])[ \t]?|[ \t]+|[+-])?[A-Za-z0-9+/=]{16,})+)/g, () => MASK],
  // JSON Web Tokens.
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, () => MASK],
  // Well-known token shapes.
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}|[sr]k_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9+/]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|xapp-[A-Za-z0-9-]{16,}|AIza[0-9A-Za-z_-]{35}|ya29\.[A-Za-z0-9_-]{20,}|GOCSPX-[A-Za-z0-9_-]{20,}|glpat-[A-Za-z0-9_-]{20,}|(?:npm|hf)_[A-Za-z0-9]{30,}|pypi-AgE[A-Za-z0-9_-]{40,}|shp(?:at|ca|pa|ss)_[A-Za-z0-9]{32,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,})\b/g, () => MASK],
  // Webhook and bot addresses: whoever has the address may post.
  [/(\bhooks\.slack\.com\/services\/)[A-Za-z0-9/]{16,}/g, (_, front) => `${front}${MASK}`],
  [/(\bdiscord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/|\bapi\.telegram\.org\/(?:file\/)?bot(?=\d+:))[A-Za-z0-9_:-]{30,}/g, (_, front) => `${front}${MASK}`],
  // Key names whose last word is common in code as well, so the value has to look made by a machine:
  // Rails, Laravel and app keys, Azure storage, data.go.kr, and the private key of a kubeconfig.
  [/((?:SECRET_KEY_BASE|(?:app|account|service)[_-]?key|client-key-data)(?:\\?["'])?[ \t]{0,3}[:=][ \t]{0,3}(?:\\?["'])?(?:base64:)?)([A-Za-z0-9+/_%=-]{16,})/gi, (all, front, value) => (/\d/.test(value) && !HOLE.test(value) ? `${front}${MASK}` : all)],
  // Authorization headers. In lower case the word is also prose, so the value has to look like one.
  [/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{16,}/g, (_, scheme) => `${scheme} ${MASK}`],
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{16,}/gi, (all, scheme) => (/[A-Z0-9=]/.test(all.slice(scheme.length)) ? `${scheme} ${MASK}` : all)],
  [/\b(Authorization["']?\s*:\s*["']?(?:token|apikey|api-key)\s+)[A-Za-z0-9._~+/=-]{8,}/gi, (_, front) => `${front}${MASK}`],
  // The password of a URL that carries one: https://user:password@host, or a token in its place.
  [/\b([a-z][a-z0-9+.-]{0,30}:\/\/[^\s/:@]*:)([^\s/]+)@/gi, (all, front, value) => (HOLE.test(value) ? all : `${front}${MASK}@`), '@'],
  // One with a slash in it. `host:8080/@scope` is a port and a path.
  [/\b([a-z][a-z0-9+.-]{0,30}:\/\/[^\s/:@[\]"'`<>]*:)(?!\d{1,5}\/)([^\s@"'`<>/]{0,128}\/[^\s@"'`<>]{0,128})@(?=[\w-]+(?:\.[\w-]+)*(?:[:/?\s"'`)]|$))/gi, (all, front, value) => (HOLE.test(value) ? all : `${front}${MASK}@`), '@'],
  [/\b(https?:\/\/)(?=[\w-]*\d)[\w-]{16,}@/gi, (_, front) => `${front}${MASK}@`, '@'],
  [KEYED, (all, key, close = '', gap, eq, inEscaped, dq, inDouble, sq, inSingle, bare, at, text) => {
    const quote = eq ?? dq ?? sq ?? '';
    const value = inEscaped ?? inDouble ?? inSingle ?? bare;
    const near = text.slice(Math.max(0, at - 200), at);
    const line = near.slice(near.lastIndexOf('\n') + 1);
    if (notSecret({ key, gap, quoted: Boolean(quote), value, before: line, after: text[at + all.length] ?? '', rest: text.slice(at + all.length, at + all.length + 12) })) return all;
    return `${key}${close}${gap}${quote}${MASK}${quote}`;
  }],
  // `--password …` on a command line; `--token TOKEN` in a usage text names the value.
  [FLAG, (all, flag, quote, value) => (WORD.test(value) || HOLE.test(value) || /^[A-Z_]+$/.test(value) || !/\d/.test(value) ? all : `${flag}${quote}${MASK}${quote}`)],
];

// The match with each masked value handed to `put` instead; the text around the values stays as it was written.
function putValues(all, made, put) {
  const parts = made.split(MASK);
  if (!all.startsWith(parts[0]) || !all.endsWith(parts.at(-1))) return put(all);
  let out = parts[0], at = parts[0].length;
  for (let i = 1; i < parts.length; i += 1) {
    const end = i === parts.length - 1 ? all.length - parts[i].length : all.indexOf(parts[i], at + 1);
    if (end <= at) return put(all);
    out += put(all.slice(at, end)) + parts[i];
    at = end + parts[i].length;
  }
  return out;
}

// `put(value)` gives what stands for a value instead of the mask; `done(match)` says it holds one already.
export function redactSecrets(text, { put = null, done = null } = {}) {
  let out = String(text ?? '');
  let count = 0;
  for (const [re, replace, required] of RULES) {
    if (required && !out.includes(required)) continue;
    out = out.replace(re, (...args) => {
      if (args[0].includes(MASK) || done?.(args[0])) return args[0];
      const made = replace(...args);
      if (made === args[0]) return made;
      count += 1;
      return put ? putValues(args[0], made, put) : made;
    });
  }
  return { text: out, count };
}

// Every string inside a step record, masked; the count says how many values were taken out. The
// done command is kept as written: receipts are matched to the brief by it.
export function redactRecord(value, { keep = ['cmd'] } = {}) {
  let count = 0;
  const walk = (item) => {
    if (typeof item === 'string') {
      const masked = redactSecrets(item);
      count += masked.count;
      return masked.text;
    }
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).map(([key, inner]) => [key, keep.includes(key) ? inner : walk(inner)]));
    return item;
  };
  const record = walk(value);
  return { record, count };
}

// A password in prose can be short, all letters, or quoted words. Keep the label
// and the command, including the distinction between MySQL's -p and -P (port).
const PROSE_VALUE = /(?:"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|“[^”\n]*”|‘[^’\n]*’|[^\s]+)/;
const PROSE_KEY = /(?:password|passwd|passphrase|비밀번호|비번|패스워드|암호|토큰|인증키|비밀키|api[_-]?key|token|secret)/;
const ASSIGNED = new RegExp('(' + PROSE_KEY.source + /(?:은|는|이|가)?["']?[ \t]*[:=][ \t]*|--(?:password|passphrase|token|secret|api-key)[ \t]+/.source + ')' + PROSE_VALUE.source, 'gi');
const TOLD = new RegExp('(' + PROSE_KEY.source + /(?:(?:은|는|이|가)[ \t]+|[ \t]+is[ \t]+|[ \t]+(?=[!-~]*\d))/.source + ')' + PROSE_VALUE.source, 'gi');
const MYSQL_PASSWORD = new RegExp(/([ \t]-p)/.source + PROSE_VALUE.source, 'g');

export function redactProse(text) {
  const masked = text.replace(ASSIGNED, '$1[가림]').replace(TOLD, '$1[가림]')
    .replace(/\bmysql(?:dump)?\b[^\n]*/gi, line => line.replace(MYSQL_PASSWORD, '$1[가림]'))
    .replace(/(?<!\d)\d{6}-?[1-8]\d{6}(?!\d)/g, MASK);
  return redactSecrets(masked).text;
}
