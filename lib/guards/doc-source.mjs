// A conservative reader of common Python declarations, not an interpreter. Unsupported
// expressions supply no value; in particular, never use an identifier as its own default.
import { posix } from 'node:path';

const options = /\b(?:options?|flags?)\b|옵션|플래그/i;
const environment = /\b(?:environment\s+var(?:iable)?s?|env\s+vars?)\b|환경\s*변수/i;
const defaults = /\bdefaults?\b|기본\s*값/i;
const endpoints = /\b(?:endpoints?|routes?)\b|엔드포인트|라우트/i;
const successes = /\b(?:success(?:ful)?|status\s+codes?)\b|성공|상태\s*코드/i;
const errors = /\berror\s+codes?\b|(?:오류|에러)\s*코드/i;
const secret = /password|passwd|secret|token|credential|(?:^|[-_])(?:api[-_]?)?key(?:s|$|[-_])/i;

function requested(task) {
  const clauses = task.slice(0, 65536).split(/[;\n]|[.!?]\s/).filter(s =>
    !/\b(?:omit|exclude|do not (?:include|document|list)|don't (?:include|document|list))\b|(?:쓰지|적지|언급하지|포함하지)\s*마/.test(s.toLowerCase()));
  const asks = (...patterns) => clauses.some(s => patterns.every(r => r.test(s)));
  return {
    options: asks(options), optionDefaults: asks(options, defaults),
    env: asks(environment), envDefaults: asks(environment, defaults),
    commands: asks(/\bsubcommands?\b|하위\s*명령/i), exits: asks(/\bexit\s+codes?\b|종료\s*코드/i),
    routes: asks(endpoints), success: asks(successes), errors: asks(errors),
    rate: asks(/\b(?:rate limits?|request quotas?)\b|레이트\s*리밋|(?:호출|요청)\s*(?:횟수\s*)?(?:한도|제한)/i),
    headers: asks(/\bheaders?\b|헤더/i),
  };
}

// Replace strings with opaque tokens before recognizing calls. A docstring, comment or
// quoted example can never become a declaration. Join bracketed continuation lines.
function parse(file, text) {
  const strings = [];
  const masked = text.replace(/"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\[^\n]|[^"\\\n])*"|'(?:\\[^\n]|[^'\\\n])*'|#[^\n]*/g, s => {
    if (s[0] === '#') return '';
    if (s.startsWith('"""') || s.startsWith("'''")) return ' ';
    const raw = s.slice(1, -1);
    strings.push(raw.length <= 160 && !/[\\\x00-\x1f\x7f]/.test(raw) ? raw : null);
    return `@${strings.length - 1}@`;
  });
  const lines = [];
  let depth = 0, indent = 0, code = '';
  for (const line of masked.split('\n')) {
    const part = line.trim();
    if (!part) continue;
    if (!depth) indent = line.length - line.trimStart().length;
    code += (code ? ' ' : '') + part;
    for (const ch of part) {
      if ('([{'.includes(ch)) depth++;
      else if (')]}'.includes(ch)) depth--;
    }
    if (depth <= 0) {
      if (depth === 0 && code.length < 32768) lines.push({ indent, code });
      depth = 0; code = '';
    }
  }
  const constants = new Map(), imports = new Map();
  for (const row of lines) {
    if (row.indent) continue;
    const assign = /^([A-Z][A-Z\d_]*)\s*=\s*(.*)$/.exec(row.code);
    if (assign) constants.set(assign[1], constants.has(assign[1]) ? null : assign[2]);
    const imp = /^from ([.\w]+) import ([\w, ]+)$/.exec(row.code);
    if (imp) for (const item of imp[2].split(',')) {
      const [name, alias] = item.trim().split(/\s+as\s+/);
      imports.set(alias ?? name, { from: imp[1], name });
    }
  }
  return { file, strings, lines, constants, imports };
}

function literal(mod, expr) {
  if (/^@\d+@$/.test(expr)) return mod.strings[Number(expr.slice(1, -1))] || null;
  return /^-?\d+(?:\.\d+)?$/.test(expr) ? expr : null;
}

function imported(modules, mod, from, suffix = '') {
  const dots = from.match(/^\.+/)?.[0].length ?? 0;
  const modulePath = [from.slice(dots).replaceAll('.', '/'), suffix].filter(Boolean).join('/') + '.py';
  if (dots) return modules.get(posix.normalize(posix.join(posix.dirname(mod.file), '../'.repeat(dots - 1), modulePath)));
  return modules.get(modulePath);
}

function value(modules, mod, expr) {
  if (!expr) return null;
  if (mod.constants.has(expr)) return literal(mod, mod.constants.get(expr) ?? '');
  const [name, member, extra] = expr.split('.');
  const ref = mod.imports.get(name);
  if (!ref || extra) return literal(mod, expr);
  const other = imported(modules, mod, ref.from, member ? ref.name : '');
  return other && literal(other, other.constants.get(member ?? ref.name) ?? '');
}

function cliAndEnv(modules, mod, ask, add) {
  const envObjects = new Set(['os.environ']);
  for (const { code } of mod.lines) {
    if (ask.options || ask.commands) {
      const call = /^\w+(?:\s*=\s*\w+)?\.(add_argument|add_parser)\((.*)\)$/.exec(code);
      if (call) {
        const args = call[2].split(',').map(s => s.trim()); // quoted commas are masked
        if (ask.commands && call[1] === 'add_parser') {
          const name = literal(mod, args[0]);
          if (name && /^[\w-]+$/.test(name)) add('subcommand', name);
        }
        if (ask.options && call[1] === 'add_argument') {
          const names = [];
          for (const arg of args) {
            const name = literal(mod, arg);
            if (!name || !/^--?[\w][\w.-]*$/.test(name)) break;
            names.push(name);
          }
          // Aliases identify the same option; do not demand every spelling.
          const name = names.find(n => n.startsWith('--')) ?? names[0];
          if (name) {
            const expr = args.find(a => /^default\s*=/.test(a))?.replace(/^default\s*=\s*/, '');
            add('option', name, ask.optionDefaults && !names.some(n => secret.test(n)) ? value(modules, mod, expr) : null);
          }
        }
      }
    }
    if (ask.env) {
      const alias = /^(\w+)\s*=\s*os\.environ(?:\s+if\s+(\w+)\s+is\s+None\s+else\s+\2)?$/.exec(code);
      if (alias) envObjects.add(alias[1]);
      for (const m of code.matchAll(/\b(os\.getenv|(?:\w+\.)*\w+\.get)\(\s*(@\d+@|[A-Z][\w.]*)\s*(?:(,\s*)([^,()]*)\s*\)|\))/g)) {
        if (m[1] !== 'os.getenv' && !envObjects.has(m[1].slice(0, -4))) continue;
        const name = value(modules, mod, m[2]);
        if (name && /^[A-Za-z_]\w*$/.test(name)) add('environment variable', name,
          ask.envDefaults && !secret.test(name) ? value(modules, mod, m[4]?.trim()) : null);
      }
      for (const m of code.matchAll(/\b((?:\w+\.)*\w+)\[\s*(@\d+@|[A-Z][\w.]*)\s*\]/g)) {
        if (!envObjects.has(m[1])) continue;
        const name = value(modules, mod, m[2]);
        if (name && /^[A-Za-z_]\w*$/.test(name)) add('environment variable', name);
      }
    }
    if (ask.headers) {
      for (const m of code.matchAll(/\bheaders\[(@\d+@)\]\s*=|^HEADER_\w+\s*=\s*(@\d+@)$/g)) {
        const name = literal(mod, m[1] ?? m[2]);
        if (name && /^[A-Za-z][A-Za-z\d-]+$/.test(name)) add('header', name);
      }
    }
  }
  if (ask.exits) for (const [name, expr] of mod.constants) {
    if (!/^EXIT_/.test(name) && !/^exit_?codes?\.py$/i.test(posix.basename(mod.file))) continue;
    if (/^\d{1,3}$/.test(expr) && Number(expr) <= 255) add('exit code', expr);
  }
}

function pathTerms(pattern) {
  if (!pattern) return [];
  const path = pattern.replace(/^\^/, '').replace(/\$$/, '');
  // Keep only mandatory literal portions of a single-segment capture. Parameter
  // notation differs in documentation ({id}, :id, <id>); never demand regex syntax.
  const parts = path.split(/\(\?P<\w+>\[\^\/\]\+\)/);
  if (!path.startsWith('/') || parts.some(p => !/^[/\w.~-]*$/.test(p))) return [];
  return parts.filter(Boolean);
}

function apiFacts(mod, ask, add) {
  const routes = [], functions = new Map();
  let handler = null, headerIndent = -1;
  for (const { indent, code } of mod.lines) {
    if (handler && indent <= headerIndent) handler = null;
    const def = /^def (\w+)\(/.exec(code);
    if (def) {
      headerIndent = indent;
      handler = { success: new Set(), errors: new Set() };
      functions.set(def[1], functions.has(def[1]) ? null : handler);
    } else if (handler) {
      const ret = /^return\s+([23]\d\d)\s*,/.exec(code);
      if (ret) handler.success.add(ret[1]);
      const thrown = /^raise\s+[\w.]+(?:Error|Exception)\(\s*(@\d+@)\s*[,)]/.exec(code);
      if (thrown) handler.errors.add(literal(mod, thrown[1]));
    }
    if (!indent && /^(?:\w*_)?(?:ROUTES|ENDPOINTS)\s*=\s*[[(]/.test(code)) {
      for (const m of code.matchAll(/\(\s*(@\d+@)\s*,\s*r?(@\d+@)\s*,\s*(@\d+@)\s*\)/g)) {
        const [verb, pattern, name] = m.slice(1).map(token => literal(mod, token));
        const parts = pathTerms(pattern);
        if (parts.length && /^(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(verb)) routes.push({ verb, parts, name });
      }
    }
    if (ask.errors && !indent && /^(?:\w*_)?(?:STATUS(?:_CODES)?|ERROR_CODES)\s*=\s*\{/.test(code)) {
      for (const m of code.matchAll(/(@\d+@)\s*:\s*([45]\d\d)\s*[,}]/g)) {
        const name = literal(mod, m[1]);
        if (name && /^[\w.-]+$/.test(name)) add('error code', name, m[2]);
      }
    }
  }
  if (ask.routes) for (const { verb, parts, name } of routes) {
    const fn = functions.get(name);
    if (ask.success && fn?.success.size) {
      for (const status of fn.success) add('endpoint success', verb, ...parts, status);
    } else add('endpoint', verb, ...parts);
    if (ask.errors && fn) for (const err of fn.errors) {
      if (err && /^[\w.-]+$/.test(err)) add('endpoint error', verb, ...parts, err);
    }
  }
}

export function sourceDocRequirements(task, sources) {
  const ask = requested(task), modules = new Map(), result = [], seen = new Set();
  if (!Object.values(ask).some(Boolean)) return result;
  if (ask.rate) {
    // Preserve the configured period. A per-minute allowance is not a per-second burst limit.
    const unitNames = { second: '초', minute: '분', hour: '시간' };
    for (const { file, text } of sources) {
      if (!file.endsWith('.json')) continue;
      let config;
      try { config = JSON.parse(text); } catch { continue; }
      for (const [unit, ko] of Object.entries(unitNames)) {
        const count = config?.[`rate_per_${unit}`] ?? config?.[`requests_per_${unit}`];
        if (!Number.isSafeInteger(count) || count <= 0) continue;
        const terms = [String(count), unit];
        if (seen.has(JSON.stringify(terms))) continue;
        seen.add(JSON.stringify(terms));
        result.push({ kind: 'rate', terms, label: `요청 한도: ${ko}당 ${count}회 (${count} requests per ${unit})` });
      }
    }
  }
  for (const { file, text } of sources) {
    if (!file.endsWith('.py')) continue;
    const path = posix.normalize(file);
    modules.set(path, parse(path, text));
  }
  function add(kind, ...items) {
    const terms = items.filter(Boolean), key = JSON.stringify(terms);
    if (result.length >= 512 || seen.has(key)) return;
    seen.add(key);
    const endpoint = kind === 'endpoint success' || kind === 'endpoint error';
    result.push({ label: `${kind}: ${terms.join(' ')}`, terms, ...(endpoint && { kind: 'endpoint' }) });
  }
  for (const mod of modules.values()) {
    cliAndEnv(modules, mod, ask, add);
    if (ask.routes || ask.errors) apiFacts(mod, ask, add);
  }
  return result;
}
