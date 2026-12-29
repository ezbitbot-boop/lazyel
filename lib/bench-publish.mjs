// `lazyel loop publish`: turn this machine's score-table changes into a pull request on a
// `bench/<env>-<date>-<hash>` branch. Only numbers and synthetic-case recipes leave the machine:
// no case files, paths, hashes of inputs, feedback text or names. The repository may be public, so
// a scan refuses the export if anything that looks like local material slipped in.
// Never pushes the base branch; pushes at all only with --push and a logged-in `gh`. Merging is
// a person's decision.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { ROOT, UsageError } from './util.mjs';
import { validate, formatErrors } from './schema.mjs';
import { benchDir, benchProblems, learnedTime, readForUpdate, readLog, RECORD_SCHEMA } from './bench-scores.mjs';
import { currentEnv, listPlans, packIngested } from './bench-selftest.mjs';
import { listResearch, modelState, usageSummary } from './bench-loop.mjs';

const RECORD_FIELDS = Object.keys(RECORD_SCHEMA.properties);
const CHANGE_FIELDS = ['at', 'bundle', 'policy', 'kind', 'env', 'old', 'new', 'oldNorm', 'newNorm', 'margin', 'n', 'pack', 'reason'];
const PENDING_FIELDS = ['id', 'at', 'pack', 'kind', 'env', 'type', 'old', 'new', 'oldNorm', 'newNorm', 'margin', 'n', 'outcome'];
const only = (object, fields) => Object.fromEntries(fields.filter((key) => object[key] !== undefined).map((key) => [key, object[key]]));
const record = (entry) => {
  const out = only(entry, RECORD_FIELDS);
  for (const field of ['date','at']) if (Object.hasOwn(out, field)) out[field] = learnedTime(out[field]);
  out.source = /^selftest st-[\w-]+ \((?:workflow|swarm|manual)(?: \w+)?\)$/.test(entry.source) ? entry.source : 'selftest';
  return out;
};

function git(args, cwd, env) {
  return spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}
function gh(args, cwd, env) {
  return spawnSync('gh', args, { cwd, env, encoding: 'utf8' });
}
const ok = (result) => result.status === 0 && !result.error;
const must = (result, what) => {
  if (!ok(result)) throw new UsageError(`${what} 실패: ${(result.stderr || result.error?.message || '').trim().split('\n')[0]}`);
  return result.stdout.trim();
};

// Local paths in any spelling: POSIX roots anywhere in a word (`x/Users/kim/…` too), drive paths
// with either slash (raw or JSON-escaped), file URLs, UNC shares and home-relative paths.
const PATH_PATTERNS = [
  /\/(?:Users|home|root|opt|data|private|tmp|var|Volumes|mnt)\//i,
  /[A-Za-z]:(?:\\{1,2}|\/)+(?:Users|Documents)\b/i,
  /file:\/\//i,
  /\\{2,}[\w.$-]+\\+[\w.$ -]+/,
  /~[\\/]/,
];
export const looksLikePath = (text) => PATH_PATTERNS.some((pattern) => pattern.test(text));

// The text as a reader could see it: one Unicode form (a Korean name in NFD matches its NFC
// literal) and with percent-escapes decoded (up to three layers).
function readable(raw) {
  const nfc = raw.normalize('NFC');
  let decoded = nfc;
  for (let round = 0; round < 3; round++) {
    const next = decoded.replace(/(?:%[0-9a-f]{2})+/gi, (run) => { try { return decodeURIComponent(run); } catch { return run; } });
    if (next === decoded) break;
    decoded = next;
  }
  return decoded === nfc ? nfc : `${nfc}\n${decoded.normalize('NFC')}`;
}

// Everything that must not reach a public repository, as patterns and literal strings. `allow`
// holds text meant to be public: the commit identity and strings the repository already ships.
export function leakScan(raw, { home, protectedPatterns = {}, allow = [], vocabulary = '' }) {
  const text = readable(allow.filter(Boolean).map((value) => value.normalize('NFC')).reduce((out, value) => out.replaceAll(value, ''), raw.normalize('NFC')));
  const findings = [];
  if (looksLikePath(text)) findings.push('절대 경로');
  if (/\b[0-9a-f]{64}\b/i.test(text)) findings.push('SHA-256 원문');
  if (/[^\s@"]+@[^\s@"]+\.[a-z]{2,}/i.test(text)) findings.push('메일 주소');
  for (const [name, source] of Object.entries(protectedPatterns)) {
    if (new RegExp(source, 'u').test(text)) findings.push(`보호 패턴 ${name}`);
  }
  const literals = new Set();
  const researchTasks = listResearch(home);
  if (researchTasks.problems) findings.push('피드백 기록 읽기 실패');
  for (const task of researchTasks) {
    if (task.note) literals.add(task.note);
    if (task.expect) literals.add(task.expect);
  }
  for (const plan of listPlans(home)) {
    literals.add(plan.root);
    if (plan.task && plan.task.length >= 6) literals.add(plan.task);
    for (const entry of plan.files ?? []) {
      const name = basename(entry.path);
      literals.add(name);
      // Non-ASCII words of a file name (names, places) count; plain English stems ("image",
      // "notes") are vocabulary, not case material.
      const stem = name.slice(0, name.length - extname(name).length);
      for (const part of stem.split(/[\s_.-]+/)) if (part.length >= 2 && /[^\x00-\x7f]/.test(part)) literals.add(part);
    }
  }
  // A word the repository already ships (a kind's Korean signal word) is not a leak.
  const shipped = vocabulary.normalize('NFC');
  for (const entry of literals) {
    const literal = typeof entry === 'string' ? entry.normalize('NFC') : null;
    if (literal && text.includes(literal) && !shipped.includes(literal)) { findings.push('로컬 사건 기록의 글자(파일 이름·피드백 원문·요청)'); break; }
  }
  return [...new Set(findings)];
}

// Exported values are an allow-list of shapes, not of keys: a label is `<model>:<level>` from the
// catalog, a kind is one the table has, a pack is a pack ID, anything else a single short word or
// a number. Free text (a sentence, a path, a name) never matches, so it never leaves the machine.
const LABEL = /^[a-z][a-z0-9]*:[a-z]+$/;
const ENV_NAME = /^[a-z0-9-]{1,32}$/;
const PACK = /^st-[a-z0-9-]{1,40}$/;
const WORD = /^[\w:.+-]{1,64}$/;
const SLUG = /^[a-z0-9.-]*\{level\}[a-z0-9.-]*$/;

// `known`: the exported catalog, plus models this home removed (their old labels stay in the
// change log) at the allowed levels.
function fieldProblems(where, object, known) {
  const out = [];
  for (const [key, value] of Object.entries(object)) {
    if (value === null || typeof value === 'number' || typeof value === 'boolean') continue;
    if (typeof value !== 'string') { out.push(`${where}.${key}: 숫자·낱말이 아닌 값`); continue; }
    const fits = ['old', 'new', 'candidate', 'challenger'].includes(key) ? knownLabel(known, value)
      : key === 'kind' ? Object.hasOwn(known.table.kinds, value)
        : key === 'env' ? ENV_NAME.test(value)
          : key === 'pack' ? PACK.test(value)
            : WORD.test(value);
    if (!fits) out.push(`${where}.${key}: 허용되지 않는 값`);
  }
  return out;
}
function knownLabel({ table, removed, levels }, label) {
  if (typeof label !== 'string' || !LABEL.test(label)) return false;
  const [model, level] = label.split(':');
  if (Object.hasOwn(table.catalog.models, model)) return Boolean(table.catalog.models[model].levels?.includes(level));
  return removed.has(model) && levels.includes(level);
}
function recordProblems(where, entry, known) {
  const out = formatErrors(validate(RECORD_SCHEMA, entry)).map((problem) => `${where} ${problem}`);
  if (!out.length && !knownLabel(known, `${entry.model}:${entry.level}`)) out.push(`${where}: 목록에 없는 모델·단계`);
  if (entry.pack !== undefined && !PACK.test(entry.pack)) out.push(`${where}.pack: 허용되지 않는 값`);
  return out;
}

// The files beside the score table, in the order `buildExport` writes them.
const ROUTER_FILES = ['changes.jsonl', 'pending.json', 'usage-summary.json', 'research-summary.json', 'cases.json'].map((name) => `bench/router/${name}`);

// What would be committed, and why any of it does not fit the allowed shapes (`problems`).
// Pure: reads the Lazyel home, the repository's own table and what the base branch already holds
// (`published`: file name to text). `env` is this machine's environment.
export function buildExport({ bench, home, baseTable, routing = null, published = {}, env = null }) {
  const table = structuredClone(baseTable);
  const learned = readForUpdate(home, 'scores.json', { records: [] }).records;
  for (const entry of learned) {
    if (!Object.hasOwn(table.kinds, entry.kind)) continue;
    const kind = table.kinds[entry.kind];
    const clean = record(entry);
    if (!kind.records.some((existing) => JSON.stringify(existing) === JSON.stringify(clean))) kind.records.push(clean);
  }
  const models = modelState(home);
  for (const [name, spec] of Object.entries(models.added ?? {})) table.catalog.models[name] ??= spec;
  const known = { table, removed: new Set(models.removed ?? []), levels: routing?.levels ?? ['medium', 'high', 'xhigh'] };
  const changes = readLog(home, 'changes.jsonl').map((entry) => only(entry, CHANGE_FIELDS));
  const problems = benchProblems(table, { routing });
  let waiting;
  try { waiting = readForUpdate(home, 'pending.json', { items: [] }).items; }
  catch (error) { problems.push(error.message); }
  const pending = (waiting ?? []).map((item) => ({ ...only(item, PENDING_FIELDS), records: (item.records ?? []).map(record) }));
  const usageProblems = [];
  const usage = usageSummary(home, usageProblems).map(({ kind, candidate, env, n, failed, retries, seconds, timed }) => ({ kind, candidate, env, n, failed, retries, meanSeconds: timed ? Math.round(seconds / timed) : null }));
  for (const issue of usageProblems) problems.push(`실사용 부분 집계 (${issue})`);
  const tasks = listResearch(home);
  for (const p of tasks.problems ?? []) problems.push(`research/${p.file}: ${p.reason}`);
  const research = tasks.map((task) => ({ id: task.id, kind: task.kind, status: task.status, category: task.category ?? null, result: task.result ?? null }));
  for (const [name, spec] of Object.entries(table.catalog.models)) {
    if (!/^[a-z][a-z0-9]*$/.test(name) || !SLUG.test(spec.slug ?? '') || !(spec.levels ?? []).every((level) => /^[a-z]+$/.test(level))) problems.push(`catalog.${/^[a-z][a-z0-9]*$/.test(name) ? name : '?'}: 허용되지 않는 모델 이름·slug·단계`);
  }
  for (const [name, kind] of Object.entries(table.kinds)) kind.records.forEach((entry, index) => problems.push(...recordProblems(`kinds.${name}.records[${index}]`, entry, known)));
  changes.forEach((entry, index) => problems.push(...fieldProblems(`changes[${index}]`, entry, known)));
  pending.forEach(({ records, ...item }, index) => {
    problems.push(...fieldProblems(`pending[${index}]`, item, known));
    records.forEach((entry, at) => problems.push(...recordProblems(`pending[${index}].records[${at}]`, entry, known)));
  });
  usage.forEach((row, index) => problems.push(...fieldProblems(`usage[${index}]`, row, known)));
  research.forEach(({ result, ...task }, index) => problems.push(...fieldProblems(`research[${index}]`, { ...task, ...(result ?? {}) }, known)));
  const packs = new Set([...learned, ...pending.flatMap((item) => item.records)].map((entry) => entry.pack).filter((pack) => typeof pack === 'string' && PACK.test(pack)));
  const cases = [...packs].sort().flatMap((pack) => {
    const path = join(benchDir(home), 'selftest', pack, 'manifest.json');
    try {
      const manifest = JSON.parse(readFileSync(path, 'utf8'));
      problems.push(...fieldProblems(`cases.${pack}`, { env: manifest.env, createdAt: manifest.createdAt }, known));
      // A recipe, not the items: the same generator and seed rebuild them; answers stay local. The
      // seed is secret until the pack's one ingest is done, so a pack not yet graded has none here.
      const seeds = manifest.seed && packIngested(home, pack) ? { seeds: manifest.kinds.map((kind) => `${manifest.seed}:${kind}`) } : {};
      return [{
        pack, createdAt: manifest.createdAt, env: manifest.env, kinds: manifest.kinds, ...seeds,
        items: manifest.items.filter((item) => !/^d\d+-/.test(item.id)).map((item) => ({ id: item.id, kind: item.kind, answerType: item.answerType, regression: Boolean(item.regression) })),
      }];
    } catch (error) {
      if (error.code !== 'ENOENT') problems.push(`cases.${pack}: 목록 읽기 실패 (${error.code ?? 'JSON'})`);
      return [];
    }
  });
  // Rows of an environment this home measured are replaced by its own; a task or a pack is told
  // apart by its ID.
  const rowsOf = (file, key) => {
    if (!Object.hasOwn(published, file)) return [];
    try {
      const rows = JSON.parse(published[file])[key];
      if (Array.isArray(rows)) return rows;
    } catch { /* refused below */ }
    throw new UsageError(`기준 가지의 ${file}을 읽지 못했다. 다른 PC의 기록을 지우지 않으려고 멈췄다`);
  };
  const elsewhere = (rows, own) => { const here = new Set([env, ...own.map((row) => row.env)]); return rows.filter((row) => !here.has(row.env)); };
  const without = (rows, own, key) => { const ids = new Set(own.map((row) => row[key])); return rows.filter((row) => !ids.has(row[key])); };
  const [changesFile, pendingFile, usageFile, researchFile, casesFile] = ROUTER_FILES;
  const changeLines = [...new Set([...(published[changesFile] ?? '').split('\n').filter(Boolean), ...changes.map((entry) => JSON.stringify(entry))])];
  const previous = rowsOf(pendingFile, 'items');
  const items = waiting ? [...elsewhere(previous, pending), ...pending] : previous;
  const files = {
    'config/bench-scores.json': `${JSON.stringify(table, null, 2)}\n`,
    [changesFile]: changeLines.join('\n') + (changeLines.length ? '\n' : ''),
    [pendingFile]: `${JSON.stringify({ note: '적용 정책을 기다리는 근거 있는 변경 (대기 묶음).', items }, null, 2)}\n`,
    [usageFile]: `${JSON.stringify({ note: '실사용 결과를 kind x model x env별로 센 것. 기록은 이 PC에 남는다.', rows: [...elsewhere(rowsOf(usageFile, 'rows'), usage), ...usage] }, null, 2)}\n`,
    [researchFile]: `${JSON.stringify({ note: '주인 피드백 조사 과제: 상태만. 피드백 원문은 이 PC에 남는다.', tasks: [...without(rowsOf(researchFile, 'tasks'), research, 'id'), ...research] }, null, 2)}\n`,
    [casesFile]: `${JSON.stringify({ note: '합성 자가 시험 재료: lib/bench-synth.mjs GENERATORS와 rng(seed). 시드는 그 팩을 채점한 뒤에만 싣는다. 숨은 정답은 이 PC에 남는다.', packs: [...without(rowsOf(casesFile, 'packs'), cases, 'pack'), ...cases] }, null, 2)}\n`,
  };
  if (usageProblems.length && Object.hasOwn(published, usageFile)) files[usageFile] = published[usageFile];
  return { files, changes, pending, problems: [...new Set(problems)] };
}

function title(env, pending, changes) {
  const moved = [...pending.filter((item) => item.type === 'change'), ...changes.filter((change) => change.reason === 'supported' || change.reason === 'model-removed')];
  const pct = (value) => (typeof value === 'number' ? `${Math.round(value * 1000) / 10}` : '?');
  const parts = moved.slice(0, 3).map((item) => `${item.kind} ${item.old}→${item.new} (${pct(item.oldNorm)}→${pct(item.newNorm)})`);
  return `bench(${env}): ${parts.length ? parts.join('; ') : '측정 갱신'}${moved.length > 3 ? ` +${moved.length - 3}` : ''}`;
}

// Strings the repository's own table already ships (a probe path like `~/.gemini/…`) are public.
// Only those that would trip the path patterns are lifted out before the scan, raw and as JSON.
function shippedPaths(table) {
  const out = [];
  const walk = (value) => {
    if (typeof value === 'string') { if (looksLikePath(value)) out.push(value, JSON.stringify(value).slice(1, -1)); } else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(table);
  return out.sort((a, b) => b.length - a.length);
}

export function publish({ bench, config, home, repo = null, push = false, env = process.env, now = Date.now() }) {
  const root = repo ?? ROOT;
  const spawnEnv = { ...env, GIT_TERMINAL_PROMPT: '0' };
  if (must(git(['rev-parse', '--is-inside-work-tree'], root, spawnEnv), 'git 저장소 확인') !== 'true') throw new UsageError(`git 저장소가 아니다: ${root}`);
  const { base = 'main', branchPrefix = 'bench/', remote = 'origin', name, email } = bench.loop.publish ?? {};
  if (!name || !email) throw new UsageError('커밋 신원이 없다: config/bench-scores.json loop.publish 또는 ~/.lazyel/config.json bench.publish의 name·email');
  const hasRemote = ok(git(['remote', 'get-url', remote], root, spawnEnv));
  const baseRef = [`${remote}/${base}`, base].find((ref) => ok(git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], root, spawnEnv))) ?? 'HEAD';
  const baseTable = JSON.parse(must(git(['show', `${baseRef}:config/bench-scores.json`], root, spawnEnv), '기준 점수표 읽기'));
  const envName = currentEnv(bench, env);
  // What other machines published before: these files are written whole, so their rows are carried over.
  const published = {};
  for (const file of ROUTER_FILES) {
    const shown = git(['show', `${baseRef}:${file}`], root, spawnEnv);
    if (shown.error) throw new UsageError(`기준 가지의 ${file} 읽기 실패: ${shown.error.message}`);
    if (ok(shown)) published[file] = shown.stdout;
  }
  const exported = buildExport({ bench, home, baseTable, routing: config.routing, published, env: envName });
  const allText = Object.values(exported.files).join('\n');
  const leaks = leakScan(allText, { home, protectedPatterns: config.routing.protected.patterns, allow: [email, ...shippedPaths(baseTable)], vocabulary: JSON.stringify(baseTable) });
  if (exported.problems.length) leaks.push(`형식에 맞지 않는 값 ${exported.problems.length}개 (${exported.problems.slice(0, 3).join('; ')})`);
  if (leaks.length) return { status: 'refused', leaks };
  const digest = createHash('sha256').update(allText).digest('hex').slice(0, 7);
  const day = new Date(now).toISOString().slice(0, 10).replaceAll('-', '');
  const prTitle = title(envName, exported.pending, exported.changes);
  const kinds = new Set([...exported.pending.map((item) => item.kind), ...exported.changes.map((change) => change.kind)]);

  // Same kinds already in an open PR from this env: add to that branch instead of opening another.
  const ghReady = push && hasRemote && ok(gh(['auth', 'status'], root, spawnEnv));
  let branch = `${branchPrefix}${envName}-${day}-${digest}`;
  let reuse = null;
  if (ghReady) {
    const open = gh(['pr', 'list', '--state', 'open', '--json', 'headRefName,title,url,isCrossRepository', '--search', `head:${branchPrefix}${envName}-`], root, spawnEnv);
    if (ok(open)) {
      const prs = JSON.parse(open.stdout || '[]');
      // A PR from a fork can carry the same branch name; only this repository's own branches are reused.
      // The whole name is compared: `agy-mac-mini` is another machine than `agy-mac`.
      const own = (name) => name.startsWith(`${branchPrefix}${envName}-`) && /^\d{8}-[0-9a-f]{7}$/.test(name.slice(branchPrefix.length + envName.length + 1));
      reuse = prs.find((pr) => pr.isCrossRepository !== true && own(pr.headRefName) && [...kinds].some((kind) => pr.title.includes(kind))) ?? null;
      if (reuse) branch = reuse.headRefName;
    }
  }
  if (!branch.startsWith(branchPrefix) || branch === base) throw new UsageError(`기준 가지(${base})에는 올리지 않는다`);

  const work = mkdtempSync(join(tmpdir(), 'lz-publish-'));
  const startRef = reuse ? `${remote}/${branch}` : baseRef;
  if (reuse) must(git(['fetch', remote, `${branch}:refs/remotes/${remote}/${branch}`], root, spawnEnv), '열린 PR 가지 받기');
  must(git(['worktree', 'add', '--quiet', '-B', branch, work, startRef], root, spawnEnv), '작업 사본 만들기');
  try {
    for (const [file, text] of Object.entries(exported.files)) {
      mkdirSync(join(work, file, '..'), { recursive: true });
      writeFileSync(join(work, file), text);
    }
    must(git(['add', '--', ...Object.keys(exported.files)], work, spawnEnv), 'git add');
    if (ok(git(['diff', '--cached', '--quiet'], work, spawnEnv))) return { status: 'nothing', branch, baseRef };
    const body = [
      `환경 \`${envName}\`의 Lazyel bench 배정 변경.`,
      '',
      `- 배정 변경·대기 묶음: ${exported.pending.filter((item) => item.type === 'change').length + exported.changes.length}건 (bench/router/changes.jsonl, bench/router/pending.json)`,
      '- 점수: config/bench-scores.json (자가 시험 기록, 숫자만)',
      '- 실사용 집계: bench/router/usage-summary.json (kind x model x env 숫자만)',
      '- 합성 시험 재료: bench/router/cases.json (생성기와 시드; 숨은 정답은 올리지 않음)',
      '',
      '사건 자료·파일 경로·입력 해시·피드백 원문은 올리지 않는다. 병합은 사람이 한다.',
    ].join('\n');
    must(git(['-c', `user.name=${name}`, '-c', `user.email=${email}`, 'commit', '--quiet', '-m', prTitle, '-m', body], work, spawnEnv), '커밋');
    const commit = must(git(['rev-parse', 'HEAD'], work, spawnEnv), '커밋 확인');
    const outDir = join(benchDir(home), 'publish');
    mkdirSync(outDir, { recursive: true });
    const stem = branch.replaceAll('/', '_');
    const bodyFile = join(outDir, `${stem}.md`);
    writeFileSync(bodyFile, `${body}\n`);
    const pushCommand = `git push ${remote} ${branch}:refs/heads/${branch}`;
    const prCommand = `gh pr create --base ${base} --head ${branch} --title "${prTitle.replaceAll('"', "'")}" --body-file "${bodyFile}"`;
    const result = { branch, commit, baseRef, title: prTitle, files: Object.keys(exported.files), reuse: reuse?.url ?? null };
    if (ghReady) {
      must(git(['push', '--quiet', remote, `${branch}:refs/heads/${branch}`], work, spawnEnv), 'push');
      if (reuse) return { status: 'appended', ...result };
      const pr = must(gh(['pr', 'create', '--base', base, '--head', branch, '--title', prTitle, '--body-file', bodyFile], work, spawnEnv), 'PR 만들기');
      return { status: 'pr', url: pr.split('\n').pop(), ...result };
    }
    const bundle = join(outDir, `${stem}.bundle`);
    must(git(['bundle', 'create', bundle, `${baseRef}..${branch}`], root, spawnEnv), 'git bundle');
    return { status: 'prepared', bundle, bodyFile, commands: [pushCommand, prCommand], why: !push ? 'dry-run' : !hasRemote ? 'no-remote' : 'no-gh', ...result };
  } finally {
    git(['worktree', 'remove', '--force', work], root, spawnEnv);
    rmSync(work, { recursive: true, force: true });
  }
}

export function renderPublish(result, say) {
  if (result.status === 'refused') {
    say(`올리지 않았다: 공개될 수 있는 내보내기에 로컬 자료로 보이는 것이 있다 (${result.leaks.join(', ')})`);
    return 1;
  }
  if (result.status === 'nothing') return say(`올릴 변경이 없다 (기준 ${result.baseRef})`);
  say(`가지 ${result.branch}에 커밋 ${result.commit.slice(0, 12)}: ${result.title}`);
  if (result.status === 'pr') return say(`PR: ${result.url} (병합은 사람이 한다)`);
  if (result.status === 'appended') return say(`열린 PR(${result.reuse})의 가지에 이어 붙여 올렸다 (병합은 사람이 한다)`);
  say(`올리지 않았다 (${result.why === 'dry-run' ? '--push 없음' : result.why === 'no-remote' ? '원격 없음' : 'gh 없음 또는 로그인 안 됨'}). 묶음: ${result.bundle}`);
  for (const command of result.commands) say(`  ${command}`);
  return 0;
}
