import { createHash } from 'node:crypto';

const MAX_CASES = 64;
const MAX_ISSUES = 64;
const MAX_TEXT = 256 * 1024;
const MAX_TOKENS = 50_000;
const MAX_VECTOR_BYTES = 8192;
const equality = new Set(['equal', 'strictEqual', 'deepEqual', 'deepStrictEqual']);
const ident = /^[A-Za-z_$][\w$]*$/;
const numeric = /(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const word = /[A-Za-z_$][\w$]*/y;
const bad = () => { throw new SyntaxError('unsupported literal contract'); };

// Only tokenize the subset we can distinguish unambiguously. An opaque tail is
// reported rather than treating regexp/template contents as assertion calls.
function lex(source) {
  const tokens = [];
  let at = 0, line = 1;
  const step = () => {
    const ch = source[at++];
    if (ch === '\n' || ch === '\r' && source[at] !== '\n' || ch === '\u2028' || ch === '\u2029') line++;
    return ch;
  };
  while (at < source.length) {
    const start = at, row = line, ch = step();
    if (/\s/.test(ch)) continue;
    if (ch === '/' && source[at] === '/') {
      while (at < source.length && !/[\n\r\u2028\u2029]/.test(source[at])) at++;
      continue;
    }
    if (ch === '/' && source[at] === '*') {
      at++;
      while (at < source.length && !source.startsWith('*/', at)) step();
      if (at === source.length) return { tokens, stop: row };
      at += 2;
      continue;
    }
    if (tokens.length >= MAX_TOKENS) return { tokens, stop: row };
    if (ch === '/') {
      // A slash in an expression-start position is a regexp. Elsewhere the
      // lexical goal depends on the JS grammar: don't guess and mint vectors.
      const prev = tokens.at(-1)?.text;
      if (prev !== undefined && !['(', '[', ',', ':', '=', 'return', 'throw', ';'].includes(prev)) return { tokens, stop: row };
      let bracket = false, closed = false;
      while (at < source.length) {
        const c = step();
        if (/[\n\r\u2028\u2029]/.test(c)) break;
        if (c === '\\' && at < source.length) { step(); continue; }
        if (c === '[') bracket = true;
        if (c === ']') bracket = false;
        if (c === '/' && !bracket) { closed = true; break; }
      }
      if (!closed) return { tokens, stop: row };
      while (at < source.length && /[a-z]/i.test(source[at])) at++;
      tokens.push({ text: source.slice(start, at), type: 'opaque', line: row });
      continue;
    }
    let type = 'punct';
    if (ch === '"' || ch === "'" || ch === '`') {
      let closed = false;
      while (at < source.length) {
        const c = step();
        if (c === ch) { closed = true; break; }
        if (c === '\\' && at < source.length) { step(); continue; }
        if (ch === '`' && c === '$' && source[at] === '{' || ch !== '`' && /[\r\n]/.test(c)) break;
      }
      if (!closed) return { tokens, stop: row };
      type = ch === '`' ? 'opaque' : 'string';
    } else if (/[A-Za-z_$]/.test(ch)) {
      word.lastIndex = start; word.exec(source); at = word.lastIndex; type = 'word';
    } else if (/\d/.test(ch)) {
      numeric.lastIndex = start; numeric.exec(source); at = numeric.lastIndex; type = 'number';
    }
    tokens.push({ text: source.slice(start, at), type, line: row });
  }
  return { tokens, stop: null };
}

function decodeString(text) {
  if (text.length > MAX_VECTOR_BYTES) bad();
  // Decode just the JSON escapes plus escaped single quotes, never JS source.
  let result = '';
  const escapes = { '"': '"', "'": "'", '/': '/', '\\': '\\', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
  for (let i = 1; i < text.length - 1; i++) {
    if (text[i] !== '\\') { result += text[i]; continue; }
    const c = text[++i];
    if (Object.hasOwn(escapes, c)) result += escapes[c];
    else if (c === 'u' && /^[\da-f]{4}$/i.test(text.slice(i + 1, i + 5))) {
      result += String.fromCharCode(parseInt(text.slice(i + 1, i + 5), 16)); i += 4;
    } else bad();
  }
  return result;
}

function parseCase(tokens, start, end, feature, method) {
  let i = start, nodes = 0;
  const take = (s) => i < end && tokens[i].text === s && (++i, true);
  const need = (s) => { if (!take(s)) bad(); };
  function list(close, item) {
    const values = [];
    if (!take(close)) for (;;) {
      values.push(item());
      if (take(close)) break;
      need(',');
      if (take(close)) break;
    }
    return values;
  }
  function value(depth) {
    if (++nodes > 512 || depth > 24 || i >= end) bad();
    if (take('[')) return list(']', () => value(depth + 1));
    if (take('{')) {
      const keys = new Set();
      const pairs = list('}', () => {
        const t = tokens[i++];
        const key = t?.type === 'word' ? t.text : t?.type === 'string' ? decodeString(t.text) : bad();
        if (key === '__proto__' || keys.has(key)) bad();
        keys.add(key); need(':'); return [key, value(depth + 1)];
      });
      return Object.fromEntries(pairs);
    }
    if (take('null')) return null;
    if (take('true')) return true;
    if (take('false')) return false;
    const negative = take('-'), t = tokens[i++];
    if (!negative && t?.type === 'string') return decodeString(t.text);
    if (t?.type !== 'number') bad();
    const n = Number((negative ? '-' : '') + t.text);
    if (!Number.isFinite(n) || Object.is(n, -0)) bad();
    return n;
  }
  const throwing = method === 'throws';
  if (throwing) { need('('); need(')'); need('='); need('>'); }
  need(feature); need('(');
  const args = list(')', () => value(0));
  const data = { args };
  if (throwing) data.error = true;
  else { need(','); data.expected = value(0); }
  if (take(',') && i < end) {
    // An error matcher is substantive evidence, not a generic throw contract.
    if (throwing || tokens[i++].type !== 'string') bad();
    take(',');
  }
  if (i !== end) bad();
  return data;
}

function terms(s) {
  return s.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z\d]+/g) ?? [];
}

export function extractContract(files, feature) {
  const cases = [], unresolved = [], rules = [];
  const result = { cases, unresolved, rules };
  const issue = (path, line, reason) => unresolved.push({ path, line, reason });
  if (typeof feature !== 'string' || !feature.trim() || feature.length > 256 || !Array.isArray(files)) {
    issue('', 1, '계약 검사 입력이 올바르지 않다'); return result;
  }
  feature = feature.trim();
  const named = ident.test(feature), keywords = new Set(terms(feature));
  const matches = t => t.type === 'word' && (named ? t.text === feature : terms(t.text).some(k => keywords.has(k)));
  outer: for (const file of files) {
    if (unresolved.length >= MAX_ISSUES) break;
    const path = file?.path;
    if (typeof path !== 'string' || path.length > 1024 || typeof file.text !== 'string') {
      issue('', 1, '원본 기록이 올바르지 않다'); continue;
    }
    if (!/\.(?:[cm]?[jt]s)$/i.test(path)) continue;
    if (file.text.length > MAX_TEXT) { issue(path, 1, '원본 검사 크기 한도를 넘었다'); continue; }
    const { tokens, stop } = lex(file.text);
    const legacy = tokens.some((token, index) => token.text === 'assert'
      && ((tokens[index-1]?.text === 'import' && tokens[index+1]?.text === 'from'
          && /^['"](?:node:)?assert['"]$/.test(tokens[index+2]?.text))
        || (tokens[index+1]?.text === '=' && tokens[index+2]?.text === 'require'
          && /^['"](?:node:)?assert['"]$/.test(tokens[index+4]?.text) && tokens[index+6]?.text !== '.')));
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].text !== 'assert') continue;
      let open = i + 1, method = '';
      if (tokens[open]?.text === '.') { method = tokens[open + 1]?.text; open += 2; }
      if (tokens[open]?.text !== '(') continue;
      let end = open + 1, level = 1, relevant = false;
      for (; end < tokens.length; end++) {
        const t = tokens[end];
        if (t.text === '(') level++;
        else if (t.text === ')' && --level === 0) break;
        if (matches(t)) relevant = true;
      }
      if (relevant) {
        const line = tokens[i].line;
        try {
          if (!named || end === tokens.length || tokens[i - 1]?.text === '.' || !equality.has(method) && method !== 'throws') bad();
          const data = parseCase(tokens, open + 1, end, feature, method);
          if (legacy && (method === 'equal' || method === 'deepEqual')) {
            if (method === 'deepEqual' || typeof data.expected === 'object' && data.expected !== null) bad();
            data.loose = true;
          }
          // The adapter receives literal insertion order. Only the ID uses sorted keys.
          const key = JSON.stringify([feature, data], (_, v) =>
            v && typeof v === 'object' && !Array.isArray(v)
              ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
          if (Buffer.byteLength(key) > MAX_VECTOR_BYTES) bad();
          const id = createHash('sha256').update(key).digest('hex');
          // The adapter reports one observation per semantic ID. Keep its first source location.
          if (!cases.some(c => c.id === id)) {
            if (cases.length >= MAX_CASES) { issue(path, line, '사례 수 한도에 닿았다'); break outer; }
            cases.push({ id, path, line, ...data });
          }
        } catch (err) {
          if (!(err instanceof SyntaxError)) throw err;
          issue(path, line, named ? '지원하지 않는 단언이거나 데이터가 아닌 식이다' : '기능 용어는 사람이 직접 대응시켜야 한다');
          if (unresolved.length >= MAX_ISSUES) break outer;
        }
      }
      i = end;
    }
    if (stop !== null) issue(path, stop, '해석할 수 없는 구문이거나 토큰 한도에 닿았다. 나머지 원본은 검사하지 않았다');
  }
  if (unresolved.length >= MAX_ISSUES) unresolved[MAX_ISSUES - 1].reason = '미해석 단언 한도에 닿았다. 검사가 완전하지 않다';
  const normal = cases.filter(c => !c.error).length;
  if (normal) rules.push(`리터럴 입력/출력 예시 ${normal}개`);
  if (normal !== cases.length) rules.push(`예외 예시 ${cases.length - normal}개`);
  if (cases.some(c => c.args.some(a => Array.isArray(a) && !a.length))) rules.push('빈 배열 입력을 다룬다');
  return result;
}
