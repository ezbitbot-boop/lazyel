// The plan stage: a run that owes a plan changes nothing until a person has approved that plan.
// LAZYANTIGRAVITY's /ulw-plan wrote a PLAN.md and waited; here the plan goes through the CLI into
// the run record, the hook refuses edits while it is pending, and the approval is the host's
// question to a person. Off unless `--plan` or `lz.plan` asks for it. It only ever narrows what a
// session may do.

import { oneLine, sha256 } from './util.mjs';

export const PLAN_MAX_STEPS = 12;
const STEP_MAX_BYTES = 300;

// What a run with a pending plan may still call: look, hand in the plan, or close.
export const PLAN_ALLOWED = new Set(['plan', 'brief', 'status', 'report', 'cancel', 'doctor', 'verify-skill', 'methods', 'classify', 'impact', 'failures', 'playbook', 'lint', 'scan', 'budget', 'stone', 'addons', 'stats']);

export function planWanted(config, classification, flag = false) {
  if (flag === true) return true;
  const mode = config?.ok === false ? 'off' : config?.lz?.plan ?? 'off';
  if (mode === 'always') return true;
  return mode === 'risky' && classification?.risk === 'high' && ['hard', 'split'].includes(classification.shape)
    && !classification.protected?.is;
}

export const newPlan = () => ({ required: true, digest: null, approvedAt: null });
export const planPending = (run) => Boolean(run?.plan?.required && !run.plan.approvedAt);

export function planText(run, steps) {
  const lines = steps.map((step) => oneLine(step, STEP_MAX_BYTES)).filter(Boolean);
  const text = [`# 계획 ${run.id}`, `목표: ${oneLine(run.brief?.goal ?? run.task, 200)}`, ...lines.map((line, index) => `${index + 1}. ${line}`), ''].join('\n');
  return { text, count: lines.length, digest: sha256(text) };
}

// The words a person reads at the approval prompt: the plan's own lines. A plan too long for one prompt has
// each step cut to its share, none left out, and says where the whole stands.
const PROMPT_MAX = 1500;
export function planPrompt(text, path) {
  const lines = text.split('\n').slice(1).filter(Boolean), whole = oneLine(lines.join(' / '));
  if (Buffer.byteLength(whole) <= 600) return whole;
  const share = Math.floor(PROMPT_MAX / lines.length) - 3, shown = lines.map((line) => oneLine(line, share));
  const cut = shown.some((line, index) => line !== oneLine(lines[index]));
  return `${shown.join(' / ')}${cut ? ` (${lines.length - 1}단계 전문: ${path})` : ''}`;
}
export const approvalKey = (run) => `${run.id}:${run.plan.digest}`;
