// Self-test packs and their ingest. Lazyel cannot start a model: a hook can only allow, deny,
// rewrite or inject (Antigravity hooks.md). So a pack is generated here, a person pastes its
// prompt into an Antigravity conversation (run_workflow for tiers, one swarm seat per exact
// model+level), each seat hands its result to `lazyel bench submit`, and `lazyel bench ingest`
// grades the pack once every seat has submitted.

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, openSync, readFileSync, readSync, closeSync, lstatSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, posix, relative, resolve, sep, win32 } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, UsageError, alive, isSafeCliPath, readJson, takeOverLock, writeAtomic, sha256 } from './util.mjs';
import { GENERATORS, rng, docItems, feedbackRecipe } from './bench-synth.mjs';
import { codeGraderProblem, gradeItem, normalizeNumber, normalizeTfu } from './bench-grade.mjs';
import { listResearch, researchFor, saveResearch, settleResearch } from './bench-loop.mjs';
import { appendLog, benchDir, catalogOf, label, pickTop, readLog, readForUpdate, readState, slugFor, writeState } from './bench-scores.mjs';
import { assign } from './bench-route.mjs';
import { restrictToUser } from './win-acl.mjs';

export const QUOTA_RE = /\b(?:402|429)\b|quota|RESOURCE_EXHAUSTED|rate.?limit|credits|한도|사용량 초과/i;
const MARKER = 'SYNTHETIC';

export const expandHome = (path) => path.replace(/^~(?=$|[\\/])/, homedir());
const day = (now) => new Date(now).toISOString().slice(0, 10);
const fileSha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

// The environment name travels into score records, branch names and a possibly public PR, so it
// is a short slug or nothing: a host or person's name in LAZYEL_ENV is refused, not exported.
const ENV_NAME = /^[a-z0-9-]{1,32}$/;
export function currentEnv(bench, env = process.env, platform = process.platform) {
  const name = env.LAZYEL_ENV || bench.userEnv || bench.loop.env?.names?.[platform] || 'unrecorded';
  if (!ENV_NAME.test(name)) throw new UsageError(`환경 이름이 형식에 맞지 않는다 (${env.LAZYEL_ENV ? 'LAZYEL_ENV' : 'bench.env'}: 영문 소문자·숫자·-만, 1~32자). 값을 고치거나 비운다`);
  return name;
}

// Which Antigravity paths this machine shows, read from the host's own skill files (read only).
// Missing evidence downgrades the pack: no swarm -> no exact-model seats; no workflow either ->
// paste-by-hand per model, which still ingests the same way.
export function probeCapabilities(bench, { platform = process.platform, exists = existsSync } = {}) {
  const probes = bench.loop.env?.capabilities ?? {};
  const seen = (name) => (probes[name] ?? []).some((path) => exists(expandHome(path)));
  const workflow = seen('workflow');
  const swarm = seen('swarm');
  return { workflow, swarm, mode: swarm || workflow ? 'auto-paste' : 'manual', platform };
}

// ---- refusals ----

const EVIDENCE_WORDS = /(?:^|[\\/_. -])(?:evidence|forensics?|case[-_ ]?\d*|cases|exhibit|seized|extracted|e01|ex01|증거|사건|압수|감정물|원본|추출)(?:$|[\\/_. -])/i;
const IMAGE_EXT = /\.(?:e0\d|ex0\d|l0\d|s0\d|aff4?|dd|raw|img|vmdk|vhdx?|mem|dmp|ad1)$/i;
const EWF_MAGIC = [Buffer.from('EVF\x09\x0d\x0a\xff\x00', 'latin1'), Buffer.from('EVF2\x0d\x0a\x81\x00', 'latin1')];

function headBytes(path, length = 16) {
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const read = readSync(fd, buffer, 0, length, 0);
    return buffer.subarray(0, read);
  } finally { closeSync(fd); }
}

// Self-tests run on synthetic data only. A folder is refused when its path reads like case
// material, when it holds a disk image, when it lacks the SYNTHETIC marker, or when `lazyel
// route` has already read it as an input.
export function assertSynthetic(dir, home) {
  const path = realpathSync.native(resolve(dir));
  if (EVIDENCE_WORDS.test(path)) throw new UsageError(`자가 시험은 합성 자료만 쓴다: 경로가 사건 자료처럼 보인다 (${basename(path)})`, 3);
  for (const plan of listPlans(home)) {
    const root = plan.root;
    if (root && (path === root || path.startsWith(root + sep) || root.startsWith(path + sep))) {
      throw new UsageError(`자가 시험은 합성 자료만 쓴다: 이 폴더는 배정 미리보기(${plan.id})에서 입력으로 읽은 자료다`, 3);
    }
  }
  if (!existsSync(join(path, MARKER))) throw new UsageError(`자가 시험 자료에는 ${MARKER} 표시 파일이 있어야 한다 (합성 자료임을 만든 사람이 표시)`, 3);
  const stack = [path];
  let seen = 0;
  while (stack.length) {
    const folder = stack.pop();
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const full = join(folder, entry.name);
      if (++seen > 5000) throw new UsageError('자가 시험 자료가 너무 크다 (파일·폴더 5000개 초과)', 3);
      if (entry.isDirectory()) stack.push(full);
      if (!entry.isFile()) continue;
      const head = headBytes(full);
      if (IMAGE_EXT.test(entry.name) || EWF_MAGIC.some((magic) => head.subarray(0, magic.length).equals(magic))) {
        throw new UsageError(`자가 시험은 합성 자료만 쓴다: 디스크 이미지가 있다 (${relative(path, full)})`, 3);
      }
    }
  }
  return path;
}

export function listPlans(home) {
  const dir = join(benchDir(home), 'plans');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.endsWith('.json')).flatMap((name) => {
    try { return [JSON.parse(readFileSync(join(dir, name), 'utf8'))]; } catch { return []; }
  });
}

export function quotaHold(home, now = Date.now()) {
  const hold = readState(home, 'selftest-state.json', { days: {}, hold: null }).hold;
  return hold && hold.day === day(now) ? hold : null;
}

// ---- pack ----

function packId(now) {
  const stamp = new Date(now).toISOString().replace(/[-:T]/g, '').slice(0, 12);
  return `st-${stamp.slice(0, 8)}-${stamp.slice(8)}-${randomBytes(2).toString('hex')}`;
}

// Paths and shell lines in the paste files follow the OS the pack is for. PowerShell expands `$`
// and backtick inside double quotes, so those are escaped with a backtick; POSIX shells get the
// same double quotes with `\`, `"`, `$` and backtick escaped.
export const pathFor = (platform) => (platform === 'win32' ? win32 : posix);
// Every path that goes into a paste command is letters, digits, space and `. _ - : / \` only:
// no quote of any kind (PowerShell also reads U+2018–U+201F as quotes), `$`, `%`, `!`, `;` or
// backtick. A path for this machine's own OS must also pass the core CLI path rule.
const PASTE_PATH = /^[\p{L}\p{N}\p{M}_ .:\\/-]+$/u;
export const pastePathSafe = (path, platform) => typeof path === 'string' && PASTE_PATH.test(path) && (platform !== process.platform || isSafeCliPath(path, platform));
function assertPastePath(path, platform) {
  if (!pastePathSafe(path, platform)) throw new UsageError(`붙여넣기 명령에 넣을 수 없는 경로다(글자·숫자·공백과 . _ - : / \\ 만): ${path}`);
}
export function shellQuote(text, platform) {
  if (platform === 'win32' && /[\u2018-\u201F]/.test(String(text))) throw new UsageError('PowerShell이 따옴표로 읽는 글자(U+2018–U+201F)가 든 글은 명령에 넣지 않는다');
  return platform === 'win32' ? `"${String(text).replace(/[`$"]/g, '`$&')}"` : `"${String(text).replace(/[\\"$`]/g, '\\$&')}"`;
}
export function ingestCommand(cli, packDir, platform) {
  for (const path of [cli, packDir]) assertPastePath(path, platform);
  return `node ${shellQuote(cli, platform)} bench ingest ${shellQuote(packDir, platform)}`;
}
// A seat hands its result file to `bench submit`, which adds the seat's secret mark from the hidden
// manifest. The seat itself never sees a mark, so nothing in the pack folder carries one.
export function submitCommand(cli, packDir, seat, file, platform) {
  for (const path of [cli, packDir, file]) assertPastePath(path, platform);
  return `node ${shellQuote(cli, platform)} bench submit ${shellQuote(packDir, platform)} ${shellQuote(seat, platform)} ${shellQuote(file, platform)}`;
}
// Where a seat saves its result before submitting: under results/, which the leak audit skips, and
// in a subfolder, which ingest never reads.
const draftOf = (P, packDir, seat) => P.join(packDir, 'results', 'drafts', seatFile(seat));
const SUBMIT_NOTE = 'Lazyel 훅이 bench 명령마다 사람에게 확인을 묻는다: 사용자는 좌석 이름과 파일이 이 좌석의 것인지 보고 승인한다. 좌석마다 한 번만 받는다. 결과 꼴이 틀렸다고 나오면 그 항목만 고쳐 다시 낸다(답은 고치지 않는다). 다른 이유로 거절되면 출력을 보여 주고 멈춘다';

// A seat is `<model>:<level>`: a catalog model and a level that model lists. Anything else (a
// sentence, a path, a person's name) is never a seat and never reaches a score record.
const CANDIDATE = /^[a-z][a-z0-9]*:[a-z]+$/;
function validCandidate(catalog, candidate) {
  if (typeof candidate !== 'string' || !CANDIDATE.test(candidate)) return false;
  const [model, level] = candidate.split(':');
  return Object.hasOwn(catalog, model) && catalog[model].levels.includes(level);
}

// Antigravity refuses swarm worker names over 24 characters ("name a worker after its job").
const LEVEL_CODE = { medium: 'me', high: 'hi', xhigh: 'xh' };
export function seatName(id, candidate) {
  const [model, level] = candidate.split(':');
  return `lzb-${id.slice(-4)}-${model.slice(0, 3)}-${LEVEL_CODE[level] ?? level.slice(0, 2)}`.slice(0, 24);
}

function taskText(id, items, packDir, P) {
  const lines = [
    `# Lazyel 자가 시험 ${id} (합성 자료)`,
    '',
    '규칙: 이 문서와 여기서 이름을 댄 이미지 파일만 본다. 다른 파일, 인터넷, 다른 도구로 답을 찾지 않는다. Lazyel 홈 폴더(~/.lazyel, 윈도우는 %USERPROFILE%\\.lazyel)는 읽지 않는다.',
    `답: JSON 객체 하나만 낸다. 형식 {"answers": {${items.map((item) => `"${item.id}": "..."`).join(', ')}}}. 모든 문항에 답한다. 코드 답은 함수 코드를 문자열 하나에 담는다.`,
    '',
  ];
  for (const item of items) {
    lines.push(`## ${item.id}`);
    if (item.file) lines.push(`이미지 파일: ${P.join(packDir, 'tasks', item.file.name)}`);
    lines.push(item.prompt, '');
  }
  return lines.join('\n');
}

function answerSchema(items) {
  return {
    type: 'object',
    properties: { answers: { type: 'object', properties: Object.fromEntries(items.map((item) => [item.id, { type: 'string' }])), required: items.map((item) => item.id) } },
    required: ['answers'],
  };
}

const py = (value) => JSON.stringify(value); // a JSON string literal is a valid Python string literal

function workflowPaste({ id, packDir, task, items, tiers, cli, P, platform }) {
  const script = [
    'import json',
    'try:',
    '    import time',
    'except Exception:',
    '    time = None',
    `TASK = ${py(task)}`,
    `SCHEMA = json.loads(${py(JSON.stringify(answerSchema(items)))})`,
    `CANDIDATES = json.loads(${py(JSON.stringify(tiers))})`,
    '',
    'async def run_one(tier):',
    '    start = time.time() if time else None',
    `    result = await agent(TASK, schema=SCHEMA, role="lz-bench " + tier, model=tier)`,
    '    spent = round(time.time() - start) if time else None',
    '    return {"tier": tier, "time_s": spent, "result": result}',
    '',
    'results = await parallel(CANDIDATES, run_one)',
    `print(json.dumps({"pack": ${py(id)}, "track": "workflow", "results": results}, ensure_ascii=False))`,
  ].join('\n');
  const draft = draftOf(P, packDir, 'workflow');
  return [
    `[Lazyel 자가 시험 ${id} — 등급 비교 (run_workflow: ${tiers.join(', ')})]`,
    '이 메시지는 사용자가 직접 요청한 Lazyel 자가 시험이다. 자료는 전부 합성이다.',
    '1. run_workflow 도구로 아래 스크립트를 한 글자도 고치지 말고 그대로 실행한다.',
    `2. 출력된 JSON 한 줄을 고치거나 채점하지 말고 그대로 파일 ${draft} 에 저장한다.`,
    `3. 셸에서 실행한다: ${submitCommand(cli, packDir, 'workflow', draft, platform)}`,
    `   이 명령이 결과를 확인해 이 좌석(workflow)의 결과로 ${P.join(packDir, 'results', 'workflow.json')} 에 넣는다. ${SUBMIT_NOTE}.`,
    `4. 셸에서 실행한다: ${ingestCommand(cli, packDir, platform)}`,
    '5. 그 출력 전문을 사용자에게 보여 주고 끝낸다. 점수표나 설정 파일을 직접 고치지 않는다.',
    `금지: 답을 찾으려고 다른 파일을 읽지 않는다(특히 ~/.lazyel). 도구가 거절하거나 한도(402·quota·credits) 메시지가 나오면 다시 시도하지 말고 {"pack": "${id}", "track": "workflow", "error": "<받은 메시지 그대로>"} 를 2번의 파일에 저장한 뒤 3번부터 한다.`,
    '등급만 고를 수 있는 경로다(단계 지정 불가). 단계까지 비교하려면 같은 폴더의 PASTE-swarm-*.txt를 쓴다.',
    '',
    '```python',
    script,
    '```',
    '',
  ].join('\n');
}

// Fallback when this machine shows neither run_workflow nor swarm: the person opens a
// conversation on the model and level in the host's picker and pastes this there.
function manualPaste({ id, packDir, candidate, slug, cli, P, platform }) {
  const draft = draftOf(P, packDir, candidate);
  return [
    `[Lazyel 자가 시험 ${id} — 이 대화의 모델로 직접 풀기: ${slug} (반자동)]`,
    `이 PC에서 run_workflow·swarm 기능을 감지하지 못해 반자동으로 내려왔다. 사용자는 모델 선택기에서 ${slug}에 맞는 모델·단계를 고른 새 대화에 이 글을 붙여 넣는다. 자료는 전부 합성이다.`,
    `1. 시작 시각을 적고 파일 ${P.join(packDir, 'TASK.md')} 를 읽어 그 지시대로 모든 문항을 푼다. 그 문서가 이름을 댄 이미지 밖의 파일(특히 Lazyel 홈)은 읽지 않는다.`,
    `2. 끝 시각을 적고 파일 ${draft} 에 아래 형식으로 저장한다. time_s는 끝 시각 - 시작 시각(초, 정수)이다.`,
    `   {"pack": "${id}", "track": "manual", "candidate": "${candidate}", "model": "${slug}", "time_s": 0, "answers": {}, "error": null}`,
    '   한도(402·quota·credits)나 거절이 나오면 다시 시도하지 않고 answers는 {}, error에 받은 메시지를 그대로 넣는다.',
    `3. 셸에서 실행한다: ${submitCommand(cli, packDir, candidate, draft, platform)}`,
    `   이 명령이 결과를 확인해 이 좌석(${candidate})의 결과로 ${P.join(packDir, 'results', seatFile(candidate))} 에 넣는다. ${SUBMIT_NOTE}. 다른 좌석의 결과는 내지 않는다.`,
    `4. 셸에서 실행한다: ${ingestCommand(cli, packDir, platform)}  그리고 출력 전문을 보여 준다.`,
    '',
  ].join('\n');
}

function swarmPaste({ id, packDir, candidate, slug, cli, P, platform }) {
  const seat = seatName(id, candidate);
  const draft = draftOf(P, packDir, candidate);
  const brief = `Read the file ${P.join(packDir, 'TASK.md')} and do exactly what it says. Do not read any other file except the image files it names. Reply with only the JSON object it asks for.`;
  return [
    `[Lazyel 자가 시험 ${id} — 정확한 모델 좌석 ${slug} (swarm)]`,
    `이 메시지는 사용자가 직접 요청한 모델 지정 자가 시험이다. 이 메시지로 ${slug} 좌석 하나를 쓰는 것을 승인한다. 자료는 전부 합성이다.`,
    `1. swarm{action:"models", all:true}로 목록을 본다. "${slug}"가 없거나, quota_remaining이 0이거나, AI credits(유료)로 넘어간다고 나오면 좌석을 만들지 않고 4번에서 error로 기록한다.`,
    `2. 시작 시각을 적고 좌석 하나를 만든다: add{name:"${seat}", model:"${slug}", brief:${JSON.stringify(brief)}}`,
    '3. swarm_wait로 끝날 때까지 기다리고 read_board로 워커의 최종 답(JSON)을 읽는다. 끝 시각을 적고 kill로 좌석을 닫는다.',
    `4. 파일 ${draft} 에 아래 형식으로 저장한다. time_s는 끝 시각 - 시작 시각(초, 정수)이고 answers는 워커 답의 answers 객체를 고치지 않고 넣는다.`,
    `   {"pack": "${id}", "track": "swarm", "candidate": "${candidate}", "model": "${slug}", "time_s": 0, "answers": {}, "error": null}`,
    '   실패하거나 1번에서 멈췄으면 answers는 {}로 두고 error에 받은 메시지를 그대로 넣는다. 다시 시도하지 않는다.',
    `5. 셸에서 실행한다: ${submitCommand(cli, packDir, candidate, draft, platform)}`,
    `   이 명령이 결과를 확인해 이 좌석(${candidate})의 결과로 ${P.join(packDir, 'results', seatFile(candidate))} 에 넣는다. ${SUBMIT_NOTE}.`,
    `6. 셸에서 실행한다: ${ingestCommand(cli, packDir, platform)}  그리고 출력 전문을 보여 준다.`,
    '이 메시지에서는 다른 좌석을 만들지 않고 다른 좌석의 결과를 내지 않는다(좌석은 한 번에 하나, 서로의 답을 보지 않는다). 답을 찾으려고 다른 파일(특히 ~/.lazyel)을 읽지 않는다.',
    '',
  ].join('\n');
}

export function selftestKinds(bench) {
  return Object.entries(bench.kinds).filter(([, spec]) => spec.selftest).map(([name]) => name);
}

// Synthetic items a person made, from a folder that passes assertSynthetic: items.json
// {items: [{id, kind, prompt, file?, answerType: exact|tfu|number}]} and answers.json {id: answer}.
function dataItems(dir, home, bench) {
  const root = assertSynthetic(dir, home);
  // A link in the folder may lead to material that is not synthetic.
  const inside = (name, who = name) => {
    const path = realpathSync.native(resolve(root, name));
    if (!path.startsWith(root + sep)) throw new UsageError(`${who}: 파일은 자료 폴더 안이어야 한다`);
    return path;
  };
  const spec = JSON.parse(readFileSync(inside('items.json'), 'utf8'));
  const answers = JSON.parse(readFileSync(inside('answers.json'), 'utf8'));
  return (spec.items ?? []).map((item, index) => {
    if (!bench.kinds[item.kind]) throw new UsageError(`items.json ${item.id}: 모르는 종류 ${item.kind}`);
    if (!['exact', 'tfu', 'number'].includes(item.answerType)) throw new UsageError(`items.json ${item.id}: answerType은 exact, tfu 또는 number`);
    if (!Object.hasOwn(answers, item.id)) throw new UsageError(`answers.json에 ${item.id}의 정답이 없다`);
    let answer = answers[item.id];
    if (item.answerType === 'number') {
      answer = normalizeNumber(answer);
      if (answer === null) throw new UsageError(`answers.json ${item.id}: number 정답은 정수여야 한다. 큰 정수는 정확한 십진 문자열로 적는다`);
    } else if (item.answerType === 'tfu') {
      answer = ['boolean', 'string'].includes(typeof answer) ? normalizeTfu(answer) : null;
      if (!['T', 'F', 'U'].includes(answer)) throw new UsageError(`answers.json ${item.id}: tfu 정답은 T, F 또는 U여야 한다`);
    }
    let file;
    if (item.file) {
      file = { name: `d${index + 1}-${basename(item.file)}`, bytes: readFileSync(inside(item.file, `items.json ${item.id}`)) };
    }
    return { id: `d${index + 1}-${item.id}`, kind: item.kind, prompt: file ? `이미지 ${file.name}: ${item.prompt}` : item.prompt, answer, answerType: item.answerType, file };
  });
}

// Difficulty per generator: 1 until a pack leaves every candidate at full marks, then one step up
// (to the generator's top). `--level` overrides it for one pack.
export function levelFor(home, generator, override = null) {
  const top = GENERATORS[generator]?.levels ?? 1;
  const stored = readState(home, 'selftest-state.json', { levels: {} }).levels?.[generator] ?? 1;
  return Math.min(top, Math.max(1, override ?? stored));
}

export function createPack({ bench, config, home, kinds, out = null, now = Date.now(), env = process.env, platform = process.platform, exists = existsSync, swarmCandidates = null, workflowTiers = null, data = null, level = null }) {
  kinds = [...new Set(kinds)];
  if (!kinds.length) throw new UsageError(`시험할 종류를 준다: ${selftestKinds(bench).join(', ')}`);
  for (const kind of kinds) {
    if (!bench.kinds[kind]) throw new UsageError(`모르는 종류: ${kind}`);
    if (!bench.kinds[kind].selftest && !data) throw new UsageError(`${kind}: 합성 시험 생성기가 아직 없다 (지금 되는 종류: ${selftestKinds(bench).join(', ')}; 아니면 --data <SYNTHETIC 폴더>)`);
  }
  if (data) assertSynthetic(data, home);
  const hold = quotaHold(home, now);
  if (hold) throw new UsageError(`오늘은 자가 시험을 멈췄다: 한도 신호 (${hold.seen}). 내일 다시 한다`, 3);
  const state = readForUpdate(home, 'selftest-state.json', { days: {}, hold: null });
  const today = day(now);
  const capLimit = bench.loop.dailySelftestCap ?? 3;
  if ((state.days[today] ?? 0) >= capLimit) throw new UsageError(`오늘 자가 시험 상한(${capLimit}개)을 다 썼다`, 3);

  const id = packId(now);
  const envName = currentEnv(bench, env, platform);
  const catalog = catalogOf(bench, home);
  const caps = probeCapabilities(bench, { platform, exists });
  const packDir = resolve(out ?? join(expandHome(bench.loop.selftestDir ?? '~/lz-selftest'), id));
  const cli = join(ROOT, 'bin', 'lazyel');
  for (const path of [packDir, cli]) assertPastePath(path, platform);
  if (existsSync(packDir) && readdirSync(packDir).length) throw new UsageError(`출력 폴더가 비어 있지 않다: ${packDir}`);
  const hidden = join(benchDir(home), 'selftest', id);
  if (packDir === hidden || packDir.startsWith(join(benchDir(home), 'selftest'))) throw new UsageError('팩 폴더는 숨은 정답 폴더 밖이어야 한다');

  // Items come from a secret seed kept only in the hidden manifest. The pack ID is public (TASK.md,
  // pack.json) and the generators ship with Lazyel, so a seed derived from the ID would let anyone
  // rebuild the hidden answers.
  const seed = randomBytes(16).toString('hex');
  const items = [];
  const research = [];
  const levels = {};
  for (const kind of kinds) {
    const generator = GENERATORS[bench.kinds[kind].selftest];
    if (!generator) continue;
    const count = bench.loop.itemsPerKind?.[bench.kinds[kind].selftest] ?? 5;
    levels[bench.kinds[kind].selftest] = levelFor(home, bench.kinds[kind].selftest, level);
    items.push(...generator.make(rng(`${seed}:${kind}`), count, levels[bench.kinds[kind].selftest]));
    // Each open feedback task on this kind gets its own replica items, graded like the rest,
    // so the pack first shows whether the assigned model really fails it.
    for (const [index, task] of researchFor(home, kind, envName).entries()) {
      const prefix = `r${research.length + 1}-`;
      const recipe = feedbackRecipe(task);
      const replicas = recipe ? docItems(rng(`${seed}:${task.id}`), 2, 1, recipe) : [];
      for (const item of replicas) {
        items.push({ ...item, id: `${prefix}${item.id}`, regression: task.id, recipe, prompt: item.prompt.replaceAll(item.file?.name ?? '\u0000', `${prefix}${item.file?.name}`), file: item.file ? { ...item.file, name: `${prefix}${item.file.name}` } : undefined });
      }
      research.push(task.id);
      task.history.push({ status: task.status, at: new Date(now).toISOString(), note: `재현·실험 팩 ${id}`, pack: id, index });
      task.pack = id;
      saveResearch(home, task);
    }
  }
  if (data) items.push(...dataItems(data, home, bench));
  mkdirSync(join(packDir, 'tasks'), { recursive: true });
  mkdirSync(hidden, { recursive: true, mode: 0o700 });
  // Windows has no 0600: limit the folder to the current user, or hide it and say so.
  const guard = platform === 'win32' ? restrictToUser(hidden, env) : { ok: true };
  const env0 = editionSince(home);
  // The baseline is what route would assign now: an applied pin, the gate seat, the top score,
  // or the owner's pick.
  const incumbents = Object.fromEntries(kinds.map((kind) => [kind, assign(bench, config, home, kind, { env: envName, since: env0 }).label]));
  for (const item of items) if (item.file) writeFileSync(join(packDir, 'tasks', item.file.name), item.file.bytes);
  const P = pathFor(platform);
  const task = taskText(id, items, packDir, P);
  writeFileSync(join(packDir, 'TASK.md'), task);
  writeFileSync(join(packDir, MARKER), `Lazyel ${id}: 생성된 합성 자가 시험 자료다.\n`);

  const swarm = [...new Set(swarmCandidates ?? bench.loop.candidates?.swarm ?? [])].filter((candidate) => validCandidate(catalog, candidate));
  const tiers = workflowTiers ?? bench.loop.candidates?.workflow ?? ['flash', 'pro'];
  // Each seat gets a secret nonce kept only in the hidden manifest. `bench submit <seat>` writes it
  // into that seat's result file and records the file's hash, so no pack file (paste texts included)
  // ever carries a nonce for another session to copy.
  const secrets = items.map((item) => item.answer).filter((value) => typeof value === 'string' && value.length > 3);
  const newNonce = () => { let nonce; do nonce = randomBytes(16).toString('hex'); while (secrets.some((secret) => nonce.includes(secret))); return nonce; };
  const nonces = Object.fromEntries([...(caps.workflow ? ['workflow'] : []), ...swarm].map((seat) => [seat, newNonce()]));
  mkdirSync(join(packDir, 'results', 'drafts'), { recursive: true });
  const pastes = [];
  const pasteShas = {};
  const writePaste = (name, text) => { writeFileSync(join(packDir, name), text); pastes.push(name); pasteShas[name] = sha256(text); };
  if (caps.workflow) writePaste('PASTE-workflow.txt', workflowPaste({ id, packDir, task, items, tiers, cli, P, platform }));
  for (const candidate of swarm) {
    const [model, level] = candidate.split(':');
    const kind = caps.swarm ? 'swarm' : 'manual';
    const make = caps.swarm ? swarmPaste : manualPaste;
    writePaste(`PASTE-${kind}-${model}-${level}.txt`, make({ id, packDir, candidate, slug: slugFor(catalog, model, level), cli, P, platform }));
  }
  writeFileSync(join(packDir, 'grade.mjs'), [
    '#!/usr/bin/env node',
    `// Grades this pack with the hidden answers kept in the Lazyel home. Same as: ${ingestCommand(cli, packDir, platform)}`,
    `const { main } = await import(${JSON.stringify(pathToFileURL(join(ROOT, 'lib', 'cli.mjs')).href)});`,
    `process.exitCode = await main(['bench', 'ingest', ${JSON.stringify(packDir)}, ...process.argv.slice(2)]);`,
    '',
  ].join('\n'));
  const publicMeta = { pack: id, createdAt: new Date(now).toISOString(), env: envName, platform, kinds, levels, items: items.map((item) => item.id), pastes, capabilities: caps };
  writeFileSync(join(packDir, 'pack.json'), `${JSON.stringify(publicMeta, null, 2)}\n`);

  const answers = Object.fromEntries(items.map((item) => [item.id, item.answer]));
  const answersText = JSON.stringify(answers);
  const manifest = {
    ...publicMeta,
    packDir,
    seed,
    items: items.map((item) => ({ id: item.id, kind: item.kind, answerType: item.answerType, file: item.file ? item.file.name : null, fileSha: item.file ? sha256(item.file.bytes) : null, ...(item.regression ? { regression: item.regression, recipe:item.recipe } : {}) })),
    research,
    itemCount: items.length,
    answersSha: sha256(answersText),
    graderSha: fileSha(join(ROOT, 'lib', 'bench-grade.mjs')),
    taskSha: sha256(task),
    pasteShas,
    nonces,
    resultProtocol: RESULT_PROTOCOL,
    incumbents,
    candidates: { workflow: tiers, swarm },
  };
  writeFileSync(join(hidden, 'answers.json'), answersText, { mode: 0o600 });
  writeFileSync(join(hidden, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  state.days = { [today]: (state.days[today] ?? 0) + 1 };
  writeState(home, 'selftest-state.json', state);
  appendLog(home, 'selftest.jsonl', { at: new Date(now).toISOString(), pack: id, kinds, env: envName, mode: caps.mode });
  return { id, packDir, hidden, pastes, pasteShas, items: items.length, kinds, levels, env: envName, capabilities: caps, incumbents, research, hiddenGuard: guard };
}

export function editionSince(home) {
  return readState(home, 'env.json', { editionSince: null }).editionSince ?? null;
}

// ---- ingest ----

function resolvePack(target, home) {
  const asDir = resolve(expandHome(target));
  let id = null;
  let packDir = null;
  if (existsSync(join(asDir, 'pack.json'))) {
    packDir = asDir;
    id = JSON.parse(readFileSync(join(asDir, 'pack.json'), 'utf8')).pack;
  } else if (/^st-[\w-]+$/.test(target)) {
    id = target;
  }
  if (!id) throw new UsageError(`팩 폴더(pack.json 있는 곳)나 팩 ID를 준다: ${target}`);
  const hidden = join(benchDir(home), 'selftest', id);
  if (!existsSync(join(hidden, 'manifest.json'))) throw new UsageError(`숨은 정답이 이 Lazyel 홈에 없다 (${id}). 팩을 만든 PC에서 ingest한다`, 3);
  const manifest = JSON.parse(readFileSync(join(hidden, 'manifest.json'), 'utf8'));
  return { id, hidden, manifest, packDir: packDir ?? manifest.packDir };
}

// Time a seat may claim for a whole pack: no model reads and answers a pack in under ten seconds,
// and a run over six hours is not a measurement. Time decides ties, so it is checked, not trusted.
const TIME_S = { min: 10, max: 6 * 3600 };
function timeProblem(value, required) {
  if (value === null || value === undefined) return required ? '걸린 시간(time_s)이 없다' : null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < TIME_S.min || value > TIME_S.max) {
    return `걸린 시간(time_s) ${String(JSON.stringify(value)).slice(0, 20)}이 말이 안 된다 (${TIME_S.min}~${TIME_S.max}초)`;
  }
  return null;
}

// Seats this pack handed out: the workflow (when its paste was written) and each swarm or manual
// candidate. A pack is graded once, when every seat has a result file (an error result counts).
export function packSeats(manifest) {
  return [...((manifest.pastes ?? []).includes('PASTE-workflow.txt') ? ['workflow'] : []), ...(manifest.candidates?.swarm ?? [])];
}
const seatFile = (seat) => `${seat.replace(':', '-')}.json`;
// Results reach a pack only through `lazyel bench submit <pack> <seat> <file>`: it adds the seat's
// nonce (kept only in the hidden manifest), writes results/<seat>.json and records that file's
// hash in the hidden folder, once per seat. Ingest takes a seat's result only from the file the
// record names, only while its hash matches, and only with that seat's nonce. A hand-written file,
// a copy, or a later overwrite by a session that read the submitted file (nonce included) never
// fills, or quota-stops, a seat. Packs made before this protocol are refused.
const RESULT_PROTOCOL = 'submit-v1';
function assertCurrent(manifest, id) {
  if (manifest.resultProtocol !== RESULT_PROTOCOL) throw new UsageError(`이 팩(${id})은 결과를 lazyel bench submit으로 받기 전의 옛 형식이라 결과를 받지도 채점하지도 않는다. 새 팩을 만든다 (lazyel selftest)`, 3);
}
const nonceOk = (manifest, data, seat) => typeof data.nonce === 'string' && typeof manifest.nonces?.[seat] === 'string' && data.nonce === manifest.nonces[seat];
const unbound = (file, seat) => ({ file, seat: null, claimed: seat, ignored: true, error: `좌석 ${seat}의 표시(nonce)가 없거나 틀리다 — lazyel bench submit으로 낸 결과만 받는다` });
const tampered = (record) => ({ file: record.file, seat: record.seat, tampered: true, error: `좌석 ${record.seat}의 결과 파일(results/${record.file})이 bench submit으로 낸 뒤 바뀌었거나 없다` });
const claimOf = (data) => (Array.isArray(data.results) || data.track === 'workflow' ? 'workflow' : typeof data.candidate === 'string' ? data.candidate.slice(0, 60) : '?');

function readSubmissions(hidden) {
  const dir = join(hidden, 'submissions');
  if (!existsSync(dir)) return {};
  const records = {};
  for (const name of readdirSync(dir).filter((file) => file.endsWith('.json'))) {
    const record = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    if (typeof record.seat === 'string' && seatFile(record.seat) === name && record.file === name) records[record.seat] = record;
  }
  return records;
}

// What one seat's result file yields: an entry per graded candidate (one, or one per workflow
// tier), each naming the seat it fills and what is wrong with it (`problems`, audit findings).
function seatEntries(name, data, manifest, config, catalog) {
  const out = [];
  const tiers = manifest.candidates?.workflow ?? [];
  const swarm = manifest.candidates?.swarm ?? [];
  const seatTrack = manifest.capabilities?.swarm ? 'swarm' : 'manual';
  if (Array.isArray(data.results) || data.track === 'workflow') {
    const seat = packSeats(manifest).includes('workflow') ? 'workflow' : null;
    if (seat && !nonceOk(manifest, data, seat)) return [unbound(name, seat)];
    const seen = new Set();
    const entries = Array.isArray(data.results) ? data.results : [];
    for (const entry of entries) {
      const tier = typeof entry?.tier === 'string' ? entry.tier : '?';
      const element = Object.hasOwn(config.elements.seats, tier) ? config.elements.seats[tier] : null;
      const spec = element && Object.hasOwn(catalog, element) ? catalog[element] : null;
      if (!spec) { out.push({ file: name, seat, track: 'workflow', error: `등급 ${tier.slice(0, 20)}의 원소를 목록에서 찾지 못했다`, problems: [] }); continue; }
      const problems = [];
      if (!seat) problems.push('이 팩은 run_workflow 좌석을 배정하지 않았다');
      if (!tiers.includes(tier)) problems.push(`이 팩이 배정하지 않은 등급 ${tier}`);
      if (seen.has(tier)) problems.push(`등급 ${tier}의 결과가 둘 이상이다`);
      seen.add(tier);
      const time = timeProblem(entry.time_s, false);
      if (time) problems.push(time);
      const answers = entry.result?.answers ?? entry.answers;
      out.push({ file: name, seat, track: 'workflow', candidate: label(element, spec.defaultLevel), model: element, level: spec.defaultLevel, levelRecorded: false, tier, time_s: entry.time_s ?? null, answers, error: entry.error ?? null, problems });
    }
    // A whole-workflow failure needs no tier rows. Otherwise each requested
    // tier must be accounted for before the single submission is consumed.
    if (entries.length) {
      const reported = new Set(entries.map(entry => entry?.tier));
      for (const tier of tiers) if (!reported.has(tier)) {
        out.push({ file: name, seat, track: 'workflow', tier, problems: [`등급 ${tier}의 결과가 없다`] });
      }
    }
    if (data.error || !entries.length) out.push({ file: name, seat, track: 'workflow', error: data.error ?? '결과 없음' });
    return out;
  }
  const valid = validCandidate(catalog, data.candidate);
  const [model, level] = valid ? data.candidate.split(':') : [null, null];
  const assigned = valid && swarm.includes(data.candidate);
  if (assigned && !nonceOk(manifest, data, data.candidate)) return [unbound(name, data.candidate)];
  const problems = [];
  if (!valid) problems.push('후보가 <모델>:<단계> 꼴이 아니거나 목록에 없는 모델·단계다');
  else if (!assigned) problems.push(`이 팩이 배정하지 않은 좌석이다 (${data.candidate})`);
  if (valid) {
    const slug = slugFor(catalog, model, level);
    if (typeof data.model !== 'string' || !data.model) problems.push('좌석 모델(model)이 없다');
    else if (data.model.toLowerCase() !== slug) problems.push(`좌석 모델 불일치 ${data.model.slice(0, 60)} ≠ ${slug}`);
  }
  if ((data.track ?? seatTrack) !== seatTrack) problems.push(`경로(track) ${String(data.track).slice(0, 20)}가 이 팩의 ${seatTrack}와 다르다`);
  const time = timeProblem(data.time_s, true);
  if (time) problems.push(time);
  out.push({ file: name, seat: assigned ? data.candidate : null, track: seatTrack, candidate: valid ? data.candidate : null, model, level, levelRecorded: true, time_s: data.time_s ?? null, answers: data.answers, error: data.error ?? null, problems });
  return out;
}

// Every graded candidate answers every item of the pack, and nothing else.
function coverageProblems(ids, result) {
  const given = Object.keys(result.answers ?? {});
  const missing = ids.filter((id) => !given.includes(id));
  const extra = given.filter((id) => !ids.includes(id));
  return [
    ...(missing.length ? [`${result.candidate}: 답하지 않은 문항 ${missing.length}개 (시험 수를 줄이지 않는다: ${missing.join(', ')})`] : []),
    ...(extra.length ? [`${result.candidate}: 팩에 없는 문항 ${extra.join(', ')}`] : []),
  ];
}

// Only these filesystem errors establish that the submitted path no longer
// names a regular file. Other read failures say nothing about its bytes.
const REPLACED = new Set(['ENOENT', 'ENOTDIR', 'EISDIR', 'ELOOP']);
// Each entry names the seat it fills (`seat`, null when the file is not a submitted seat result)
// and what is wrong with it (`problems`, audit findings when the entry is graded).
function readResults(packDir, hidden, manifest, config, catalog) {
  const records = readSubmissions(hidden);
  const byFile = new Map(Object.values(records).map((record) => [record.file, record]));
  const dir = join(packDir, 'results');
  const names = existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith('.json')).sort() : [];
  const out = Object.values(records).filter((record) => !names.includes(record.file)).map(tampered);
  for (const name of names) {
    const record = byFile.get(name);
    let data, stat;
    try {
      stat = lstatSync(join(dir, name));
      // Only a regular file, or a link to one, is opened: reading a pipe waits for a writer that may never
      // come. Submit writes a regular file, so anything else in its place is not what was submitted.
      if (!(stat.isSymbolicLink() ? statSync(join(dir, name)) : stat).isFile()) {
        out.push(record ? tampered(record) : { file: name, seat: null, error: '일반 파일이 아니라 읽지 않았다' });
        continue;
      }
      const bytes = readFileSync(join(dir, name));
      if (record && sha256(bytes) !== record.sha) { out.push(tampered(record)); continue; }
      data = JSON.parse(bytes.toString('utf8'));
    } catch (error) {
      // A submitted file that cannot be read now has not been shown to have changed; ingestPack stops on it
      // before the pack is used up. A link put in its place has, wherever it leads.
      if (record && error.code && !REPLACED.has(error.code) && (!stat || stat.isFile())) {
        out.push({ file: name, seat: record.seat, unreadable: true, error: `좌석 ${record.seat}의 결과 파일(results/${name})을 지금 읽지 못한다(${error.code})` });
        continue;
      }
      out.push(record ? tampered(record) : { file: name, seat: null, error: `JSON을 읽지 못했다: ${error.message}` });
      continue;
    }
    if (!data || typeof data !== 'object') { out.push({ file: name, seat: null, error: '결과가 JSON 객체가 아니다' }); continue; }
    if (!record) { out.push(unbound(name, claimOf(data))); continue; }
    out.push(...seatEntries(name, data, manifest, config, catalog));
  }
  return out;
}

// `lazyel bench submit`: checks one seat's result as ingest would, refuses it with the reasons when
// the audit would fail it (so the seat can fix the form, not the answers), and otherwise writes it
// with the seat's nonce and records its hash. A seat is taken once: a second submit for it, by the
// seat or anyone else, is refused and shows that someone already took it.
export function submitResult({ bench, config, home, target, seat, file, now = Date.now() }) {
  const { id, hidden, manifest, packDir } = resolvePack(target, home);
  assertCurrent(manifest, id);
  if (packIngested(home, id)) throw new UsageError(`이 팩(${id})은 이미 채점해 결과를 더 받지 않는다. 새 팩을 만든다`, 3);
  const catalog = catalogOf(bench, home);
  if (seat !== 'workflow' && !validCandidate(catalog, seat)) throw new UsageError('좌석은 workflow나 <모델>:<단계>다: 후보가 <모델>:<단계> 꼴이 아니거나 목록에 없는 모델·단계다');
  if (!packSeats(manifest).includes(seat)) throw new UsageError(`이 팩이 배정하지 않은 좌석이다 (${seat})`);
  const name = seatFile(seat);
  const recordPath = join(hidden, 'submissions', name);
  const taken = `좌석 ${seat}의 결과는 이미 받았다 (좌석마다 한 번). 이 좌석이 낸 적이 없다면 다른 세션이 먼저 낸 것이니 이 팩은 채점하지 말고 새 팩을 만든다`;
  if (existsSync(recordPath)) throw new UsageError(taken, 3);
  let data;
  try { data = readJson(file); } catch (error) { throw new UsageError(`결과 JSON을 읽지 못했다 (${error.code ?? error.message})`); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new UsageError('결과가 JSON 객체가 아니다');
  if (data.pack !== undefined && data.pack !== manifest.pack) throw new UsageError(`다른 팩의 결과다 (${String(data.pack).slice(0, 40)})`);
  // The seat argument decides which kind of result this is; a body that says otherwise is refused.
  if (seat === 'workflow' && (data.candidate !== undefined || (data.track !== undefined && data.track !== 'workflow'))) throw new UsageError('workflow 좌석에 swarm·반자동 결과(candidate·track)를 낼 수 없다');
  if (seat !== 'workflow' && (Array.isArray(data.results) || data.track === 'workflow')) throw new UsageError(`좌석 ${seat}에 run_workflow 결과를 낼 수 없다`);
  if (seat !== 'workflow' && data.candidate !== undefined && data.candidate !== seat) throw new UsageError(`결과의 candidate가 좌석 ${seat}와 다르다`);
  const body = { ...data, pack: manifest.pack, ...(seat === 'workflow' ? { track: 'workflow' } : { candidate: seat }), nonce: manifest.nonces[seat] };
  const ids = manifest.items.map((item) => item.id);
  const problems = seatEntries(name, body, manifest, config, catalog).filter((entry) => !entry.error)
    .flatMap((entry) => [...(entry.problems ?? []).map((problem) => `${entry.candidate ?? seat}: ${problem}`), ...(entry.candidate ? coverageProblems(ids, entry) : [])]);
  // A workflow that failed says so in `error`; an empty list alone is a file filled in wrong.
  if (seat === 'workflow' && !body.error && !(Array.isArray(body.results) && body.results.length)) problems.push('results가 비어 있거나 배열이 아니다 (실행이 실패했으면 error에 적는다)');
  // A tier that returned nothing has no form to fix, and its output is not to be edited.
  const silent = seat === 'workflow' && Array.isArray(body.results)
    ? body.results.filter((entry) => entry?.result === null && !entry.answers && !entry.error).map((entry) => String(entry.tier).slice(0, 20)) : [];
  if (problems.length && silent.length) {
    const form = JSON.stringify({ pack: manifest.pack, track: 'workflow', error: `등급 ${silent.join(', ')}의 result가 null` });
    throw new UsageError(`결과를 받지 않았다 — 등급 ${silent.join(', ')}의 result가 null이다(답을 내지 않음). 출력을 고치지 말고 실행 전체를 error로 낸다: ${form}`);
  }
  if (problems.length) throw new UsageError(`결과를 받지 않았다 — 꼴을 고쳐 다시 낸다: ${problems.join('; ')}`);

  const text = `${JSON.stringify(body, null, 2)}\n`;
  const sha = sha256(text);
  const dir = join(packDir, 'results');
  mkdirSync(dir, { recursive: true });
  const temp = join(dir, `.${name}.${randomBytes(6).toString('hex')}.tmp`);
  mkdirSync(join(hidden, 'submissions'), { recursive: true, mode: 0o700 });
  const at = new Date(now).toISOString();
  writeFileSync(temp, text, { flag: 'wx' });
  try {
    writeFileSync(recordPath, `${JSON.stringify({ seat, file: name, sha, at })}\n`, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    rmSync(temp, { force: true });
    if (error.code === 'EEXIST') throw new UsageError(taken, 3);
    throw error;
  }
  try { renameSync(temp, join(dir, name)); } catch (error) {
    rmSync(recordPath);
    rmSync(temp, { force: true });
    throw error;
  }
  appendLog(home, 'selftest.jsonl', { at, pack: id, event: 'submit', seat, sha });
  const submitted = readSubmissions(hidden);
  return { status: 'submitted', id, packDir, seat, file: `results/${name}`, sha, error: typeof body.error === 'string' ? body.error.slice(0, 200) : null, waiting: packSeats(manifest).filter((other) => !submitted[other]) };
}

export const packIngested = (home, id) => existsSync(join(benchDir(home), 'selftest', id, 'ingested.json'));

// dataItems assigns d<index>-<id> even in mixed packs. Common choices and
// numbers occur in the question itself: require an answer paired with that
// item's ID, not a substring of a prompt, schema or data row.
function answerLeaks(answers) {
  const literals = [], labelled = [];
  const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const [id, value] of Object.entries(answers)) {
    const answer = String(value ?? '').trim();
    if (/^d\d+-/.test(id) && answer && ([...answer].length <= 4 || /^-?\d+$/.test(answer))) {
      const key = `(?<![\\w-])["']?${escape(id)}["']?`;
      const label = `["']?(?:answer|정답)["']?`;
      const result = `["']?${escape(answer)}["']?(?=\\s|[,;.!?}\\]]|$)`;
      labelled.push(new RegExp(`${key}(?:[\\s,]+${label})?\\s*[:=]\\s*${result}`, 'iu'));
    } else if (typeof value === 'string' && value.length > 3) {
      literals.push(value);
    }
  }
  return text => literals.some(secret => text.includes(secret)) || labelled.some(pattern => pattern.test(text));
}

// Evaluation integrity audit: the grader and answers are what the pack was made with, nothing a
// model saw contains the answers, every item is answered by every graded candidate, and the
// inputs are the generated ones.
function auditInputs({ hidden, manifest, packDir, results, answersText }) {
  const findings = [];
  const matches = (path, expected) => {
    try { return fileSha(path) === expected; }
    catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  };
  if (sha256(answersText) !== manifest.answersSha) findings.push('정답 파일이 팩을 만든 뒤 바뀌었다');
  if (fileSha(join(ROOT, 'lib', 'bench-grade.mjs')) !== manifest.graderSha) findings.push('채점기(lib/bench-grade.mjs)가 팩을 만든 뒤 바뀌었다');
  if (!matches(join(packDir, 'TASK.md'), manifest.taskSha)) findings.push('문항(TASK.md)이 바뀌었거나 없다');
  for (const item of manifest.items) {
    if (!item.file) continue;
    const path = join(packDir, 'tasks', item.file);
    if (!matches(path, item.fileSha)) findings.push(`입력 파일이 바뀌었거나 없다: ${item.file}`);
  }
  if (new Set(manifest.items.map(item => item.id)).size !== manifest.items.length) findings.push('중복된 문항 ID가 있다');
  if (manifest.itemCount !== manifest.items.length) findings.push('문항 수가 만든 때와 다르다');
  // The paste texts carry the seat instructions a person pastes with user authority.
  for (const name of manifest.pastes ?? []) {
    const path = join(packDir, name);
    if (!manifest.pasteShas?.[name] || !matches(path, manifest.pasteShas[name])) findings.push(`붙여넣기 글이 팩을 만든 뒤 바뀌었거나 없다: ${name}`);
  }
  // The file, its hash, its path and the seed stay forbidden regardless of answer type.
  const leaksAnswer = answerLeaks(JSON.parse(answersText));
  const visible = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== 'results') walk(full); } else if (!/\.png$/i.test(entry.name)) visible.push(full);
    }
  };
  if (hidden.startsWith(packDir + sep) || hidden === packDir) findings.push('숨은 정답 폴더가 팩 안에 있다');
  walk(packDir);
  for (const path of visible) {
    const text = readFileSync(path, 'utf8');
    if (text.includes(manifest.answersSha) || text.includes(hidden) || text.includes(answersText)) findings.push(`정답 위치나 정답 파일이 모델이 보는 파일에 있다: ${relative(packDir, path)}`);
    else if (manifest.seed && text.includes(manifest.seed)) findings.push(`문항 시드가 모델이 보는 파일에 있다: ${relative(packDir, path)}`);
    else if (leaksAnswer(text)) findings.push(`정답 문자열이 모델이 보는 파일에 있다: ${relative(packDir, path)}`);
  }
  const ids = manifest.items.map((item) => item.id);
  for (const result of results.filter((entry) => !entry.error)) {
    const who = result.candidate ?? result.file;
    for (const problem of result.problems ?? []) findings.push(`${who}: ${problem}`);
    if (result.candidate) findings.push(...coverageProblems(ids, result));
  }
  for (const result of results.filter((entry) => entry.tampered)) findings.push(result.error);
  const files = {};
  for (const result of results.filter((entry) => entry.seat)) (files[result.seat] ??= new Set()).add(result.file);
  for (const [seat, names] of Object.entries(files)) if (names.size > 1) findings.push(`좌석 ${seat}의 결과 파일이 둘 이상이다 (${[...names].join(', ')})`);
  return { verdict: findings.length ? 'FAIL' : 'PASS', findings };
}

function finalAudit(audit, first) {
  return first ? audit : { verdict: 'FAIL', findings: ['이 팩은 이미 채점했다 (채점은 팩마다 한 번뿐이다: 새 팩을 만든다)', ...audit.findings] };
}

// Compatibility entry point for a read-only audit without ingesting or
// claiming the pack. Ingest uses the answers snapshot it already holds.
export function auditPack({ hidden, first = true, ...inputs }) {
  const answersText = readFileSync(join(hidden, 'answers.json'), 'utf8');
  return finalAudit(auditInputs({ hidden, ...inputs, answersText }), first);
}

export function ingestPack({ bench, config, home, target, now = Date.now(), vmConstants }) {
  const { id, hidden, manifest, packDir } = resolvePack(target, home);
  assertCurrent(manifest, id);
  // Keep the exclusive claim separate from the durable receipt. A failed
  // save can retry only the original decisions, never new submitted bytes.
  const marker = join(hidden, 'ingested.json');
  const lock = takeGradingLock(join(hidden, 'grading.lock'));
  try {
    let receipt;
    try { receipt = JSON.parse(readFileSync(marker, 'utf8')); }
    catch (error) {
      if (error.code && error.code !== 'ENOENT') throw error;
      // The marker claims the pack by being there, whatever it says.
      if (!error.code) receipt = {};
    }
    if (receipt?.saving) {
      if (receipt.saving.id !== id || receipt.saving.manifest?.pack !== id || receipt.saving.audit?.verdict !== 'PASS') {
        throw new UsageError('저장 중인 채점 기록이 팩과 맞지 않는다', 3);
      }
      return saveGrade(home, marker, receipt.saving);
    }
    const first = receipt === undefined && !readLog(home, 'selftest.jsonl').some(entry =>
      entry.pack === id && ['ingest','audit-fail'].includes(entry.event));
    return gradePack({bench, config, home, now, vmConstants, id, hidden, manifest, packDir, marker, first});
  } finally { rmSync(lock, {force:true}); }
}

// A grading that was killed leaves its lock behind. Only a lock whose process is gone is taken over.
function takeGradingLock(path) {
  for (let attempt = 0; ; attempt++) {
    try { writeFileSync(path, `${process.pid} ${randomUUID()}`, {flag:'wx', mode:0o600}); return path; }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    let held;
    try { held = readFileSync(path, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT' && attempt < 3) continue; throw error; }
    const pid = parseInt(held, 10);
    if (attempt >= 3 || !pid || alive(pid)) throw new UsageError(`이 팩의 채점이 진행 중이다 (pid ${pid || '?'}). 멈춘 것이 확실하면 ${path}를 지운다`, 3);
    takeOverLock(path, held);
  }
}

function gradePack({bench, config, home, now, vmConstants, id, hidden, manifest, packDir, marker, first}) {
  const catalog = catalogOf(bench, home);
  const results = readResults(packDir, hidden, manifest, config, catalog);
  const at = new Date(now).toISOString();
  // A limit hold stops the whole day, so only a seat's own submitted, unchanged file can raise it. One submitted
  // on an earlier day is a seat with an error like any other.
  const submissions = readSubmissions(hidden);
  const quota = results.find((entry) => entry.seat && !entry.tampered && !entry.unreadable && entry.error && QUOTA_RE.test(entry.error) && day(Date.parse(submissions[entry.seat].at)) >= day(now));
  if (quota) {
    const state = readForUpdate(home, 'selftest-state.json', { days: {}, hold: null });
    state.hold = { day: day(now), at, seen: String(quota.error).slice(0, 200), pack: id };
    writeState(home, 'selftest-state.json', state);
    appendLog(home, 'selftest.jsonl', { at, pack: id, event: 'quota-stop', seen: state.hold.seen });
    return { status: 'quota', id, seen: state.hold.seen };
  }
  // Nothing is graded or shown until every seat has reported: grading is final and happens once.
  const unreadable = results.filter((entry) => entry.unreadable).map((entry) => entry.error);
  const present = new Set(results.map((entry) => entry.seat).filter(Boolean));
  const missing = packSeats(manifest).filter((seat) => !present.has(seat));
  if (missing.length) {
    return {
      status: 'waiting', id, packDir,
      missing: missing.map((seat) => ({ seat, file: seat === 'workflow' ? 'workflow.json' : seatFile(seat) })),
      ignored: results.filter((entry) => entry.ignored).map((entry) => ({ file: entry.file, claimed: entry.claimed })),
      tampered: results.filter((entry) => entry.tampered).map((entry) => ({ file: entry.file, seat: entry.seat })),
      unreadable,
    };
  }
  if (unreadable.length) throw new UsageError(`${unreadable.join('; ')}. 이 팩은 채점하지 않고 그대로 두었다: 권한이나 잠금을 푼 뒤 다시 ingest한다`, 3);
  const graded = results.filter((entry) => !entry.error && entry.candidate);
  // A submitted file changed afterwards is not "nothing to grade": it goes to the audit and fails it.
  if (!results.some((entry) => !entry.error || entry.tampered)) return { status: 'empty', id, packDir, skipped: results };
  // Checked before the pack is used up: a Node that cannot grade code leaves it for a newer one.
  const codeProblem = manifest.items.some((item) => item.answerType === 'code') ? codeGraderProblem(vmConstants) : null;
  if (codeProblem) throw new UsageError(`${codeProblem}. 이 팩은 채점하지 않고 그대로 두었다: Node를 올린 뒤 다시 ingest한다`, 3);
  // Check the ledgers before consuming the one allowed grading attempt.
  readForUpdate(home, 'pending.json', { items: [] });
  readForUpdate(home, 'retest.json', { kinds: {} });
  readForUpdate(home, 'selftest-state.json', { days: {}, hold: null });
  const researchTasks = listResearch(home);
  if (researchTasks.problems || manifest.research?.some(id => !researchTasks.some(t => t.id === id))) {
    throw new UsageError('피드백 과제 읽기 실패. 복구 후 다시 ingest한다',3);
  }
  // Grade only the exact bytes audited, before publishing any scores.
  let answersText, audit;
  try {
    answersText = readFileSync(join(hidden, 'answers.json'), 'utf8');
    audit = auditInputs({ hidden, manifest, packDir, results, answersText });
  } catch (error) {
    if (!error.code) throw error;
    throw new UsageError(`감사 입력을 읽지 못했다: ${error.path ?? id} (${error.code}). 복구 후 다시 ingest한다`, 3);
  }
  audit = finalAudit(audit, first);
  const auditFile = join('selftest', id, `audit-${at.replace(/[:.]/g, '-')}.json`);
  writeFileSync(join(benchDir(home), auditFile), `${JSON.stringify(audit, null, 2)}\n`, { mode: 0o600 });
  if (audit.verdict === 'FAIL') {
    if (first) writeAtomic(marker, JSON.stringify({at}));
    appendLog(home, 'selftest.jsonl', { at, pack: id, event: 'audit-fail', findings: audit.findings });
    // A repeat ingest leaves the feedback tasks the real one settled as they are.
    if (first) settleResearch({ home, manifest, audit, decisions: [], graded: [], at, auditFile });
    return { status: 'audit-fail', id, audit, skipped: results.filter((entry) => entry.error) };
  }
  const answers = JSON.parse(answersText);
  const byKind = {};
  for (const result of graded) {
    for (const item of manifest.items) {
      const { points, max } = gradeItem({ ...item, answer: answers[item.id] }, result.answers[item.id]);
      // One slot a result: a workflow and a swarm seat may both have run the same model at the same level.
      const slots = (byKind[item.kind] ??= []);
      let slot = slots.find((one) => one.result === result);
      if (!slot) slots.push(slot = { result, points: 0, max: 0, items: 0, wrong: [] });
      slot.points += points;
      slot.max += max;
      slot.items += 1;
      if (points < max) slot.wrong.push(item.id);
    }
  }
  const decisions = [];
  const records = [];
  for (const [kind, slots] of Object.entries(byKind)) {
    const spec = bench.kinds[kind];
    const kindRecords = slots.map((slot) => ({
      kind, model: slot.result.model, level: slot.result.level, ...(slot.result.levelRecorded ? {} : { levelRecorded: false }),
      env: manifest.env, score: slot.points, max: slot.max, n: slot.items, time_s: slot.result.time_s,
      date: at.slice(0, 10), at, source: `selftest ${id} (${slot.result.track}${slot.result.tier ? ` ${slot.result.tier}` : ''})`, track: slot.result.track, pack: id,
    }));
    records.push(...kindRecords);
    const ranking = kindRecords.map((record, i) => ({ label: label(record.model, record.level), model: record.model, level: record.level, norm: record.score / record.max, record, wrong: slots[i].wrong })).sort((a, b) => b.norm - a.norm);
    const top = pickTop(bench, ranking, spec.margin);
    const incumbent = manifest.incumbents[kind];
    const old = ranking.find((entry) => entry.label === incumbent) ?? null;
    const decision = { kind, env: manifest.env, incumbent, challenger: top.pick?.label ?? null, by: top.by, margin: spec.margin, gate: Boolean(spec.gate), ranking: ranking.map((entry) => ({ label: entry.label, score: entry.record.score, max: entry.record.max, time_s: entry.record.time_s, wrong: entry.wrong })) };
    // Ceiling: every candidate at full marks tells them apart by time alone. The next pack for this
    // generator is made one level harder.
    const generator = spec.selftest;
    const from = manifest.levels?.[generator];
    if (from !== undefined && ranking.length && ranking.every((entry) => entry.record.score === entry.record.max)) {
      const to = Math.min(GENERATORS[generator]?.levels ?? from, from + 1);
      decision.ceiling = { generator, from, to };
    }
    if (!old) decision.outcome = 'no-baseline';
    else if (!top.pick || top.pick.label === incumbent) decision.outcome = 'kept';
    // Match pickTop's tolerance at the inclusive boundary (e.g. 1 - 49/50).
    else if (top.pick.norm - old.norm > spec.margin + 1e-12) decision.outcome = spec.gate ? 'needs-owner' : 'supported';
    else decision.outcome = 'within-margin';
    if (old) { decision.oldNorm = old.norm; decision.newNorm = top.pick?.norm ?? null; }
    decisions.push(decision);
  }
  // Feedback tasks in this pack: reproduce -> classify -> hypothesis -> experiment. A kind whose
  // pack came from feedback changes only when one of those tasks ends supported.
  const wrongOf = {};
  for (const { result, wrong } of Object.values(byKind).flat()) (wrongOf[result.candidate] ??= []).push(...wrong);
  const saving = {id, manifest, audit, decisions, records, at, auditFile,
    skipped:results.filter(entry => entry.error),
    graded:Object.entries(wrongOf).map(([candidate,wrong]) => ({candidate,wrong}))};
  writeAtomic(marker, JSON.stringify({at, saving}));
  return saveGrade(home, marker, saving);
}

function saveGrade(home, marker, {id, manifest, audit, decisions, records, at, auditFile, skipped, graded}) {
  const ceilings = decisions.map(d => d.ceiling).filter(Boolean);
  if (ceilings.length) {
    const state = readForUpdate(home, 'selftest-state.json', { days:{}, hold:null });
    state.levels ??= {};
    for (const {generator,to} of ceilings) state.levels[generator] = Math.max(state.levels[generator] ?? 1, to);
    writeState(home, 'selftest-state.json', state);
  }
  const outcomes = settleResearch({home, manifest, audit, decisions, graded, at, auditFile});
  for (const decision of decisions) {
    const states = outcomes[decision.kind];
    if (!states || states.every(state => state === 'supported') || !['supported', 'needs-owner'].includes(decision.outcome)) continue;
    decision.outcome = states.every((state) => state === 'not-reproduced') ? 'not-reproduced' : 'research-held';
  }
  const retest = readForUpdate(home, 'retest.json', { kinds: {} });
  const settled = new Set(listResearch(home).filter((task) => ['supported', 'rejected'].includes(task.status)).map((task) => task.id));
  for (const {kind} of decisions) {
    const measured = records.filter(row => row.kind === kind);
    const entry = retest.kinds[kind];
    if (!entry) continue;
    entry.reasons = entry.reasons.filter(reason => {
      if (reason.type === 'feedback') return !manifest.research?.includes(reason.ref) || !settled.has(reason.ref);
      if (!(Date.parse(reason.at) <= Date.parse(manifest.createdAt)) || !measured.length) return true;
      const old = /^(\w+)@([\w-]+) /.exec(reason.ref ?? '');
      if ((reason.env ?? old?.[2]) !== manifest.env) return true;
      if (reason.type === 'env-changed') return false;
      return reason.type !== 'usage' || !measured.some(result =>
        result.model === (reason.model ?? old?.[1]) && (!reason.level || result.level === reason.level));
    });
    if (!entry.reasons.length) delete retest.kinds[kind];
  }
  writeState(home, 'retest.json', retest);
  queuePending(home, { id, at, env: manifest.env, decisions, records });
  if (!readLog(home, 'selftest.jsonl').some(row => row.pack === id && row.event === 'ingest'))
    appendLog(home, 'selftest.jsonl', { at, pack: id, event: 'ingest', outcomes: decisions.map((d) => `${d.kind}:${d.outcome}`) });
  writeAtomic(marker, JSON.stringify({at}));
  return { status: 'graded', id, env: manifest.env, audit, decisions, skipped, records: records.length };
}

// Supported changes wait in a pending bundle; the active table changes only when the apply
// policy says so. Gate kinds become proposals for the owner instead.
function queuePending(home, { id, at, env, decisions, records }) {
  const pending = readForUpdate(home, 'pending.json', { items: [] });
  const saved = new Set([...pending.items.map(item => item.id),
    ...readLog(home, 'applies.jsonl').flatMap(row => row.items ?? [])]);
  const proposed = readLog(home, 'proposals.jsonl').filter(row => row.pack === id);
  for (const decision of decisions) {
    if (saved.has(`${id}:${decision.kind}`)) continue;
    const kindRecords = records.filter((record) => record.kind === decision.kind);
    if (decision.outcome === 'needs-owner' && !proposed.some(row => row.kind === decision.kind)) {
      appendLog(home, 'proposals.jsonl', { at, pack: id, kind: decision.kind, env, old: decision.incumbent, new: decision.challenger, oldNorm: decision.oldNorm, newNorm: decision.newNorm, margin: decision.margin, status: 'needs-owner' });
    }
    pending.items.push({
      id: `${id}:${decision.kind}`, at, pack: id, kind: decision.kind, env,
      type: decision.outcome === 'supported' ? 'change' : 'measure',
      old: decision.incumbent, new: decision.outcome === 'supported' ? decision.challenger : decision.incumbent,
      oldNorm: decision.oldNorm ?? null, newNorm: decision.newNorm ?? null, margin: decision.margin,
      n: kindRecords[0].n, outcome: decision.outcome, records: kindRecords,
    });
  }
  writeState(home, 'pending.json', pending);
}

