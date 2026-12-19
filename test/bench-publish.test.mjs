import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, sandbox } from '../fixtures/kit.mjs';
import { loadConfig } from '../lib/config.mjs';
import { loadBench } from '../lib/bench-scores.mjs';
import { createPack, ingestPack } from '../lib/bench-selftest.mjs';
import { routePlan } from '../lib/bench-route.mjs';
import { applyPending, openFeedback, recordOutcome } from '../lib/bench-loop.mjs';
import { leakScan, publish } from '../lib/bench-publish.mjs';

const NOW = Date.parse('2026-12-21T00:30:00Z');
// The fixture puts a symlinked git and a POSIX-shell fake gh on PATH; Windows has neither /bin/sh nor
// executable shell scripts, so these run on macOS/Linux only (publish on Windows is unverified, see docs).
const POSIX = process.platform !== 'win32';
const GIT = POSIX ? execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim() : 'git';
const posixTest = (name, fn) => test(name, { skip: !POSIX && 'POSIX-only fixture (symlinked git, sh fake gh)' }, fn);

function git(cwd, ...args) {
  return execFileSync(GIT, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
}

// A throwaway repository with a bare "origin", a PATH holding git (and optionally a fake gh),
// and a Lazyel home with one supported change, one applied change, feedback and real-use rows.
function world(t, { fakeGh = false, prs = '[]' } = {}) {
  const box = sandbox(t);
  const remote = join(box.dir, 'remote.git');
  const repo = join(box.dir, 'repo');
  execFileSync(GIT, ['init', '--quiet', '--bare', '-b', 'main', remote]);
  mkdirSync(join(repo, 'config'), { recursive: true });
  git(repo, 'init', '--quiet', '-b', 'main');
  copyFileSync(join(ROOT, 'config', 'bench-scores.json'), join(repo, 'config', 'bench-scores.json'));
  git(repo, 'add', '.');
  git(repo, 'commit', '--quiet', '-m', 'base');
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', '--quiet', 'origin', 'main');
  const bin = join(box.dir, 'bin');
  mkdirSync(bin);
  symlinkSync(GIT, join(bin, 'git'));
  const ghLog = join(box.dir, 'gh.log');
  const ghPrs = join(box.dir, 'gh-prs.json');
  writeFileSync(ghPrs, prs);
  if (fakeGh) {
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$@" >> "${ghLog}"\ncase "$1 $2" in\n  "auth status") exit 0;;\n  "pr list") /bin/cat "${ghPrs}"; exit 0;;\n  "pr create") echo "https://example.invalid/pr/1"; exit 0;;\nesac\nexit 1\n`);
    chmodSync(join(bin, 'gh'), 0o755);
  }
  const env = { HOME: box.dir, PATH: bin, LAZYEL_ENV: 'agy-mac', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(box.dir, 'gitconfig') };
  writeFileSync(env.GIT_CONFIG_GLOBAL, '[commit]\n\tgpgsign = false\n');
  const config = loadConfig({ home: box.home });
  const bench = loadBench({ home: box.home, config });
  const common = { bench, config, home: box.home };

  const evidence = join(box.dir, 'case-copy');
  mkdirSync(evidence);
  writeFileSync(join(evidence, '홍길동_통화녹음.txt'), 'A 님과 카카오톡 대화\n저장한 날짜 : 2026-12-01\n[A] [오후 3:15] 안녕\n');
  const plan = routePlan({ ...common, input: evidence, task: '대화 사실 판정', env: { LAZYEL_ENV: 'agy-mac' }, now: NOW });
  openFeedback({ ...common, ref: plan.subtasks[0].id, note: '홍길동 010-9876-5432 통화 날짜를 틀렸다', now: NOW });
  recordOutcome({ bench, home: box.home, plan, subtask: plan.subtasks[0], ok: false, seconds: 12, now: NOW });
  const made = createPack({ ...common, kinds: ['doc_judgment'], out: join(box.dir, 'pack'), now: NOW, env: { LAZYEL_ENV: 'agy-mac' }, exists: () => true, swarmCandidates: ['helium:high', 'neon:high'] });
  const key = JSON.parse(readFileSync(join(made.hidden, 'answers.json'), 'utf8'));
  const flip = (answer) => (answer === 'T' ? 'F' : 'T');
  const neon = Object.fromEntries(Object.entries(key).map(([id, answer]) => [id, id.startsWith('r1-') || id === 'doc-1' ? flip(answer) : answer]));
  const { nonces } = JSON.parse(readFileSync(join(made.hidden, 'manifest.json'), 'utf8'));
  writeFileSync(join(made.packDir, 'results', 'n.json'), JSON.stringify({ pack: made.id, nonce: nonces['neon:high'], track: 'swarm', candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 300, answers: neon, error: null }));
  writeFileSync(join(made.packDir, 'results', 'h.json'), JSON.stringify({ pack: made.id, nonce: nonces['helium:high'], track: 'swarm', candidate: 'helium:high', model: 'gemini-helium-high', time_s: 200, answers: key, error: null }));
  writeFileSync(join(made.packDir, 'results', 'workflow.json'), JSON.stringify({ pack: made.id, nonce: nonces.workflow, track: 'workflow', error: '돌리지 않음' }));
  assert.equal(ingestPack({ ...common, target: made.id, now: NOW + 1 }).decisions[0].outcome, 'supported');
  return { box, remote, repo, env, common, ghLog, ghPrs, plan, evidence };
}

const remoteHeads = (remote) => execFileSync(GIT, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads'], { cwd: remote, encoding: 'utf8' }).trim().split('\n');
const branchFiles = (repo, branch, files) => files.map((file) => git(repo, 'show', `${branch}:${file}`)).join('\n');

posixTest('publish without --push commits to a bench branch, bundles it, and pushes nothing', (t) => {
  const w = world(t);
  const before = remoteHeads(w.remote);
  const result = publish({ ...w.common, repo: w.repo, env: w.env, now: NOW + 2 });
  assert.equal(result.status, 'prepared');
  assert.equal(result.why, 'dry-run');
  assert.match(result.branch, /^bench\/agy-mac-20261221-[0-9a-f]{7}$/);
  assert.match(result.title, /^bench\(agy-mac\): doc_judgment neon:high→helium:high/);
  assert.ok(existsSync(result.bundle));
  assert.deepEqual(result.commands.filter((command) => /\bmain\b/.test(command) && command.startsWith('git push')), []);
  assert.match(result.commands[1], /^gh pr create --base main --head bench\//);
  assert.deepEqual(remoteHeads(w.remote), before);
  assert.equal(git(w.repo, 'log', '-1', '--format=%an <%ae>', result.branch), 'ezbitbot-boop <322595925+ezbitbot-boop@users.noreply.github.com>');
  assert.equal(git(w.repo, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main', 'the checkout stays where it was');
});

posixTest('the published files carry no case paths, names, input hashes or feedback text', (t) => {
  const w = world(t);
  const result = publish({ ...w.common, repo: w.repo, env: w.env, now: NOW + 2 });
  const text = branchFiles(w.repo, result.branch, result.files);
  for (const secret of ['홍길동', '통화녹음', w.evidence, w.box.dir, '/private/', '010-9876-5432', '날짜를 틀렸다', w.plan.files[0].sha256]) {
    assert.ok(!text.includes(secret), secret);
  }
  assert.doesNotMatch(text, /\b[0-9a-f]{64}\b/);
  assert.match(text, /"kind": "doc_judgment"/);
  assert.match(text, /selftest st-[\w-]+ \(swarm\)/);
  const usage = JSON.parse(git(w.repo, 'show', `${result.branch}:bench/router/usage-summary.json`));
  assert.deepEqual(usage.rows.map((row) => [row.kind, row.n, row.failed]), [['doc_judgment', 1, 1]]);
  assert.deepEqual(leakScan(`path ${w.evidence}/a.wav`, { home: w.common.home }).sort(), ['로컬 사건 기록의 글자(파일 이름·피드백 원문·요청)', '절대 경로']);
  assert.deepEqual(leakScan('call 010-1234-5678', { home: w.common.home, protectedPatterns: w.common.config.routing.protected.patterns }), ['보호 패턴 kr-mobile']);
});

posixTest('--push without gh only prepares the bundle and the commands', (t) => {
  const w = world(t);
  const before = remoteHeads(w.remote);
  const result = publish({ ...w.common, repo: w.repo, env: w.env, push: true, now: NOW + 2 });
  assert.deepEqual([result.status, result.why], ['prepared', 'no-gh']);
  assert.deepEqual(remoteHeads(w.remote), before);
});

posixTest('--push with a logged-in gh pushes the bench branch, opens a PR against main, and never touches main', (t) => {
  const w = world(t, { fakeGh: true });
  const main = remoteHeads(w.remote).find((line) => line.startsWith('refs/heads/main '));
  const result = publish({ ...w.common, repo: w.repo, env: w.env, push: true, now: NOW + 2 });
  assert.equal(result.status, 'pr');
  assert.equal(result.url, 'https://example.invalid/pr/1');
  const heads = remoteHeads(w.remote);
  assert.ok(heads.includes(main), 'main on the remote is unchanged');
  assert.ok(heads.some((line) => line.startsWith(`refs/heads/${result.branch} `)));
  const calls = readFileSync(w.ghLog, 'utf8');
  assert.match(calls, new RegExp(`pr create --base main --head ${result.branch.replace('/', '\\/')}`));

  // The same kind again while that PR is open: the new commit goes onto the open PR's branch.
  writeFileSync(w.ghPrs, JSON.stringify([{ headRefName: result.branch, title: result.title, url: 'https://example.invalid/pr/1' }]));
  applyPending({ ...w.common, release: true, now: NOW + 3 });
  const again = publish({ ...w.common, repo: w.repo, env: w.env, push: true, now: NOW + 4 });
  assert.equal(again.status, 'appended');
  assert.equal(again.branch, result.branch);
  assert.equal(execFileSync(GIT, ['rev-list', '--count', `main..${result.branch}`], { cwd: w.remote, encoding: 'utf8' }).trim(), '2');
  assert.ok(remoteHeads(w.remote).includes(main));
});

test('the leak filter flags absolute paths (POSIX and Windows), raw hashes, mail addresses and protected patterns on every OS', (t) => {
  const box = sandbox(t);
  const patterns = loadConfig({ home: box.home }).routing.protected.patterns;
  assert.deepEqual(leakScan('see C:\\Users\\kim\\case\\a.wav', { home: box.home }), ['절대 경로']);
  assert.deepEqual(leakScan('see /Users/kim/case/a.wav', { home: box.home }), ['절대 경로']);
  assert.deepEqual(leakScan(`h ${'a'.repeat(64)}`, { home: box.home }), ['SHA-256 원문']);
  assert.deepEqual(leakScan('mail kim@example.com', { home: box.home }), ['메일 주소']);
  assert.deepEqual(leakScan('call 010-1234-5678', { home: box.home, protectedPatterns: patterns }), ['보호 패턴 kr-mobile']);
  assert.deepEqual(leakScan('helium high 26/30 on authenticity', { home: box.home, protectedPatterns: patterns }), []);
});
