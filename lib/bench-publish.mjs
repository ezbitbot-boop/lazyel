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
import { benchDir, learnedRecords, readLog, readState, RECORD_SCHEMA } from './bench-scores.mjs';
import { currentEnv, listPlans } from './bench-selftest.mjs';
import { listResearch, modelState, usageSummary } from './bench-loop.mjs';

const RECORD_FIELDS = Object.keys(RECORD_SCHEMA.properties);
const CHANGE_FIELDS = ['at', 'bundle', 'policy', 'kind', 'env', 'old', 'new', 'oldNorm', 'newNorm', 'margin', 'n', 'pack', 'reason'];
const PENDING_FIELDS = ['id', 'at', 'pack', 'kind', 'env', 'type', 'old', 'new', 'oldNorm', 'newNorm', 'margin', 'n', 'outcome'];
const only = (object, fields) => Object.fromEntries(fields.filter((key) => object[key] !== undefined).map((key) => [key, object[key]]));
const record = (entry) => {
  const out = only(entry, RECORD_FIELDS);
  out.source = /^selftest st-[\w-]+ \((?:workflow|swarm|manual)(?: \w+)?\)$/.test(entry.source) ? entry.source : 'selftest';
  return out;
};

function git(args, cwd, env) {
  return spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, env, encoding: 'utf8' });
}
function gh(args, cwd, env) {
  return spawnSync('gh', args, { cwd, env, encoding: 'utf8' });
}
const ok = (result) => result.status === 0 && !result.error;
const must = (result, what) => {
  if (!ok(result)) throw new UsageError(`${what} 실패: ${(result.stderr || result.error?.message || '').trim().split('\n')[0]}`);
  return result.stdout.trim();
};

// Everything that must not reach a public repository, as patterns and literal strings.
export function leakScan(raw, { home, protectedPatterns = {}, allow = [], vocabulary = '' }) {
  // The configured commit identity is the one address meant to be public.
  const text = allow.filter(Boolean).reduce((out, value) => out.replaceAll(value, ''), raw);
  const findings = [];
  if (/(?:^|[\s"'(=])\/(?:Users|home|private|tmp|var|Volumes|mnt)\/|[A-Za-z]:\\\\?(?:Users|Documents)/.test(text)) findings.push('절대 경로');
  if (/\b[0-9a-f]{64}\b/i.test(text)) findings.push('SHA-256 원문');
  if (/[^\s@"]+@[^\s@"]+\.[a-z]{2,}/i.test(text)) findings.push('메일 주소');
  for (const [name, source] of Object.entries(protectedPatterns)) {
    if (new RegExp(source, 'u').test(text)) findings.push(`보호 패턴 ${name}`);
  }
  const literals = new Set();
  for (const task of listResearch(home)) {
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
  for (const literal of literals) if (literal && text.includes(literal) && !vocabulary.includes(literal)) { findings.push('로컬 사건 기록의 글자(파일 이름·피드백 원문·요청)'); break; }
  return [...new Set(findings)];
}

// What would be committed. Pure: reads the Lazyel home and the repository's own table.
export function buildExport({ bench, home, baseTable }) {
  const table = structuredClone(baseTable);
  const learned = learnedRecords(home);
  for (const entry of learned) {
    const kind = table.kinds[entry.kind];
    if (!kind) continue;
    const clean = record(entry);
    if (!kind.records.some((existing) => JSON.stringify(existing) === JSON.stringify(clean))) kind.records.push(clean);
  }
  for (const [name, spec] of Object.entries(modelState(home).added ?? {})) table.catalog.models[name] ??= spec;
  const changes = readLog(home, 'changes.jsonl').map((entry) => only(entry, CHANGE_FIELDS));
  const pending = readState(home, 'pending.json', { items: [] }).items.map((item) => ({ ...only(item, PENDING_FIELDS), records: item.records.map(record) }));
  const usage = usageSummary(home).map(({ kind, candidate, env, n, failed, retries, seconds, timed }) => ({ kind, candidate, env, n, failed, retries, meanSeconds: timed ? Math.round(seconds / timed) : null }));
  const research = listResearch(home).map((task) => ({ id: task.id, kind: task.kind, status: task.status, category: task.category ?? null, result: task.result ?? null }));
  const packs = new Set([...learned, ...pending.flatMap((item) => item.records)].map((entry) => entry.pack).filter(Boolean));
  const cases = [...packs].sort().flatMap((pack) => {
    const path = join(benchDir(home), 'selftest', pack, 'manifest.json');
    if (!existsSync(path)) return [];
    const manifest = JSON.parse(readFileSync(path, 'utf8'));
    // A recipe, not the items: the same generator and seed rebuild them; answers stay local.
    return [{
      pack, createdAt: manifest.createdAt, env: manifest.env, kinds: manifest.kinds,
      seeds: manifest.kinds.map((kind) => `${pack}:${kind}`),
      items: manifest.items.filter((item) => !/^d\d+-/.test(item.id)).map((item) => ({ id: item.id, kind: item.kind, answerType: item.answerType, regression: Boolean(item.regression) })),
    }];
  });
  const files = {
    'config/bench-scores.json': `${JSON.stringify(table, null, 2)}\n`,
    'bench/router/changes.jsonl': changes.map((entry) => JSON.stringify(entry)).join('\n') + (changes.length ? '\n' : ''),
    'bench/router/pending.json': `${JSON.stringify({ note: 'Supported changes waiting for the apply policy (pending bundle).', items: pending }, null, 2)}\n`,
    'bench/router/usage-summary.json': `${JSON.stringify({ note: 'Real-use outcomes, counted per kind x model x env. Records stay on the machine.', rows: usage }, null, 2)}\n`,
    'bench/router/research-summary.json': `${JSON.stringify({ note: 'Owner feedback research tasks: status only. Feedback text stays on the machine.', tasks: research }, null, 2)}\n`,
    'bench/router/cases.json': `${JSON.stringify({ note: 'Synthetic self-test recipes: lib/bench-synth.mjs GENERATORS with rng(seed). Hidden answers stay on the machine.', packs: cases }, null, 2)}\n`,
  };
  return { files, changes, pending };
}

function title(env, pending, changes) {
  const moved = [...pending.filter((item) => item.type === 'change'), ...changes.filter((change) => change.reason === 'supported' || change.reason === 'model-removed')];
  const pct = (value) => (typeof value === 'number' ? `${Math.round(value * 1000) / 10}` : '?');
  const parts = moved.slice(0, 3).map((item) => `${item.kind} ${item.old}→${item.new} (${pct(item.oldNorm)}→${pct(item.newNorm)})`);
  return `bench(${env}): ${parts.length ? parts.join('; ') : 'measurements'}${moved.length > 3 ? ` +${moved.length - 3}` : ''}`;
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
  const exported = buildExport({ bench, home, baseTable });
  const allText = Object.values(exported.files).join('\n');
  const leaks = leakScan(allText, { home, protectedPatterns: config.routing.protected.patterns, allow: [email], vocabulary: JSON.stringify(baseTable) });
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
    const open = gh(['pr', 'list', '--state', 'open', '--json', 'headRefName,title,url', '--search', `head:${branchPrefix}${envName}-`], root, spawnEnv);
    if (ok(open)) {
      const prs = JSON.parse(open.stdout || '[]');
      reuse = prs.find((pr) => pr.headRefName.startsWith(`${branchPrefix}${envName}-`) && [...kinds].some((kind) => pr.title.includes(kind))) ?? null;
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
      `Lazyel bench router changes from env \`${envName}\`.`,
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
