// The recorded fast path is deliberately a subset of local repairs. Anything we cannot
// bind to one ordinary source edit and its owner's existing check takes the normal route.
import { createHash } from 'node:crypto';
import { accessSync, closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { delimiter, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { matchSignals } from './match.mjs';
import { detectProtected } from './gates.mjs';
import { countAssertions, SKIP_PATTERNS, TRIVIAL_PATTERNS } from './guards/tests-audit.mjs';
import { policySources } from './guards/policy-source.mjs';
import { loadPlaybooks, matchPlaybooks } from './playbooks.mjs';
import { listTree, readSteps, runGit, windowsPrivate } from './run.mjs';
import { blobIs, sha256 } from './util.mjs';

const sourceName = /^(?:src|lib)\/(?:[a-zA-Z][\w-]*\/)*[a-zA-Z][\w-]*\.(?:[cm]?js|ts)$/;
const command = /^node --test (test\/[a-zA-Z][\w-]*\.test\.mjs)$/;
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const disallowed = /(?:\b(?:npm|pnpm|yarn|bunx|npx|git|private|external|remote|network|publish|release|push|upload|download|install|send|sync|delete|remove|erase|clean\s*up|rm|deploy|production|approval|config(?:uration)?|scenario|golden|verify|verification|policy|discount|pricing|uncertain|pending|proposed|tentative|tbd|bypass|delegate|research|subagent|agent|credentials?|secrets?)\b|승인|정책|할인|요율|미정|미확정|초안|설정|삭제|지우|제거|배포|발행|게시|비공개|외부|전송|푸시|업로드|다운로드|실서버|에이전트|우회|불확실)/i;
const controlPath = /(?:^|[\/_.-])(?:approvals?|config(?:uration)?|policy|scenarios?|golden|verify|tests?|spec|secrets?|credentials?|permissions?|auth|node_modules)(?:$|[\/_.-])/i;
const repair = /\b(?:fix|correct|repair|update|change|adjust|implement)\b|고쳐|고치|수정|바꿔|바꾸|구현/i;
// A single local edit may describe several boundary conditions. Do not turn a second
// imperative into a boundary condition just because it follows "and" on the same line.
const outcome = /\b(?:returns?|throws?|yields?|fails?|works?|working|remains?|equals?|includes?|excludes?|is|are|uses?|exports?)\b|반환|돌려|포함|동작|나옵|같을/i;
const imperative = /^(?:please\s+)?(?:fix|correct|repair|update|change|adjust|implement)\b/i;
const sequence = /\b(?:then|afterwards?|beforehand|subsequently|in addition|as well as|finally)\b|(?:한|친)\s*(?:후|뒤)|그런\s*다음|추가로/iu;
function localInstruction(task, goal, scope, source, routing) {
  const text = `${task}\n${goal}`;
  if (!task.includes(scope) || !repair.test(task) || disallowed.test(text) || policySources(text).length ||
      sequence.test(text) || Object.values(routing.risk).some(spec=>matchSignals(text,spec).length)) return false;
  const marker = '@', strip = s => s.replaceAll(scope,marker);
  // One literal workspace path; no shell operators, hidden names, URL, or second file.
  if (text.includes(marker) || /[^a-zA-Z0-9가-힣\s@`'".,:()_=<>+*-]/u.test(strip(text)) ||
      /(?:[\w-]\.[A-Za-z_]|\.[A-Za-z_]|[@][\w./-]*[A-Za-z_/-])/.test(strip(text))) return false;
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,'');
  const symbols = new Set(code.match(/[A-Za-z_]\w*/g) ?? []);
  const mentionsSymbol = s => (s.match(/[A-Za-z_]\w*/g) ?? []).some(w=>symbols.has(w));
  const clauses = s => strip(s).replaceAll('`','').split(/(?:[.!?](?=\s|$)|\r?\n|\b(?:and|but)\b|그리고|또한)/iu).map(p=>p.trim()).filter(Boolean);
  const localFact = p => outcome.test(p) || (mentionsSymbol(p) && /\b[A-Za-z]+(?:s|ed|ing)\b/.test(p));
  let repairs = 0;
  for (const p of clauses(task)) {
    if (repair.test(p)) {
      // For English, accept an imperative or a file-prefixed imperative ("In src/x, fix ...").
      if (!p.includes(marker) || (!imperative.test(p.replace(/^(?:in\s+)?@\s*[:,]\s*/i,'')) && !/[가-힣]/.test(p))) return false;
      repairs++;
    } else if (!localFact(p) || (!p.includes(marker) && imperative.test(p))) return false;
  }
  return repairs === 1 && clauses(goal).slice(1).every(localFact);
}

// A syntax screen, not a JavaScript sandbox. Admit only stand-alone calculation modules:
// no dependencies, host globals, dynamic calls, computed property access or arbitrary methods.
// Unknown syntax (including escapes, templates, a non-ASCII identifier, or a new JS operator)
// goes to the normal route. Tokenize comments/strings instead of scanning their contents as code.
const calculationToken = /\s+|\/\/[^\r\n\u2028\u2029]*|\/\*[\s\S]*?\*\/|'[^'\\\r\n]*'|"[^"\\\r\n]*"|[A-Za-z_][A-Za-z_0-9]*|\d+(?:\.\d+)?|===|!==|==|!=|=>|<=|>=|&&|\|\||\?\?|\*\*|\+=|-=|\*=|\/=|\+\+|--|[=+\-*/%<>!?:.,;()[\]{}]/gy;
const mathMembers = new Set('abs ceil floor round trunc min max pow sign sqrt imul'.split(' '));
const pureMembers = new Set('length slice includes indexOf join trim split startsWith endsWith toLowerCase toUpperCase map filter reduce every some'.split(' '));
const forbiddenToken = /^(?:import|from|require|async|await|yield|delete|this|super|class|extends|static|with|debugger|arguments|constructor|prototype|__proto__|get|set|eval|module)$/;
const assertions = new Set('equal strictEqual deepEqual deepStrictEqual notEqual notStrictEqual match throws ok'.split(' '));
function calculationModule(source, testFunctions = null) {
  if (source.length > 64*1024) return false;
  const tokens = [];
  calculationToken.lastIndex = 0;
  while (calculationToken.lastIndex < source.length) {
    const t = calculationToken.exec(source)?.[0];
    if (!t) return false;
    if (!/^(?:\s|\/\/|\/\*)/.test(t)) tokens.push(t);
  }
  if (testFunctions ? tokens[0] !== 'test' : (tokens[0] !== 'export' || !['function','const'].includes(tokens[1]))) return false;
  for (let i=0; i<tokens.length; i++) {
    const t=tokens[i], prev=tokens[i-1], next=tokens[i+1];
    if (forbiddenToken.test(t)) return false;
    if (t === '[' && !['return','=>','=','(',',',':','?','['].includes(prev)) return false;
    if (t === 'new' && !['Error','TypeError','RangeError'].includes(next)) return false;
    if (t === '(' && [')',']','}'].includes(prev)) return false;
    if (!/^[A-Za-z_]/.test(t)) continue;
    if (prev === '.') {
      const receiver=tokens[i-2];
      if (!(testFunctions && receiver==='assert' ? assertions.has(t) : receiver==='Math' ? mathMembers.has(t) : receiver==='Array' ? t==='isArray' :
          receiver==='Number' ? ['isFinite','isInteger','isNaN'].includes(t) : pureMembers.has(t))) return false;
      if (t !== 'length' && next !== '(') return false;
      if (t === 'length' && ['=','+=','-=','*=','/=','++','--'].includes(next)) return false;
    } else if (t in globalThis) {
      if (['Math','Array','Number'].includes(t)) { if (next !== '.') return false; }
      else if (['Error','TypeError','RangeError'].includes(t)) { if (prev !== 'new' || next !== '(') return false; }
      else if (!['NaN','Infinity','undefined'].includes(t)) return false;
    } else if (next === '(' && prev !== 'function' && !testFunctions?.has(t) && !['for','if','while','return','of'].includes(t)) return false;
  }
  if (testFunctions) {
    // Only values that feed an assertion count. Strings and comments have
    // already been separated by the calculation lexer.
    const product = t => t !== 'test' && testFunctions.has(t);
    const results = new Set();
    for (let i=0; i<tokens.length; i++) {
      if (tokens[i] === 'const' && tokens[i+2] === '=' && product(tokens[i+3]) && tokens[i+4] === '(') results.add(tokens[i+1]);
      if (tokens[i] !== 'assert' || tokens[i+1] !== '.' || !assertions.has(tokens[i+2]) || tokens[i+3] !== '(') continue;
      let depth = 1;
      for (let j=i+4; j<tokens.length && depth; j++) {
        if (tokens[j] === '(') depth++;
        if (tokens[j] === ')') depth--;
        if (depth === 1 && tokens[j] === ',') break;
        if (product(tokens[j]) && tokens[j+1] === '(' || results.has(tokens[j])) return true;
      }
    }
    return false;
  }
  return true;
}

// An owner's literal command is necessary but an empty node test also exits zero. Support
// ordinary static imports only: built-in test/assert, plus named exports of exactly the edit.
function scopedCheck(body, checker, scope) {
  const imported = new Set(), calls = new Set(['test']);
  let rest = body.trimStart(), m;
  const statement = /^import\s+(test|assert|\{\s*[A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*\s*\})\s+from\s+(['"])([^'"\n]+)\2\s*;?\s*/;
  while ((m=statement.exec(rest))) {
    const [,names,,path]=m;
    if (imported.has(path)) return false;
    if (names==='test' ? path!=='node:test' : names==='assert' ? !['node:assert','node:assert/strict'].includes(path) : path!==`../${scope}`) return false;
    if (names.startsWith('{')) for (const symbol of names.match(/[A-Za-z_]\w*/g)) calls.add(symbol);
    imported.add(path);
    rest = rest.slice(m[0].length);
  }
  return imported.size===3 && calls.size>1 && imported.has('node:test') && imported.has(`../${scope}`) &&
    countAssertions(rest,checker)>0 && ![...SKIP_PATTERNS,...TRIVIAL_PATTERNS].some(re=>re.test(rest)) && calculationModule(rest,calls);
}

const real = path => realpathSync.native(path);
const ownerOnly = st => st.uid === process.getuid() && !(st.mode & 0o022);
function bytesOf(path, max, ownerHome = null) {
  if (real(path) !== path) throw Error('aliased file');
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.size > max) throw Error('not a regular private file');
    if (ownerHome && !(process.platform === 'win32' ? windowsPrivate(ownerHome, path) : ownerOnly(st))) throw Error('untrusted owner');
    return {bytes:readFileSync(fd), mode:st.mode & 0o111 ? '100755' : '100644'};
  } finally { closeSync(fd); }
}
// Require the approved Node runtime on PATH. The runner starts that binary
// directly so cmd.exe cannot select a workspace shim ahead of PATH.
function hasCheckRuntime(env) {
  const name = process.platform === 'win32' ? 'node.exe' : 'node';
  for (const dir of (env.PATH ?? env.Path ?? process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) return false;
    const file = join(dir,name);
    try { accessSync(file,constants.X_OK); } catch { continue; }
    return real(file) === real(process.execPath);
  }
  return false;
}
function pinned(ctx, cmd) {
  const {home,workspace} = ctx;
  const rel = relative(workspace, home);
  if (real(home) !== home || (process.platform !== 'win32' && !ownerOnly(lstatSync(home))) || !(rel === '..' || rel.startsWith('..'+sep))) return false;
  // PowerShell saves the file with a byte-order mark.
  const checks = JSON.parse(bytesOf(join(home,'approved-checks.json'),256*1024,home).bytes.toString('utf8').replace(/^\uFEFF/, ''))[workspace];
  return Array.isArray(checks) && checks.includes(cmd);
}
function hasContract(workspace) {
  // lstat, not existsSync: a dangling link is not evidence that a procedure is absent.
  return ['.lazyel/verify.md','.lazyel/golden.md','.lazyel/scenarios'].some(name=>{
    try { lstatSync(join(workspace,name)); return true; } catch (e) { if (e.code !== 'ENOENT') throw e; return false; }
  });
}
function ordinary(run) {
  const c = run.classification, stages = run.method?.stages;
  return !run.plan && !run.brief?.ownerChecks?.length && c.shape === 'small' && c.size === 'light' && c.risk === 'low' && ['default','implement','mechanical'].includes(c.role)
    && c.kinds.every(k=>k==='implement' || k==='mechanical') && c.delegation === 'allowed' && c.workers === 'session' && c.workerCap === 0
    && !c.gate.required && c.gate.pass && !c.blocked && !c.protected.is && !c.protectedRead && !c.independent.required && !c.independent.mustReview
    && !c.documentTask && !c.replyOnly && !c.deliverable && !c.summarySource && !c.rules.length && !c.injection.length && !c.capabilities.length
    && stages?.length === 1 && stages[0].part === 'execute' && stages[0].workers === 1 && !stages[0].subagents && !stages[0].testFirst
    && !stages[0].keyword && !stages[0].split && !stages[0].board && !run.intentEnabled && !run.refactor && run.ask.required === false
    && run.workersNow === 1 && run.escalations === 0;
}
function git(root, args) {
  const r = runGit(root,['--no-replace-objects','-c','core.fsmonitor=false',...args]);
  if (!r.ok || r.stdout.includes('\uFFFD')) throw Error('unavailable Git state');
  return r.stdout;
}
function fileBinding(root, path, headEntries, index, algorithm) {
  const {bytes,mode} = bytesOf(join(root,path), 1024*1024);
  const line = headEntries.find(line=>line.endsWith('\t'+path));
  const head = line?.split(' ')[2]?.split('\t')[0];
  if (!oid.test(head) || line !== `${mode} blob ${head}\t${path}`) throw Error('not a tracked ordinary file');
  const working = createHash(algorithm).update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  const staged = index.find(line=>line.endsWith('\t'+path));
  if (staged !== `H ${mode} ${head} 0\t${path}` && staged !== `H ${mode} ${working} 0\t${path}`) throw Error('different index entry');
  return {bytes, head, working};
}
function bindings(ctx, found, brief, finishing) {
  const {workspace} = ctx, {run} = found, {scope,done} = brief;
  if (!ctx.config.ok || ctx.config.lz.short !== true || !ordinary(run) || !sourceName.test(scope) || controlPath.test(scope)
    || brief.ownerChecks?.length || brief.noCheck || brief.intent || done.length !== 1 || done[0].expect !== 0 || done[0].finalOnly) return null;
  const cmd = done[0].cmd, checker = command.exec(cmd)?.[1];
  if (!checker || !hasCheckRuntime(ctx.env) || !pinned(ctx,cmd) || hasContract(workspace) || found.workspace !== workspace || real(workspace) !== workspace) return null;
  if (detectProtected(`${scope} ${checker} ${brief.goal}`,ctx.config.routing,ctx.registry.addons).is) return null;
  if (['NODE_OPTIONS','NODE_PATH','BASH_ENV','ENV','LD_PRELOAD','DYLD_INSERT_LIBRARIES'].some(k=>ctx.env[k] || process.env[k])) return null;
  if (Object.keys(process.env).some(k=>/^GIT_(?:DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|CONFIG_COUNT|NAMESPACE|REPLACE_REF_BASE)$/.test(k))) return null;
  const gitDir = join(workspace,'.git');
  if (real(gitDir) !== gitDir || normalize(git(workspace,['rev-parse','--show-toplevel']).trimEnd()) !== workspace) return null;
  const head = git(workspace,['rev-parse','--verify','HEAD']).trimEnd();
  if (!oid.test(head) || head !== run.openHead || !run.rollback) return null;
  const index = git(workspace,['ls-files','--stage','-v','-z']).split('\0').filter(Boolean);
  if (index.some(line=>!/^H (?:100644|100755|120000) [0-9a-f]+ 0\t/.test(line))) return null;
  const algo = head.length === 40 ? 'sha1' : 'sha256';
  const entries = git(workspace,['ls-tree','-z','HEAD','--',scope,checker]).split('\0');
  const target = fileBinding(workspace,scope,entries,index,algo), test = fileBinding(workspace,checker,entries,index,algo);
  if (test.head !== test.working || (target.head === target.working) === finishing) return null;
  const source = target.bytes.toString('utf8');
  if (!calculationModule(source)) return null;
  const raw = git(workspace,['diff-files','--raw','-z','--no-renames','--no-ext-diff','--no-textconv','--','.',':(exclude,top).lazyel',`:(exclude,top,literal)${scope}`]);
  const indexOutside = sha256(JSON.stringify([index.filter(line=>!line.endsWith('\t'+scope)),raw]));
  const openTree = run.openTree;
  const openingText = bytesOf(join(found.dir,'tree-open.json'),128*1024*1024).bytes.toString('utf8');
  if (sha256(openingText).slice(0,16) !== openTree) return null;
  const now = listTree(workspace);
  if (!now || (!finishing && now.hash !== openTree)) return null;
  const before = JSON.parse(openingText), after = JSON.parse(now.text);
  if (before[scope] !== target.head || !blobIs(after[scope] ?? '', target.bytes) || before[checker] !== test.head || after[checker] !== test.head) return null;
  if (Object.keys(after).length !== Object.keys(before).length || Object.entries(after).some(([p,id])=>p!==scope && (!Object.hasOwn(before,p) || before[p]!==id))) return null;
  const descriptor = {scope,cmd,head,openTree,indexOutside};
  if (!finishing) {
    const books = loadPlaybooks(ctx.config.root);
    if (books.problems.length || matchPlaybooks(run.task,books).length ||
        !localInstruction(run.task,brief.goal,scope,source,ctx.config.routing) || !scopedCheck(test.bytes.toString('utf8'),checker,scope)) return null;
  }
  return descriptor;
}
export function shortPlan(ctx, found, brief) {
  try {
    if (found.run.state !== 'briefing' || found.run.brief) return null;
    const {steps,chainOk} = readSteps(found,ctx.home);
    if (!chainOk || steps.length !== 1 || steps[0].type !== 'open' || steps[0].task !== found.run.task || steps[0].policyFiles?.length) return null;
    return bindings(ctx,found,brief,false);
  } catch { return null; }
}
export function shortCurrent(ctx, found) {
  try {
    if (!found.run.short || !['working','verified'].includes(found.run.state)) return false;
    const {steps,chainOk} = readSteps(found,ctx.home);
    if (!chainOk || steps.some(s=>!['open','brief','check'].includes(s.type))) return false;
    const descriptor = bindings(ctx,found,found.run.brief,true);
    return descriptor !== null && Object.entries(descriptor).every(([key,value])=>found.run.short[key]===value);
  } catch { return false; }
}
