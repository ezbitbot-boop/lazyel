import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const provider = 'lazyel-visual';
const capability = 'visual.observe';
const signals = [
  ['map', /\b(?:screens?|screen flows?|readback)\b|화면|재조회/i],
  ['reflow', /\b(?:html|reflow|responsive)\b|반응형|리플로/i],
  ['pixels', /\b(?:png|screenshots?|pixels?)\b|스크린샷|픽셀/i],
  ['chart', /\b(?:charts?|bar graphs?)\b|차트|막대\s*그래프/i],
];

// Called only after the host's approval gate. Discovery is not authorization to execute.
export function autoVisual(task, registry) {
  if (typeof task !== 'string') return null;
  const modes = signals.filter(([, signal]) => signal.test(task)).map(([mode]) => mode);
  if (!modes.length || registry?.providers?.[capability] !== provider) return null;
  const addon = registry.addons?.find(entry => entry.id === provider && Array.isArray(entry.provides) && entry.provides.includes(capability));
  if (!addon || registry.problems?.some(problem => problem.addon === provider && /duplicate id|wants lazyel/.test(problem.message))) return null;
  const plan = { provider, capability, modes };
  if (typeof addon.dir !== 'string' || !isAbsolute(addon.dir)) return plan;
  try {
    const dir = realpathSync(addon.dir);
    const observe = join(dir, 'bin', 'observe.mjs');
    const check = join(dir, 'bin', 'check-report.mjs');
    if ([observe, check].every(path => realpathSync(path) === path && statSync(path).isFile() && !/[\x00-\x1f\x7f]/.test(path))) plan.scripts = { observe, check };
  } catch { /* Manifest-only or inaccessible installation: no executable handoff. */ }
  return plan;
}

const quote = path => `'${path.replaceAll("'", "'\\''")}'`;

export function printVisual(plan) {
  if (!plan) return '';
  const intro = `visual.observe (${plan.modes.join(', ')}): unverified; no observation has run.`;
  if (!plan.scripts) return `${intro} Missing verified addon entry points bin/observe.mjs and/or bin/check-report.mjs.`;
  return [intro,
    'After explicit approval, use only trusted synthetic/de-identified local files. No servers, external resources, or real user tabs.',
    'Set LAZYEL_VISUAL_PLAYWRIGHT to an existing playwright-core directory and LAZYEL_VISUAL_CHROMIUM to an existing headless Chromium binary. If unavailable, leave unverified; do not install.',
    'In the approved input folder, prepare plan.json with one selected mode and named cases as specified in the addon README. Use plain local filenames, not links.',
    `node ${quote(plan.scripts.observe)} plan.json > observed.json`,
    'Inspect each row and its provenance; record ID-to-status answers in answers.json. Exit 0 is not a product pass.',
    `node ${quote(plan.scripts.check)} plan.json observed.json answers.json`,
  ].join('\n');
}
