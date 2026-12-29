// Stagnation: the same failure again and again, or a tree that swings back and forth. A failed
// check leaves a fingerprint of its output with numbers, hashes and durations masked, so "3 failing
// (1.2s)" and "3 failing (1.4s)" are one failure. The second identical failure prompts a
// discriminating check. Colour codes and the random names of temporary folders are masked too. Later recurrences and A·B·A·B swings still produce warnings.
// From LAZYANTIGRAVITY's stagnation guard and active-learning, and lazyargon's repair tracker.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from '../util.mjs';

const TAIL_LINES = 40;

function masked(output) {
  return String(output ?? '')
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-TAIL_LINES)
    .map((line) => line
      .replace(/(?:\/tmp|\/var\/folders\/[^\s/]+\/[^\s/]+\/T)\/[^\s/:'")]+/g, 'T')
      .replace(/(?:[A-Za-z]:|\/[A-Za-z])[\\/]+(?:Users[\\/]+[^\\/\n:]+[\\/]+AppData[\\/]+Local|Windows)[\\/]+Temp[\\/]+[^\s\\/:'")]+/gi, 'T')
      .replace(/\b[0-9a-f]{7,64}\b/gi, 'H')
      .replace(/\d+(?:\.\d+)?/g, 'N')
      .replace(/\s+/g, ' '));
}

export function failPrint(output) {
  const lines = masked(output);
  return { print: sha256(lines.join('\n')).slice(0, 12), line: (lines.at(-1) ?? '').slice(0, 120) };
}

// Warnings for one new check step, given the check steps before it in the same run.
export function stagnation(earlier, step) {
  const warnings = [];
  const same = earlier.filter((s) => s.index === step.index);
  if (step.verdict === 'failed' && step.failPrint) {
    const repeats = same.filter((s) => s.verdict === 'failed' && s.failPrint === step.failPrint).length + 1;
    if (repeats === 2) warnings.push(`같은 실패가 2번째다 (지문 ${step.failPrint}). 다음 수정 전 두 가설을 가를 판별 검사 하나를 먼저 한다`);
    if (repeats >= 3) warnings.push(`같은 실패가 ${repeats}번째다 (지문 ${step.failPrint}). 같은 방법을 또 하지 말고 가설을 바꾸거나 멈추고 보고한다`);
  }
  const trees = [...same, step].map((s) => s.fingerprint).filter(Boolean).slice(-4);
  if (trees.length === 4 && trees[0] === trees[2] && trees[1] === trees[3] && trees[0] !== trees[1]) {
    warnings.push('작업 폴더가 두 상태 사이를 오간다 (A·B·A·B). 한 고침을 넣었다 뺐다 하고 있다');
  }
  return warnings;
}

// Failed checks of every run in the workspace, grouped by command and fingerprint.
export function failureGroups(workspace, { min = 2, problems = [] } = {}) {
  const runsDir = join(workspace, '.lazyel', 'runs');
  if (!existsSync(runsDir)) return [];
  const groups = new Map();
  for (const id of readdirSync(runsDir).sort()) {
    const file = join(runsDir, id, 'steps.jsonl');
    let text;
    try { text = readFileSync(file, 'utf8'); }
    catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error.code)) problems.push({id,reason:error.code}); continue; }
    for (const raw of text.split('\n')) {
      if (!raw.trim()) continue;
      let step;
      try {
        step = JSON.parse(raw);
      } catch {
        problems.push({id,reason:'JSON'});
        continue;
      }
      if (step?.type !== 'check' || step.verdict !== 'failed' || !step.failPrint) continue;
      const key = `${step.cmd}\0${step.failPrint}`;
      const group = groups.get(key) ?? { cmd: step.cmd, print: step.failPrint, line: step.failLine ?? '', count: 0, runs: new Set() };
      group.count += 1;
      group.runs.add(id);
      groups.set(key, group);
    }
  }
  return [...groups.values()]
    .filter((group) => group.count >= min)
    .map((group) => ({ ...group, runs: [...group.runs] }))
    .sort((a, b) => b.count - a.count || a.print.localeCompare(b.print));
}
