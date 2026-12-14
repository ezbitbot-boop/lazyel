// 실행 순서표를 만든다. 같은 seed면 항상 같은 표가 나온다. 파일은 읽지 않는다.
import { RULE } from './score.mjs';

const PREFIX = { A: '/ulw ', B: '/lz ', C: '', D: '' };
export const ORDERS = ['abba', 'alternate'];
export const SETUPS = ['separate', 'swap'];

export function seedToInt(seed) {
  if (Number.isInteger(seed)) return seed >>> 0;
  let h = 0x811c9dc5;
  for (const ch of String(seed)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(list, rand) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export const isAvailable = (task) => task.available === true;

// 고정된 사례 id. 자료가 없는 과제는 자리표시로 1..n을 쓴다.
export function caseIds(task) {
  if (Array.isArray(task.cases)) return task.cases.map((item) => item.id);
  return Array.from({ length: task.n ?? 1 }, (_, i) => i + 1);
}

// 비교군에 머리글(preamble)이 있으면 과제문 앞에 한 줄 띄워 붙인다. D의 런타임 설명이 그것이다.
export function promptFor(arm, text, arms = []) {
  if (!(arm in PREFIX)) throw new Error(`알 수 없는 비교군: ${arm}`);
  const preamble = arms.find((item) => item.id === arm)?.preamble;
  return `${preamble ? `${preamble}\n\n` : ''}${PREFIX[arm]}${text}`;
}

// (과제, 사례, 비교군, 등급, 회차)마다 하나씩인 작업 폴더. 뿌리 폴더 기준 상대 경로다.
export function runFolder({ taskId, caseId, arm, round, tier = null }) {
  return `${taskId}/${caseId}/${arm}${tier ? `-${tier}` : ''}-r${round}`;
}

// 그 비교군을 돌릴 때 플러그인 폴더가 어떤 모습이어야 하는지 적는다.
export function installNote(armId, arms) {
  const arm = arms.find((item) => item.id === armId);
  if (!arm) throw new Error(`알 수 없는 비교군: ${armId}`);
  const others = arms.map((item) => item.plugin).filter((plugin) => plugin && plugin !== arm.plugin);
  const absent = others.length ? ` ${others.join(', ')} 폴더는 없어야 한다.` : '';
  return arm.plugin ? `플러그인 폴더에 ${arm.plugin}만 둔다.${absent}` : `플러그인 폴더를 비운다.${absent}`;
}

function selectTasks(tasks, taskIds, includeUnavailable) {
  const sheetTasks = tasks.filter((task) => !task.methodsOnly);
  if (taskIds) {
    const known = new Set(sheetTasks.map((task) => task.id));
    for (const id of taskIds) if (!known.has(id)) throw new Error(`모르는 과제: ${id}`);
  }
  const wanted = sheetTasks.filter((task) => !taskIds || taskIds.includes(task.id));
  const excluded = includeUnavailable ? [] : wanted.filter((task) => !isAvailable(task));
  const included = wanted.filter((task) => !excluded.includes(task));
  return { included, excluded: excluded.map((task) => ({ id: task.id, missing: task.missing ?? null })) };
}

function runOf(task, caseId, arm, round, tier, arms) {
  const run = { taskId: task.id, caseId, arm, round, folder: runFolder({ taskId: task.id, caseId, arm, round, tier }) };
  if (tier) run.tier = tier;
  if (!isAvailable(task)) return { ...run, placeholder: true, prompt: `<자료 없음: ${task.missing ?? task.id}>` };
  const item = task.cases.find((entry) => entry.id === caseId);
  if (typeof item.prompt === 'string') run.prompt = promptFor(arm, item.prompt, arms);
  else {
    run.promptFile = item.promptFile ?? task.promptFile;
    run.promptPrefix = task.promptPrefix ?? null;
  }
  run.graderCommand = item.graderCommand ?? task.graderCommand ?? null;
  run.graderManual = task.graderManual ?? null;
  run.corpusPath = task.corpusPath ?? null;
  if (item.setup) run.setup = true;
  if (item.cleanup) run.cleanup = item.cleanup;
  return run;
}

// 과제마다(등급을 나눠 돌리면 과제와 등급마다) 사례의 반은 비교군 순서대로, 반은 뒤집힌 순서로
// 돌게 둘로 나눈다. 홀수인 묶음의 남는 하나는 번갈아 다른 쪽에 준다. 그래서 전체로도 과제별로도
// 먼저 도는 쪽이 치우치지 않는다.
function splitByTask(units, rand, round) {
  const groups = new Map();
  for (const unit of units) {
    const key = `${unit.task.id}\n${unit.tier ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), unit]);
  }
  const first = [];
  const second = [];
  let extraToFirst = round % 2 === 1;
  for (const group of groups.values()) {
    const order = shuffle(group, rand);
    const odd = order.length % 2 === 1;
    const half = (order.length + (odd && extraToFirst ? 1 : 0)) >> 1;
    if (odd) extraToFirst = !extraToFirst;
    first.push(...order.slice(0, half));
    second.push(...order.slice(half));
  }
  return [shuffle(first, rand), shuffle(second, rand)];
}

// abba: 앞 묶음은 A, B 순서로, 뒤 묶음은 B, A 순서로 돈다.
// 같은 비교군이 이어지는 구간이 블록이고, 블록 경계에서만 플러그인을 바꾼다.
function abbaRound([first, second], armIds) {
  const steps = [];
  for (const arm of armIds) for (const unit of first) steps.push({ ...unit, arm });
  for (const arm of armIds.slice().reverse()) for (const unit of second) steps.push({ ...unit, arm });
  return steps;
}

// alternate: 사례마다 비교군을 번갈아 돈다. 두 묶음을 한 건씩 번갈아 세우므로 먼저 도는 비교군이
// 묶음을 따라 바뀐다.
function alternateRound([first, second], armIds, round) {
  const order = [];
  for (let i = 0; i < Math.max(first.length, second.length); i++) order.push(...[first[i], second[i]].filter(Boolean));
  const steps = [];
  order.forEach((unit, position) => {
    const offset = (position + round - 1) % armIds.length;
    for (let k = 0; k < armIds.length; k++) steps.push({ ...unit, arm: armIds[(offset + k) % armIds.length] });
  });
  return steps;
}

export function buildSheet({
  tasks,
  arms,
  tiers = [],
  rounds = 1,
  seed = 1,
  includeOptional = false,
  order = 'abba',
  setup = 'swap',
  taskIds = null,
  armIds: named = null,
  tierIds = null,
  includeUnavailable = false,
}) {
  if (!Number.isInteger(rounds) || rounds < 1) throw new Error('rounds는 1 이상의 정수여야 한다');
  if (!ORDERS.includes(order)) throw new Error(`order는 ${ORDERS.join('/')} 중 하나여야 한다`);
  if (!SETUPS.includes(setup)) throw new Error(`setup은 ${SETUPS.join('/')} 중 하나여야 한다`);
  // 한 프로필에서 플러그인을 바꿔 끼우면서 번갈아 돌면 실행마다 교체해야 하고, 빠뜨리면 두 비교군이 섞인다.
  if (order === 'alternate' && setup !== 'separate') throw new Error('alternate 순서는 비교군마다 프로필이 따로 있을 때만 쓴다 (--setup separate)');
  for (const id of named ?? []) if (!arms.some((arm) => arm.id === id)) throw new Error(`모르는 비교군: ${id}`);
  for (const id of tierIds ?? []) if (!tiers.some((tier) => tier.id === id)) throw new Error(`모르는 등급: ${id}`);
  // 이름을 대면 그 비교군만, 댄 순서대로 돈다. 대지 않으면 이름으로만 부르는 비교군(D)은 빠진다.
  const armIds = named ? [...new Set(named)] : arms.filter((arm) => !arm.byName && (includeOptional || !arm.optional)).map((arm) => arm.id);
  if (armIds.length === 0) throw new Error('비교군이 없다');
  const tierOrder = tierIds ? [...new Set(tierIds)] : [null];

  const { included, excluded } = selectTasks(tasks, taskIds, includeUnavailable);
  // 등급을 가리는 과제(보호 자료 과제는 pro만)는 그 밖의 등급에서 뺀다.
  const fits = (task, tier) => tier === null || !task.tiers || task.tiers.includes(tier);
  const tierSkips = included.flatMap((task) => tierOrder.filter((tier) => !fits(task, tier)).map((tier) => ({ id: task.id, tier, why: task.tiersNote ?? null })));
  const units = included.flatMap((task) => tierOrder.filter((tier) => fits(task, tier)).flatMap((tier) => caseIds(task).map((caseId) => ({ task, caseId, tier }))));
  if (units.length === 0) throw new Error('돌릴 실행이 없다. 고른 과제의 자료가 없다');

  const rand = mulberry32(seedToInt(seed));
  const runs = [];
  const blocks = [];
  for (let round = 1; round <= rounds; round++) {
    // 등급을 나눠 돌릴 때는 묶음 안에서 같은 등급끼리 이어 세운다. 뒤 묶음은 등급 순서를 뒤집어,
    // 두 묶음이 맞닿는 가운데 블록에서 모델을 덜 바꾸게 한다.
    const [front, back] = splitByTask(units, rand, round);
    const byTier = (half, tiersInOrder) => tiersInOrder.flatMap((tier) => half.filter((unit) => unit.tier === tier));
    const halves = [byTier(front, tierOrder), byTier(back, tierOrder.slice().reverse())];
    const steps = order === 'abba' ? abbaRound(halves, armIds) : alternateRound(halves, armIds, round);
    for (const { task, caseId, tier, arm } of steps) {
      const run = { seq: runs.length + 1, block: null, ...runOf(task, caseId, arm, round, tier, arms) };
      if (order === 'abba') {
        if (blocks.at(-1)?.arm !== arm) blocks.push({ index: blocks.length + 1, arm, runs: 0, install: installNote(arm, arms) });
        blocks.at(-1).runs += 1;
        run.block = blocks.length;
      }
      runs.push(run);
    }
  }

  const perArm = Object.fromEntries(armIds.map((arm) => [arm, runs.filter((run) => run.arm === arm).length]));
  return {
    order,
    setup,
    rounds,
    seed,
    runs,
    blocks,
    excluded,
    tiers: tierOrder.filter(Boolean),
    tierSkips,
    counts: {
      total: runs.length,
      perArm,
      pairs: units.length * rounds,
      placeholders: runs.filter((run) => run.placeholder).length,
      swaps: Math.max(blocks.length - 1, 0),
    },
  };
}

const indent = (text) => text.replace(/^/gm, '    ');

function headerLines(sheet, arms, root) {
  const { counts, excluded, order, setup } = sheet;
  const perArm = Object.entries(counts.perArm).map(([arm, count]) => `${arm} ${count}`).join(', ');
  const lines = [`실행 순서표: ${counts.total}건 (${perArm}), 짝 ${counts.pairs}개, rounds=${sheet.rounds}, seed=${sheet.seed}`];
  if (order === 'abba') lines.push(`순서: abba. 블록 ${sheet.blocks.length}개, 블록 경계 ${counts.swaps}번. 설치 방식: ${setup}`);
  else lines.push('순서: alternate. 비교군마다 프로필이 따로 있을 때만 유효하다. 설치 방식: separate');
  if (excluded.length) lines.push(`자료가 없어 뺀 과제 ${excluded.length}개: ${excluded.map((task) => task.id).join(', ')}`);
  if (sheet.tiers.length) lines.push(`등급: ${sheet.tiers.join(', ')}. 실행 줄의 등급에 맞는 모델로 대화를 연다. 한 등급 안에서는 모델과 생각 수준을 바꾸지 않는다.`);
  for (const skip of sheet.tierSkips) lines.push(`${skip.id}은 ${skip.tier} 등급에서 뺐다.${skip.why ? ` ${skip.why}` : ''}`);
  if (counts.placeholders) lines.push(`자료 없는 과제의 자리표시 ${counts.placeholders}건이 들어 있다. 그 실행은 돌릴 수 없다.`);
  lines.push(`작업 폴더 뿌리: ${root}. 실행마다 prepare로 새 폴더를 만든다.`);
  lines.push(`품질 기준은 기준마다 판정에 쓸 수 있는 짝이 ${RULE.minPairs}개 이상이어야 통과할 수 있다.`);
  if (order === 'alternate') {
    for (const arm of arms.filter((item) => item.id in counts.perArm)) {
      lines.push(`프로필 ${arm.id} (${arm.label}): ${installNote(arm.id, arms)} 확인: ${arm.check}`);
    }
  }
  return lines;
}

function blockLines(block, sheet, arms) {
  const arm = arms.find((item) => item.id === block.arm);
  const how = sheet.setup === 'separate' ? `프로필 ${arm.id}로 연다. ${block.install}` : `여기서 플러그인을 맞춘다. ${block.install}`;
  return [
    '',
    `== 블록 ${block.index}/${sheet.blocks.length} | 비교군 ${arm.id} (${arm.label}) | 실행 ${block.runs}건 ==`,
    `설치: ${how}`,
    `확인: ${arm.check}`,
  ];
}

function runLines(run, root, tiers) {
  const folder = `${root}/${run.folder}`;
  const tier = run.tier ? ` | tier ${run.tier}` : '';
  const lines = ['', `[${run.seq}] round ${run.round} | arm ${run.arm}${tier} | ${run.taskId} #${run.caseId}`, `  폴더: ${folder}`];
  if (run.placeholder) return [...lines, indent(run.prompt)];
  if (run.tier) lines.push(`  모델: ${tiers.find((item) => item.id === run.tier)?.label ?? run.tier}`);
  lines.push(`  준비: node bench/run.mjs prepare --task ${run.taskId} --case ${run.caseId} --arm ${run.arm}${run.tier ? ` --tier ${run.tier}` : ''} --round ${run.round} --root ${root}`);
  if (run.graderCommand) lines.push(`  채점: ${run.graderCommand.replaceAll('{corpusPath}', run.corpusPath).replaceAll('{workspace}', folder)}`);
  else if (run.graderManual) lines.push(`  채점: ${run.graderManual}`);
  if (run.cleanup) lines.push(`  끝난 뒤: 그 폴더에서 ${run.cleanup}`);
  if (run.prompt) lines.push(indent(run.prompt));
  else lines.push(`  과제문: ${run.corpusPath}/${run.promptFile} (prepare가 붙여 넣을 글을 찍는다)`);
  return lines;
}

export function renderSheet(sheet, { arms, tiers = [], root = '<뿌리>' }) {
  const lines = headerLines(sheet, arms, root);
  let block = 0;
  for (const run of sheet.runs) {
    if (run.block !== null && run.block !== block) {
      block = run.block;
      lines.push(...blockLines(sheet.blocks[block - 1], sheet, arms));
    }
    lines.push(...runLines(run, root, tiers));
  }
  return `${lines.join('\n')}\n`;
}
