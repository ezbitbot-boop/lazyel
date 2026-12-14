// Add-on registry. Reads `lazyel.addon.json` from the folders next to the core, plus the one routing
// fragment each manifest names. JSON only: nothing is imported, executed, installed or fetched,
// and a broken add-on becomes a warning, never an error.

import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { ROOT, bytes, coreVersion, oneLine, readJson } from './util.mjs';
import { validate, formatErrors } from './schema.mjs';
import { scanText } from './guards/injection.mjs';

const MANIFEST = 'lazyel.addon.json';
const MANIFEST_MAX = 32768;
const ROUTING_MAX = 65536;
const SESSION_LINE_MAX = 160;
const SCAN_MAX = 500;

const schemas = {
  get addon() {
    return readJson(join(ROOT, 'contract/addon.schema.json'));
  },
  get routing() {
    return readJson(join(ROOT, 'contract/routing.schema.json'));
  },
};

const parseVersion = (text) => String(text).split(/[.+-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

export function satisfies(version, range) {
  const have = parseVersion(version);
  return String(range).trim().split(/\s+/).filter(Boolean).every((part) => {
    const match = /^(>=|<=|>|<|=)?(\d+\.\d+\.\d+)$/.exec(part);
    if (!match) return false;
    const diff = compare(have, parseVersion(match[2]));
    return { '>=': diff >= 0, '<=': diff <= 0, '>': diff > 0, '<': diff < 0, '=': diff === 0 }[match[1] ?? '='];
  });
}

function readSmallJson(path, max) {
  const stat = statSync(path);
  if (!stat.isFile()) throw new Error('not a regular file');
  if (stat.size > max) throw new Error(`larger than ${max} bytes`);
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    // The parser's message quotes the file. A link to some other file must not leak through a warning.
    throw new Error('not valid JSON');
  }
}

function loadRouting(dir, relative, id, modelNames) {
  const target = realpathSync(resolve(dir, relative));
  const base = realpathSync(dir);
  if (!target.startsWith(base + sep)) throw new Error('routing path leaves the add-on folder');
  const fragment = readSmallJson(target, ROUTING_MAX);
  const errors = formatErrors(validate(schemas.routing, fragment));
  if (errors.length) throw new Error(`routing: ${errors[0]}`);
  // An add-on asks for a role and a tier. Naming a model would pin routing to one element.
  // Only free text is searched: the tier words themselves ("flash-lite") are not model names.
  const freeText = [
    ...Object.keys(fragment.task_kinds ?? {}),
    ...Object.keys(fragment.roles ?? {}),
    ...Object.values(fragment.task_kinds ?? {}).flatMap((kind) => [...(kind.signals?.keywords ?? []), ...(kind.signals?.patterns ?? [])]),
    ...Object.values(fragment.roles ?? {}).flatMap((role) => [role.rule ?? '', role.measured ?? '']),
  ].join('\n');
  const names = modelNames.elements.map((name) => name.replace(/[^a-z0-9]/gi, '')).filter(Boolean);
  const named = new RegExp(`${modelNames.family}-|\\b(${names.join('|')})\\b`, 'i').exec(freeText);
  if (named) throw new Error(`routing names a model ("${named[0]}")`);

  const roles = {};
  for (const [name, spec] of Object.entries(fragment.roles ?? {})) {
    if (spec.rule && scanText(spec.rule).length) throw new Error(`role "${name}" rule reads like an instruction override`);
    roles[`${id}.${name}`] = {
      tier: spec.tier,
      level: spec.level ?? 'high',
      gate: false,
      delegation: spec.delegation ?? 'allowed',
      neverTiers: spec.never_tiers ?? [],
      rule: spec.rule ? oneLine(spec.rule, 300) : null,
      measured: spec.measured ?? null,
    };
  }
  const kinds = {};
  for (const [name, spec] of Object.entries(fragment.task_kinds ?? {})) {
    const role = `${id}.${spec.role}`;
    if (!roles[role]) throw new Error(`kind "${name}" points at a missing role "${spec.role}"`);
    kinds[`${id}.${name}`] = {
      role,
      addon: id,
      words: [...(spec.signals?.keywords ?? []), ...(spec.signals?.patterns ?? [])],
    };
  }
  return { roles, kinds };
}

function loadAddon(dir, modelNames, version) {
  const file = realpathSync(join(dir, MANIFEST));
  if (!file.startsWith(realpathSync(dir) + sep)) throw new Error('manifest links to a file outside the add-on folder');
  const manifest = readSmallJson(file, MANIFEST_MAX);
  if (manifest?.contract !== 1) throw new Error(`unknown contract ${JSON.stringify(manifest?.contract)}`);
  const errors = formatErrors(validate(schemas.addon, manifest));
  if (errors.length) throw new Error(errors[0]);

  const warnings = [];
  const { roles, kinds } = manifest.routing
    ? loadRouting(dir, manifest.routing, manifest.id, modelNames)
    : { roles: {}, kinds: {} };

  let sessionLine = null;
  const line = manifest.alwaysOn?.sessionLine;
  if (line) {
    if (scanText(line).length) warnings.push('sessionLine dropped: reads like an instruction');
    else if (bytes(line) > SESSION_LINE_MAX) warnings.push(`sessionLine dropped: over ${SESSION_LINE_MAX} bytes`);
    else sessionLine = oneLine(line);
  }
  const range = manifest.requires?.lazyel;
  if (range && !satisfies(version, range)) warnings.push(`wants lazyel ${range}, core is ${version}`);

  const declared = manifest.protected ?? {};
  return {
    addon: {
      id: manifest.id,
      version: manifest.version,
      dir,
      provides: manifest.provides ?? [],
      uses: manifest.uses ?? [],
      protected: {
        kinds: (declared.kinds ?? []).map((kind) => `${manifest.id}.${kind}`),
        signals: declared.signals ?? [],
        paths: declared.paths ?? [],
      },
      state: manifest.state ?? null,
      rulesBytes: manifest.alwaysOn?.rulesBytes ?? 0,
      sessionLine,
      roles,
      kinds,
    },
    warnings,
  };
}

export const EMPTY_REGISTRY = Object.freeze({ addons: [], problems: [], providers: {}, scanned: null });

export function discoverAddons({ coreRoot = ROOT, parent = null, elements = null, env = process.env } = {}) {
  const problems = [];
  const addons = [];
  let coreReal = null;
  let folder = parent;
  let beside = null;
  try {
    coreReal = realpathSync(coreRoot);
    beside = dirname(coreReal);
    folder ??= env.LAZYEL_ADDONS_DIR ? resolve(env.LAZYEL_ADDONS_DIR) : beside;
  } catch (error) {
    return { ...EMPTY_REGISTRY, problems: [{ addon: null, message: `core path: ${error.message}` }] };
  }
  const table = elements ?? readJson(join(coreRoot, 'config/elements.json'));
  // The words that would pin an add-on's routing to one model: element names and the family prefix.
  const modelNames = { elements: Object.keys(table.elements), family: table.names.family };
  const version = coreVersion(coreRoot);

  let names = [];
  try {
    names = readdirSync(folder, { withFileTypes: true })
      .filter((entry) => (entry.isDirectory() || entry.isSymbolicLink()) && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort()
      .slice(0, SCAN_MAX);
  } catch (error) {
    return { ...EMPTY_REGISTRY, scanned: folder, problems: [{ addon: null, message: `scan: ${error.message}` }] };
  }

  for (const name of names) {
    const dir = join(folder, name);
    try {
      if (realpathSync(dir) === coreReal) continue;
      statSync(join(dir, MANIFEST));
    } catch {
      continue;
    }
    try {
      const { addon, warnings } = loadAddon(dir, modelNames, version);
      if (addons.some((other) => other.id === addon.id)) {
        problems.push({ addon: addon.id, message: `duplicate id in ${name}; the first one found is used` });
        continue;
      }
      addons.push(addon);
      for (const message of warnings) problems.push({ addon: addon.id, message });
    } catch (error) {
      problems.push({ addon: name, message: `skipped: ${error.message}` });
    }
  }

  const providers = {};
  for (const addon of addons) {
    for (const capability of addon.provides) {
      if (providers[capability]) {
        problems.push({ addon: addon.id, message: `"${capability}" is also provided by ${providers[capability]}` });
      } else providers[capability] = addon.id;
    }
  }
  const found = { addons, problems, providers, scanned: folder };
  // Discovery pointed elsewhere by the variable: the add-ons beside the core that are no longer
  // read are named, so that a run opened without their protected signals says so.
  if (parent !== null || folder === beside) return found;
  const kept = new Set(addons.map((addon) => addon.id));
  const leftOut = discoverAddons({ coreRoot, parent: beside, elements, env }).addons.map((addon) => addon.id).filter((id) => !kept.has(id));
  return { ...found, leftOut };
}
