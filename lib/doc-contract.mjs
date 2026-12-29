// Snapshot document obligations from the original request and its named inputs, never from the answer.
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join } from 'node:path';
import { taskDocRequirements } from './guards/doc-checklist.mjs';
import { sourceDocRequirements } from './guards/doc-source.mjs';

const DOC = /\.(?:md|txt|rst|adoc)$/i;
const SOURCE = /\.(?:py|js|mjs|cjs|ts|json)$/i;
const MAX_INPUT = 200 * 1024;

function namedFiles(task) {
  const inputs = new Map();
  const targets = new Set();
  // Some workspaces explicitly relocate a named input tree to the project root.
  const relocation = /^.*?\bpaths? under `([\w./-]+\/)`[^\n.]{0,120}(?:top|root) of (?:this|the) (?:folder|workspace).*$/im.exec(task);
  const mount = relocation?.[1];
  if (relocation) task = task.replace(relocation[0], '');
  for (const match of task.matchAll(/`([^`\r\n]+)`|(?<![\p{L}\p{M}\p{N}_./-])([\p{L}\p{M}\p{N}_-]+(?:\/[\p{L}\p{M}\p{N}_.-]+)*\.(?:md|rst|adoc|txt|py|json)|[\p{L}\p{M}\p{N}_-]+\/)(?![\w/-]|\.\S)/giu)) {
    let file = (match[1] ?? match[2]).replace(/^\.\//, '');
    if (mount && file.startsWith(mount)) file = file.slice(mount.length);
    if (!file || file.length > 300 || file.startsWith('/') || /[\\:*?\x00-\x1f]/.test(file) || file.split('/').some((part) => part.startsWith('.') || part === 'node_modules')) continue;
    const before = task.slice(Math.max(0, match.index - 70), match.index);
    const after = task.slice(match.index + match[0].length, match.index + match[0].length + 45);
    if (DOC.test(file)) {
      if (/\b(?:to|as|into|at|write|create|update|save|produce|generate)\s+$/i.test(before) || /^(?:으로|로)\s*(?:저장|작성|출력)|^(?:을|를)\s*(?:작성|생성|수정)/.test(after)) {
        targets.add(file);
      } else if (/template|템플릿|서식/i.test(basename(file)) || /(?:template|템플릿)\s*[:=]?\s*$/i.test(before)) {
        inputs.set(file, 'template');
      } else if (/^(?:spec(?:ification)?|requirements?|brief|명세|요구사항)\./i.test(basename(file)) || /\b(?:spec(?:ification)?|requirements?)\s*(?:in|from|:)?\s*$/i.test(before)) {
        inputs.set(file, 'spec');
      }
    } else if ((SOURCE.test(file) || file.endsWith('/')) && !/\s/.test(file)) {
      inputs.set(file, 'source');
    }
  }
  return { inputs, targets: [...targets] };
}

export function makeDocContract(task, workspace, treeText) {
  const { inputs, targets } = namedFiles(task);
  const templates = [], specs = [], sources = [];
  let incomplete = false;
  let remaining = 2 * 1024 * 1024;
  const files = treeText ? Object.keys(JSON.parse(treeText)) : [];
  const dirs = [...inputs.keys()].filter((key) => key.endsWith('/'));
  const seen = new Set();
  for (const file of files) {
    if (targets.includes(file) || file.split('/').some((part) => part.startsWith('.') || part === 'node_modules')) continue;
    const kind = inputs.get(file) ?? (SOURCE.test(file) && dirs.some((dir) => file.startsWith(dir)) ? 'source' : null);
    if (!kind) continue;
    seen.add(file);
    const full = join(workspace, file);
    try {
      const stat = lstatSync(full);
      if (!stat.isFile() || realpathSync.native(full) !== full || stat.size > MAX_INPUT || stat.size > remaining) {
        incomplete = true;
        continue;
      }
      remaining -= stat.size;
      const text = readFileSync(full, 'utf8');
      if (kind === 'spec') specs.push(text);
      else (kind === 'template' ? templates : sources).push({ file, text });
    } catch {
      incomplete = true;
    }
  }
  for (const file of inputs.keys()) {
    const present = file.endsWith('/') ? [...seen].some((path) => path.startsWith(file)) : seen.has(file);
    if (!present && !targets.includes(file)) incomplete = true;
  }
  const instructions = [task, ...specs].join('\n\n');
  const unique = new Map();
  for (const item of [...taskDocRequirements(instructions, templates), ...sourceDocRequirements([instructions, ...templates.map((t) => t.text)].join('\n\n'), sources)]) {
    unique.set(JSON.stringify(item), item);
  }
  const requirements = [...unique.values()];
  return { targets, references: [...inputs.keys()], requirements: requirements.slice(0, 256), incomplete: incomplete || requirements.length > 256 };
}
