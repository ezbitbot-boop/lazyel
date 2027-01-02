// Add-on registry. Reads `lazyel.addon.json` from the folders next to the core, plus the one routing
// fragment each manifest names. JSON only: nothing is imported, executed, installed or fetched,
// and a broken add-on becomes a warning, never an error.

import { readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { ROOT, bytes, coreVersion, oneLine, readJson } from './util.mjs';
import { validate, formatErrors } from './schema.mjs';
import { scanText } from './guards/injection.mjs';
import { compileClaimRules, screenAddonRules } from './guards/claim-checks.mjs';
import { CLAIM_RULES_SCHEMA } from './config.mjs';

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
  claimRules: CLAIM_RULES_SCHEMA,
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
  if (!stat.isFile()) throw new Error('일반 파일이 아니다');
  if (stat.size > max) throw new Error(`${max}바이트보다 크다`);
  try {
    return readJson(path);
  } catch {
    // The parser's message quotes the file. A link to some other file must not leak through a warning.
    throw new Error('올바른 JSON이 아니다');
  }
}

function loadRouting(dir, relative, id, modelNames) {
  const target = realpathSync(resolve(dir, relative));
  const base = realpathSync(dir);
  if (!target.startsWith(base + sep)) throw new Error('routing 경로가 애드온 폴더 밖으로 나간다');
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
  if (named) throw new Error(`routing이 모델 이름을 적었다 ("${named[0]}")`);

  const roles = {};
  for (const [name, spec] of Object.entries(fragment.roles ?? {})) {
    if (spec.rule && scanText(spec.rule).length) throw new Error(`role "${name}"의 rule이 지시를 덮어쓰는 글처럼 읽힌다`);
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
    if (!roles[role]) throw new Error(`kind "${name}"이 없는 role "${spec.role}"을 가리킨다`);
    kinds[`${id}.${name}`] = {
      role,
      addon: id,
      words: [...(spec.signals?.keywords ?? []), ...(spec.signals?.patterns ?? [])],
    };
  }
  return { roles, kinds };
}

// An add-on's own claim rules (docs/claim-checks.md): the core's schema, only lists that add
// findings, patterns that are safe to merge and run in a hook, and that compile.
function loadClaimRules(dir, relative) {
  const target = realpathSync(resolve(dir, relative));
  if (!target.startsWith(realpathSync(dir) + sep)) throw new Error('claimRules 경로가 애드온 폴더 밖으로 나간다');
  const rules = readSmallJson(target, ROUTING_MAX);
  const errors = formatErrors(validate(schemas.claimRules, rules));
  if (errors.length) throw new Error(errors[0]);
  screenAddonRules(rules);
  compileClaimRules(rules);
  return rules;
}

function loadAddon(dir, modelNames, version) {
  const file = realpathSync(join(dir, MANIFEST));
  if (!file.startsWith(realpathSync(dir) + sep)) throw new Error('매니페스트가 애드온 폴더 밖의 파일로 이어지는 링크다');
  const manifest = readSmallJson(file, MANIFEST_MAX);
  if (manifest?.contract !== 1) throw new Error(`모르는 contract ${JSON.stringify(manifest?.contract)}`);
  const errors = formatErrors(validate(schemas.addon, manifest));
  if (errors.length) throw new Error(errors[0]);

  const warnings = [];
  const { roles, kinds } = manifest.routing
    ? loadRouting(dir, manifest.routing, manifest.id, modelNames)
    : { roles: {}, kinds: {} };
  let claimRules = null;
  if (manifest.claimRules) {
    // Rules that do not read are left out with a warning; the add-on's other parts still load.
    try {
      claimRules = loadClaimRules(dir, manifest.claimRules);
    } catch (error) {
      warnings.push(`claimRules 버림: ${error.message}`);
    }
  }

  let sessionLine = null;
  const line = manifest.alwaysOn?.sessionLine;
  if (line) {
    if (scanText(line).length) warnings.push('sessionLine 버림: 지시문처럼 읽힌다');
    else if (bytes(line) > SESSION_LINE_MAX) warnings.push(`sessionLine 버림: ${SESSION_LINE_MAX}바이트 초과`);
    else sessionLine = oneLine(line);
  }
  const range = manifest.requires?.lazyel;
  if (range && !satisfies(version, range)) warnings.push(`lazyel ${range}이 필요한데 코어는 ${version}이다`);

  const declared = manifest.protected ?? {};
  return {
    addon: {
      id: manifest.id,
      version: manifest.version,
      dir,
      ...(manifest.cli && { cli: manifest.cli }),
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
      claimRules,
    },
    warnings,
  };
}

export const EMPTY_REGISTRY = Object.freeze({ addons: [], problems: [], providers: {}, scanned: null });

export function discoverAddons({ coreRoot = ROOT, parent = null, elements = null, env = process.env } = {}) {
  const problems = [];
  const addons = [];
  let incomplete = false;
  let coreReal = null;
  let folder = parent;
  let beside = null;
  try {
    coreReal = realpathSync(coreRoot);
    beside = dirname(coreReal);
    folder ??= env.LAZYEL_ADDONS_DIR ? resolve(env.LAZYEL_ADDONS_DIR) : beside;
  } catch (error) {
    return { ...EMPTY_REGISTRY, incomplete:true, problems: [{ addon: null, message: `코어 경로: ${error.message}` }] };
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
      .sort();
    if (names.length > SCAN_MAX) {
      incomplete = true;
      problems.push({addon:null,message:`애드온 탐색 상한 ${SCAN_MAX}개, ${names.length-SCAN_MAX}개 미검사`});
      names.length = SCAN_MAX;
    }
  } catch (error) {
    return { ...EMPTY_REGISTRY, incomplete:true, scanned: folder, problems: [{ addon: null, message: `찾기 실패: ${error.message}` }] };
  }

  for (const name of names) {
    const dir = join(folder, name);
    try {
      if (realpathSync(dir) === coreReal) continue;
      statSync(join(dir, MANIFEST));
    } catch (error) {
      if (error.code !== 'ENOENT') {
        incomplete = true;
        problems.push({addon:name,message:`매니페스트 확인 실패 (${error.code})`});
      }
      continue;
    }
    try {
      const { addon, warnings } = loadAddon(dir, modelNames, version);
      if (addons.some((other) => other.id === addon.id)) {
        problems.push({ addon: addon.id, message: `${name}의 id가 겹친다. 먼저 찾은 것을 쓴다` });
        continue;
      }
      addons.push(addon);
      for (const message of warnings) problems.push({ addon: addon.id, message });
    } catch (error) {
      if (error.code) incomplete = true;
      problems.push({ addon: name, message: `건너뜀: ${error.message}` });
    }
  }

  const providers = {};
  for (const addon of addons) {
    for (const capability of addon.provides) {
      if (providers[capability]) {
        problems.push({ addon: addon.id, message: `"${capability}"를 ${providers[capability]}도 제공한다` });
      } else providers[capability] = addon.id;
    }
  }
  const found = { addons, problems, providers, scanned: folder, ...(incomplete && {incomplete}) };
  // Discovery pointed elsewhere by the variable: the add-ons beside the core that are no longer
  // read are named, so that a run opened without their protected signals says so.
  if (parent !== null || folder === beside) return found;
  const kept = new Set(addons.map((addon) => addon.id));
  const leftOut = discoverAddons({ coreRoot, parent: beside, elements, env }).addons.map((addon) => addon.id).filter((id) => !kept.has(id));
  return { ...found, leftOut };
}
