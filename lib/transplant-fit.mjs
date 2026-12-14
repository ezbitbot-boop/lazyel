import { redactSecrets } from './guards/redact.mjs';

// Report only recognized labels, never the supplied license text. A license document
// title identifies a family/version; e.g. the GPL title alone does not grant an or-later option.
const IDS = new Map([
  'MIT', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'MPL-2.0', 'Unlicense',
  '0BSD', 'CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'Zlib', 'Artistic-2.0',
  ...['GPL-2.0', 'GPL-3.0', 'LGPL-2.1', 'LGPL-3.0', 'AGPL-3.0'].flatMap(id =>
    [id, `${id}-only`, `${id}-or-later`]),
].map(id => [id.toLowerCase(), id]));
const LICENSE_TITLES = [
  [/^(?:the )?MIT licen[cs]e(?: \(MIT\))?$/im, 'MIT'],
  [/^Permission is hereby granted, free of charge, to any person obtaining a copy\b/im, 'MIT'],
  [/^ISC licen[cs]e(?: \(ISC\))?$/im, 'ISC'],
  [/^Apache licen[cs]e,?\s+(?:version\s+)?2\.0(?:, January 2004)?$/im, 'Apache-2.0'],
  [/^Mozilla Public License\s+(?:version\s+|v\.?\s*)?2\.0$/im, 'MPL-2.0'],
  [/^BSD 2-Clause(?: ["“]Simplified["”])? License$/im, 'BSD-2-Clause'],
  [/^BSD 3-Clause(?: ["“](?:New|Revised)["”])? License$/im, 'BSD-3-Clause'],
  [/^GNU General Public License\s+Version 2(?:, June 1991)?$/im, 'GPL-2.0'],
  [/^GNU General Public License\s+Version 3(?:, 29 June 2007)?$/im, 'GPL-3.0'],
  [/^GNU Affero General Public License\s+Version 3(?:, 19 November 2007)?$/im, 'AGPL-3.0'],
  [/^GNU Lesser General Public License\s+Version 2\.1(?:, February 1999)?$/im, 'LGPL-2.1'],
  [/^GNU Lesser General Public License\s+Version 3(?:, 29 June 2007)?$/im, 'LGPL-3.0'],
  [/^This is free and unencumbered software released into the public domain\.$/im, 'Unlicense'],
];

function licenseId(value) {
  if (typeof value !== 'string' || value.length > 160) return null;
  const parts = value.trim().split(/\s+(AND|OR)\s+/);
  // Preserve simple SPDX expressions as one observation, not contradictory licenses.
  // Parentheses, exceptions and custom identifiers need human review, not partial matches.
  const labels = parts.map((part, i) => i % 2 ? part : IDS.get(part.toLowerCase()));
  return labels.every(Boolean) ? labels.join(' ') : null;
}

function observeLicense(side, value) {
  if (value) side.licenses.add(value);
  else side.unknownLicense = true;
}

function readLicense(side, path, text) {
  const rootLicense = /^(?:LICEN[CS]E|COPYING)[^/]*$/i.test(path);
  const header = text.slice(0, 8192).replace(/^\uFEFF/, '').split(/\r?\n/);
  let sawHeader = false;
  let blockEnd = '';
  for (const raw of header) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('/*')) blockEnd = '*/';
    if (line.startsWith('<!--')) blockEnd = '-->';
    const comment = blockEnd || /^(?:\/\/|#|;|--)/.test(line);
    if (!comment && !(rootLicense && /^SPDX-License-Identifier:/i.test(line))) break;
    const tag = /^(?:\/\*+|\*|\/\/|#|;|<!--|--)?\s*SPDX-License-Identifier:\s*(.*?)\s*(?:\*\/|-->)?$/i.exec(line);
    if (tag) {
      observeLicense(side, licenseId(tag[1]));
      sawHeader = true;
    }
    if (blockEnd && line.includes(blockEnd)) blockEnd = '';
  }
  if (!rootLicense) return;
  const opening = header.slice(0, 32).map(line => line.trim()).join('\n').trim();
  let recognized = sawHeader;
  for (const [pattern, id] of LICENSE_TITLES) {
    if (!pattern.test(opening)) continue;
    observeLicense(side, id);
    recognized = true;
  }
  if (!recognized) observeLicense(side, licenseId(opening.split('\n', 1)[0]));
}

function licenseSummary(side) {
  const labels = [...side.licenses].sort();
  if (!labels.length) return 'unknown';
  const result = labels.length === 1 ? labels[0] : `conflicting evidence: ${labels.join(', ')}`;
  return side.unknownLicense ? `uncertain: ${result}; additional unknown evidence` : result;
}

const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function safeName(name) {
  // Only normal registry names, never specs, versions, URLs, controls or credential shapes.
  return name.length <= 96 && /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name) &&
    !name.includes('..') && !/[\r\n]/.test(name) &&
    !/(?:npm_|gh[pousr]_|github_pat_|sk-(?:live_|test_|proj-|ant-)|xox[baprs]-|glpat-|pypi-)[a-z0-9_-]{8,}/i.test(name) &&
    !/(?:[a-f0-9]{32,}|[a-z0-9]{36,})/i.test(name) && !redactSecrets(name).count;
}

function readManifest(side, text, root) {
  let pkg;
  try { pkg = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { /* incomplete selected data */ }
  if (!record(pkg)) {
    side.incompleteDeps = true;
    if (root) side.unknownLicense = true;
    return;
  }
  side.manifests++;
  if (root) {
    if (Object.hasOwn(pkg, 'license')) observeLicense(side, licenseId(pkg.license));
    if (pkg.type === 'module') side.modules.add('ESM');
    if (pkg.type === 'commonjs') side.modules.add('CommonJS');
    if (typeof pkg.packageManager === 'string') {
      const manager = /^(npm|pnpm|yarn|bun)@\d/.exec(pkg.packageManager);
      if (manager) side.managers.add(manager[1]);
    }
  }
  for (const field of DEP_FIELDS) {
    if (!Object.hasOwn(pkg, field)) continue;
    if (!record(pkg[field])) { side.incompleteDeps = true; continue; }
    for (const [name, spec] of Object.entries(pkg[field])) {
      if (!safeName(name) || typeof spec !== 'string') { side.incompleteDeps = true; continue; }
      side.deps.add(name);
    }
  }
}

const MANAGERS = new Map([
  ['package-lock.json', 'npm'], ['npm-shrinkwrap.json', 'npm'], ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'], ['bun.lockb', 'bun'], ['bun.lock', 'bun'],
]);

function scan(files) {
  const side = { licenses: new Set(), unknownLicense: false, deps: new Set(), incompleteDeps: false,
    manifests: 0, modules: new Set(), managers: new Set(), tests: new Set() };
  for (const { path, text } of files) {
    const relative = path.replaceAll('\\', '/').replace(/^\.\//, '');
    readLicense(side, relative, text);
    if (/(?:^|\/)package\.json$/.test(relative)) readManifest(side, text, relative === 'package.json');
    if (MANAGERS.has(relative)) side.managers.add(MANAGERS.get(relative));
    if (relative.endsWith('.mjs') || relative.endsWith('.mts')) side.modules.add('ESM');
    if (relative.endsWith('.cjs') || relative.endsWith('.cts')) side.modules.add('CommonJS');
    if (/\.[cm]?[jt]sx?$/.test(relative)) {
      const dir = /(?:^|\/)(test|tests|__tests__|spec)\//.exec(relative);
      if (dir) side.tests.add(`${dir[1]}/`);
      else if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(relative)) side.tests.add('co-located');
    }
  }
  return side;
}

export function assessFit(referenceFiles, targetFiles) {
  const source = scan(referenceFiles);
  const target = scan(targetFiles);
  const differences = [];
  let missing = false;
  for (const [key, label] of [['modules', 'Node module system'], ['managers', 'Package manager'], ['tests', 'Test layout']]) {
    if (!source[key].size || !target[key].size) { missing = true; continue; }
    const left = [...source[key]].sort().join(' + ');
    const right = [...target[key]].sort().join(' + ');
    if (left !== right) differences.push(`${label}: source ${left}; target ${right}`);
  }
  const incomplete = [source, target].some(side => side.incompleteDeps || !side.manifests);
  return {
    license: { source: licenseSummary(source), target: licenseSummary(target),
      review: 'Review the original grants, notices and obligations; these labels are not a legal compatibility determination.' },
    dependencies: { added: [...source.deps].filter(name => !target.deps.has(name)).sort(),
      review: 'Newly declared Node candidates in the selected manifests, not necessarily needed by the behavior.' +
        (incomplete ? ' Comparison incomplete: manifests or safe declarations may be missing.' : '') },
    conventions: { differences, review: 'Compare the observed conventions with the target before adapting the behavior.' +
      (missing ? ' Unknown conventions lack comparable evidence on one or both sides.' : '') },
  };
}
