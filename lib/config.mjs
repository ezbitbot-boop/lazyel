// Config loading. Fail-closed: a user config that does not validate is ignored as a whole,
// strict defaults apply, and every protected gate stays shut until it is fixed.

import { existsSync, lstatSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { ROOT, HARD, lazyelHome, readJson } from './util.mjs';
import { validate, formatErrors } from './schema.mjs';
import { compileClaimRules } from './guards/claim-checks.mjs';
import { evidencePacks } from './packs/evidence.mjs';
import { MASK_SCHEMA } from './mask/settings.mjs';

const TIER_ENUM = ['flash-lite', 'flash', 'pro', 'other'];
const HEX = '^#[0-9A-Fa-f]{6}$';

const ELEMENT_SCHEMA = {
  type: 'object',
  required: ['symbol', 'color', 'tier', 'verified'],
  additionalProperties: false,
  properties: {
    symbol: { type: 'string', minLength: 1, maxLength: 3 },
    color: { type: 'string', pattern: HEX },
    tier: { enum: TIER_ENUM },
    verified: { type: 'boolean' },
    lineage: { type: 'string', minLength: 1 },
    evidence: { type: 'string', minLength: 8 },
    note: { type: 'string' },
  },
};

const ELEMENTS_SCHEMA = {
  type: 'object',
  required: ['version', 'tiers', 'background', 'unknown', 'names', 'seats', 'elements'],
  additionalProperties: false,
  properties: {
    version: { const: 1 },
    asOf: { type: 'string' },
    note: { type: 'string' },
    tiers: { type: 'array', items: { enum: ['flash-lite', 'flash', 'pro'] } },
    background: { type: 'string', pattern: HEX },
    tails: { type: 'array', items: { type: 'string', pattern: '^[a-z0-9]+$' } },
    // Every spelling the code reads a model name by. Code never holds a model or family name.
    names: {
      type: 'object',
      required: ['family', 'composite', 'tierWords', 'sample'],
      additionalProperties: false,
      properties: {
        family: { type: 'string', pattern: '^[a-z][a-z0-9]*$' },
        composite: { type: 'string', pattern: '^[a-z][a-z0-9]*$' },
        tierWords: {
          type: 'object',
          additionalProperties: false,
          properties: Object.fromEntries(['flash-lite', 'flash', 'pro'].map((tier) => [tier, { type: 'string', pattern: '^[a-z0-9]+$' }])),
        },
        sample: { type: 'string', minLength: 1 },
      },
    },
    unknown: {
      type: 'object',
      required: ['symbol', 'color'],
      additionalProperties: false,
      properties: { symbol: { type: 'string' }, color: { type: 'string', pattern: HEX } },
    },
    seats: { type: 'object', additionalProperties: { type: ['string', 'null'] } },
    elements: {
      type: 'object',
      additionalProperties: {
        ...ELEMENT_SCHEMA,
        properties: { ...ELEMENT_SCHEMA.properties, modelId: { type: 'string', pattern: '^[a-z0-9-]+/[a-z0-9.-]+$' } },
      },
    },
  },
};

const WORDS = { type: 'array', items: { type: 'string', minLength: 1 } };
const SIGNALS = { type: 'object', additionalProperties: false, properties: { ko: WORDS, en: WORDS } };

const ROUTING_SCHEMA = {
  type: 'object',
  required: ['version', 'roles', 'kinds', 'protected', 'risk', 'size'],
  additionalProperties: false,
  properties: {
    version: { const: 1 },
    provisional: { type: 'boolean' },
    note: { type: 'string' },
    levels: WORDS,
    // Patterns for ordinary words that hold a signal ("드롭다운" holds "드롭") or that name a thing
    // rather than ask for the act ("제출 버튼", "release notes"); what they match is read as no signal.
    lookalikes: WORDS,
    roles: {
      type: 'object',
      required: ['default'],
      additionalProperties: {
        type: 'object',
        required: ['tier', 'level', 'gate', 'delegation'],
        additionalProperties: false,
        properties: {
          tier: { enum: ['flash-lite', 'flash', 'pro'] },
          level: { enum: ['low', 'medium', 'high', 'xhigh'] },
          gate: { type: 'boolean' },
          delegation: { enum: ['allowed', 'forbidden'] },
          fallbackSeat: { type: 'string' },
        },
      },
    },
    kinds: {
      type: 'object',
      additionalProperties: {
        type: 'object',
        required: ['role'],
        additionalProperties: false,
        properties: { role: { type: 'string' }, ko: WORDS, en: WORDS },
      },
    },
    protected: {
      type: 'object',
      required: ['kinds', 'signals', 'patterns', 'paths'],
      additionalProperties: false,
      properties: {
        kinds: WORDS,
        signals: SIGNALS,
        patterns: { type: 'object', additionalProperties: { type: 'string' } },
        paths: WORDS,
      },
    },
    risk: { type: 'object', additionalProperties: SIGNALS },
    size: {
      type: 'object',
      required: ['fileThreshold', 'charThreshold', 'itemThreshold', 'heavy'],
      additionalProperties: false,
      properties: {
        fileThreshold: { type: 'integer', minimum: 1 },
        charThreshold: { type: 'integer', minimum: 1 },
        itemThreshold: { type: 'integer', minimum: 1 },
        heavy: SIGNALS,
      },
    },
    shape: {
      type: 'object',
      additionalProperties: false,
      required: ['hardKinds', 'hard', 'split'],
      properties: {
        note: { type: 'string' },
        hardKinds: WORDS,
        hard: SIGNALS,
        split: SIGNALS,
      },
    },
  },
};

const METHODS_SCHEMA = {
  type: 'object',
  required: ['version', 'parts', 'methods', 'start', 'rule'],
  additionalProperties: false,
  properties: {
    version: { const: 1 },
    note: { type: 'string' },
    parts: { type: 'object', additionalProperties: { type: 'string' } },
    methods: {
      type: 'object',
      additionalProperties: {
        type: 'object',
        required: ['stages'],
        additionalProperties: false,
        properties: {
          bestOf: { type: 'integer', minimum: 2, maximum: 2 },
          stages: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              required: ['part', 'seat'],
              additionalProperties: false,
              properties: {
                part: { type: 'string' },
                seat: { type: 'string' },
                workers: { type: 'integer', minimum: 2, maximum: 3 },
                split: { type: 'boolean' },
                board: { type: 'boolean' },
                fix: { type: 'boolean' },
                keyword: { enum: ['orchestrate', 'workflowz'] },
                subagents: { type: 'integer', minimum: 1, maximum: 3 },
                lz: { enum: ['off', 'table', 'plain-small'] },
                testFirst: { type: 'boolean' },
                until: { enum: ['check'] },
              },
            },
          },
        },
      },
    },
    start: {
      type: 'object',
      required: ['small', 'hard', 'split'],
      additionalProperties: false,
      properties: {
        small: { type: 'string' },
        hard: { type: 'string' },
        split: { type: 'string' },
      },
    },
    rule: {
      type: 'object',
      required: ['minRuns', 'margin', 'stageGain'],
      additionalProperties: false,
      properties: {
        minRuns: { type: 'integer', minimum: 1 },
        margin: { type: 'number', minimum: 0, maximum: 1 },
        stageGain: { type: 'number', minimum: 0, maximum: 1 },
      },
    },
  },
};

// config/claim-rules.json and every add-on's claimRules file (docs/claim-checks.md).
const PATTERNS = { type: 'array', maxItems: 64, items: { type: 'string', minLength: 2, maxLength: 300 } };
export const CLAIM_RULES_SCHEMA = {
  type: 'object',
  required: ['version'],
  additionalProperties: false,
  properties: {
    version: { const: 1 },
    note: { type: 'string', maxLength: 400 },
    verdicts: PATTERNS,
    hedges: PATTERNS,
    strongSignals: PATTERNS,
    certainty: PATTERNS,
    findings: PATTERNS,
    runClaims: PATTERNS,
    testCommands: PATTERNS,
    evidenceChecks: { type: 'array', maxItems: 8, items: { type: 'string', enum: evidencePacks } },
    weakSignals: {
      type: 'array',
      maxItems: 32,
      items: {
        type: 'object',
        required: ['id', 'match', 'caveat'],
        additionalProperties: false,
        properties: {
          id: { type: 'string', pattern: '^[a-z0-9]+(-[a-z0-9]+)*$', maxLength: 48 },
          match: PATTERNS,
          caveat: { type: 'string', minLength: 8, maxLength: 300 },
          accept: PATTERNS,
        },
      },
    },
  },
};

const METHOD_TABLE_SCHEMA = {
  type: 'object',
  required: ['version', 'rows'],
  additionalProperties: false,
  properties: {
    version: { const: 1 },
    asOf: { type: ['string', 'null'] },
    source: { type: 'string' },
    rows: {
      type: 'object',
      additionalProperties: {
        type: 'object',
        additionalProperties: {
          type: 'object',
          required: ['n', 'pass', 'tokens', 'wallSec'],
          additionalProperties: false,
          properties: {
            n: { type: 'integer', minimum: 0 },
            pass: { type: 'integer', minimum: 0 },
            tokens: { type: 'number', minimum: 0 },
            wallSec: { type: 'number', minimum: 0 },
            calls: { type: 'number', minimum: 0 },
            claimed: { type: 'integer', minimum: 0 },
            falseDone: { type: 'integer', minimum: 0 },
            concurrency: { type: 'integer', minimum: 1 },
            fellBack: { type: 'integer', minimum: 0 },
          },
        },
      },
    },
  },
};

const RANGE = { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number', minimum: 0 } };

const LZ_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ask: { enum: ['once', 'always'] },
    workers: { enum: ['session', 'one', 'parallel'] },
    auto: { enum: ['off', 'table'] },
    auto_features: { type:'boolean' },
    auto_checks: { type:'boolean' },
    send_back: { type:'boolean' },
    // Commands nobody can read to the end, inside the host's own sandbox (lib/contained.mjs). `settings`: only where the
    // host's settings say the sandbox is on. `checked`: also where they say nothing, as each line looks for itself.
    // `auto`: `checked` on macOS and Windows, where that was seen to work in the host (agy 1.6.7), and `off` elsewhere.
    sandbox: { enum: ['auto', 'off', 'settings', 'checked'] },
    features: { type:'array', items:{ enum:['W','Y','Z','L','visual'] } },
    intent: { type: 'boolean' },
    sketch: { type: 'boolean' },
    short: { type: 'boolean' },
    refactorRadius: { type: 'integer', minimum: 1, maximum: 16 },
    localReview: {
      type:'object',additionalProperties:false,required:['endpoint','model'],
      properties:{
        endpoint:{type:'string',pattern:'^http://(?:127\\.0\\.0\\.1|\\[::1\\]|localhost):[1-9][0-9]{0,4}/v1$'},
        model:{type:'string',minLength:1,maxLength:128,pattern:'^[A-Za-z0-9][A-Za-z0-9._:/-]*$'},
      },
    },
    parallel: {
      type: 'object',
      additionalProperties: false,
      properties: { max: { type: 'integer', minimum: 1, maximum: HARD.parallelCap } },
    },
    // One file-tool write larger than this is refused during a run and written in parts instead.
    writeChunk: {
      type: 'object',
      additionalProperties: false,
      properties: {
        bytes: { type: 'integer', minimum: 1000 },
        lines: { type: 'integer', minimum: 20 },
      },
    },
    // A plan a person approves before any edit. Absent is off; `risky` is high-risk hard or split work.
    plan: { enum: ['off', 'risky', 'always'] },
  },
};

const QUOTA_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    plan: { type: ['string', 'null'] },
    weekly: {
      type: 'object',
      additionalProperties: false,
      properties: {
        pointsPerCall: { type: 'number', minimum: 0 },
        weights: { type: 'object', additionalProperties: { type: 'number', minimum: 0 } },
        callsPerStage: {
          type: 'object',
          additionalProperties: false,
          properties: { light: RANGE, heavy: RANGE },
        },
        poolScale: { type: 'object', additionalProperties: { type: 'number', minimum: 0.01 } },
        source: { type: 'string' },
        asOf: { type: 'string' },
      },
    },
    thresholds: {
      type: 'object',
      additionalProperties: false,
      properties: {
        askAtPercent: { type: ['number', 'null'], minimum: 0 },
        stopBelowPercent: { type: ['number', 'null'], minimum: 0, maximum: 100 },
      },
    },
  },
};

// Where `lazyel check|update|rollback` look: the release repository (owner/repo on GitHub, an
// https:// or git@ URL, a file:// URL or an absolute path; never anything git could read as an
// option), the installed plugin folder, how many previous copies to keep, and whether a session
// start may look for a new release once a day.
const UPDATE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    remote: { type: 'string', minLength: 1, pattern: '^[^-\\s]' },
    pluginDir: { type: 'string', minLength: 1 },
    keep: { type: 'integer', minimum: 1, maximum: 10 },
    auto_check: { type: 'boolean' },
  },
};

const DEFAULTS_SCHEMA = {
  type: 'object',
  required: ['lz', 'quota', 'update'],
  additionalProperties: false,
  properties: { lz: LZ_SCHEMA, quota: QUOTA_SCHEMA, update: UPDATE_SCHEMA },
};

// What lib/assist.mjs may add to a conversation: documents a request names without a file name, the text of
// /lz-evidence, the word on saying what it does and answering a question first (`talk`), and what a table holds.
// `tables` rewrites a tool result, so it stays off until a live host has shown that the hook is given the whole of it.
const ASSIST = Object.freeze({ documents: 'on', skill: 'on', talk: 'on', tables: 'off' });
const SWITCH = { enum: ['on', 'off'] };

const USER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    assist: { type: 'object', additionalProperties: false, properties: Object.fromEntries(Object.keys(ASSIST).map((key) => [key, SWITCH])) },
    claims: {
      type: 'object', additionalProperties: false,
      properties: { stop: { enum: ['block', 'off'] } },
    },
    lz: LZ_SCHEMA,
    quota: QUOTA_SCHEMA,
    update: UPDATE_SCHEMA,
    mask: MASK_SCHEMA,
    seats: { type: 'object', additionalProperties: { type: ['string', 'null'] } },
    elements: {
      type: 'object',
      additionalProperties: {
        type: 'object',
        required: ['tier'],
        additionalProperties: false,
        properties: ELEMENT_SCHEMA.properties,
      },
    },
    // Benchmark router settings this machine may change: its environment name, when supported
    // changes apply, and the commit identity `lazyel loop publish` uses.
    bench: {
      type: 'object',
      additionalProperties: false,
      properties: {
        env: { type: 'string', pattern: '^[a-z0-9-]+$' },
        apply_policy: {
          type: 'object', additionalProperties: false, required: ['mode'],
          properties: {
            mode: { enum: ['next_release', 'schedule'] },
            schedule: {
              type: 'object', additionalProperties: false, required: ['hour'],
              properties: { weekday: { type: 'integer', minimum: 0, maximum: 6 }, hour: { type: 'integer', minimum: 0, maximum: 23 }, minute: { type: 'integer', minimum: 0, maximum: 59 } },
            },
          },
        },
        selftestDir: { type: 'string', minLength: 1 },
        publish: {
          type: 'object', additionalProperties: false,
          properties: { name: { type: 'string', minLength: 1 }, email: { type: 'string', pattern: '^[^\\s@]+@[^\\s@]+$' }, base: { type: 'string', minLength: 1 }, remote: { type: 'string', minLength: 1 } },
        },
      },
    },
  },
};

function seatProblems(table) {
  const out = [];
  for (const [seat, element] of Object.entries(table.seats)) {
    if (!/^(flash-lite|flash|pro|other\.[a-z_]+)$/.test(seat)) out.push(`seats: 모르는 자리 "${seat}"`);
    if (element === null) continue;
    const entry = Object.hasOwn(table.elements, element) ? table.elements[element] : null;
    if (!entry) out.push(`seats.${seat}: "${element}"이 원소표에 없다`);
    else if (!seat.startsWith('other.') && entry.tier !== seat) {
      out.push(`seats.${seat}: "${element}"의 등급은 ${entry.tier}다`);
    }
  }
  for (const [name, entry] of Object.entries(table.elements)) {
    if (entry.verified === true && !entry.evidence) out.push(`elements.${name}: verified에는 근거(evidence)가 필요하다`);
  }
  return out;
}

function routingProblems(routing) {
  const out = [];
  for (const [kind, spec] of Object.entries(routing.kinds)) {
    if (!routing.roles[spec.role]) out.push(`kinds.${kind}: 모르는 role "${spec.role}"`);
  }
  for (const kind of routing.protected.kinds) {
    if (!routing.kinds[kind]) out.push(`protected.kinds: 모르는 kind "${kind}"`);
    else if (routing.roles[routing.kinds[kind].role]?.delegation !== 'forbidden') {
      out.push(`protected.kinds: "${kind}"은 위임을 금지한 role로 이어져야 한다`);
    }
  }
  for (const [name, source] of Object.entries(routing.protected.patterns)) {
    try {
      new RegExp(source, 'u');
    } catch (error) {
      out.push(`protected.patterns.${name}: ${error.message}`);
    }
  }
  for (const source of routing.lookalikes ?? []) {
    try {
      new RegExp(source, 'gu');
    } catch (error) {
      out.push(`lookalikes: ${error.message}`);
    }
  }
  for (const [role, spec] of Object.entries(routing.roles)) {
    if (spec.gate && spec.delegation !== 'forbidden') out.push(`roles.${role}: 게이트 role은 위임을 금지해야 한다`);
  }
  for (const kind of routing.shape?.hardKinds ?? []) {
    if (!Object.hasOwn(routing.kinds, kind)) out.push(`shape.hardKinds: 모르는 kind "${kind}"`);
  }
  return out;
}

function methodProblems(methods) {
  const out = [];
  const seatRe = /^(flash-lite|flash|pro|other\.\w+)$/;
  for (const [name, spec] of Object.entries(methods.methods)) {
    for (const stage of spec.stages) {
      if (!Object.hasOwn(methods.parts, stage.part)) out.push(`methods.${name}: 모르는 part "${stage.part}"`);
      if (!seatRe.test(stage.seat)) out.push(`methods.${name}: 모르는 자리 "${stage.seat}"`);
    }
  }
  for (const [shape, target] of Object.entries(methods.start)) {
    if (!Object.hasOwn(methods.methods, target)) out.push(`start.${shape}: 모르는 방식 "${target}"`);
  }
  return out;
}

function methodTableProblems(table, methods) {
  const out = [];
  for (const [key, byMethod] of Object.entries(table.rows)) {
    for (const [method, row] of Object.entries(byMethod)) {
      if (methods && !Object.hasOwn(methods.methods, method)) out.push(`rows.${key}.${method}: 모르는 방식 "${method}"`);
      if (row.pass > row.n) out.push(`rows.${key}.${method}: pass (${row.pass}) > n (${row.n})`);
    }
  }
  return out;
}

function readChecked(path, schema, label, problems) {
  let value;
  try {
    value = readJson(path);
  } catch (error) {
    problems.push(`${label}: ${error.message}`);
    return null;
  }
  const errors = formatErrors(validate(schema, value));
  problems.push(...errors.map((e) => `${label}: ${e}`));
  return errors.length ? null : value;
}

export function loadCore(root = ROOT) {
  const problems = [];
  const elements = readChecked(join(root, 'config/elements.json'), ELEMENTS_SCHEMA, 'elements.json', problems);
  const routing = readChecked(join(root, 'config/routing.json'), ROUTING_SCHEMA, 'routing.json', problems);
  const defaults = readChecked(join(root, 'config/defaults.json'), DEFAULTS_SCHEMA, 'defaults.json', problems);
  const methods = readChecked(join(root, 'config/methods.json'), METHODS_SCHEMA, 'methods.json', problems);
  const methodTable = readChecked(join(root, 'config/method-table.json'), METHOD_TABLE_SCHEMA, 'method-table.json', problems);
  const claimRules = readChecked(join(root, 'config/claim-rules.json'), CLAIM_RULES_SCHEMA, 'claim-rules.json', problems);
  if (elements) problems.push(...seatProblems(elements).map((p) => `elements.json: ${p}`));
  if (routing) problems.push(...routingProblems(routing).map((p) => `routing.json: ${p}`));
  if (methods) problems.push(...methodProblems(methods).map((p) => `methods.json: ${p}`));
  if (methodTable) problems.push(...methodTableProblems(methodTable, methods).map((p) => `method-table.json: ${p}`));
  if (claimRules) {
    try {
      compileClaimRules(claimRules);
    } catch (error) {
      problems.push(`claim-rules.json: 정규식이 올바르지 않다 (${error.message})`);
    }
  }
  return { ok: problems.length === 0, problems, elements, routing, defaults, methods, methodTable, claimRules };
}

const merge = (base, extra) => {
  const out = { ...base };
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (key === '__proto__') continue;
    const both = value && typeof value === 'object' && !Array.isArray(value) && base?.[key] && typeof base[key] === 'object';
    out[key] = both && !Array.isArray(base[key]) ? merge(base[key], value) : value;
  }
  return out;
};

// A link whose target is gone is a config that cannot be read, not an absent one.
const linked = (path) => { try { return lstatSync(path).isSymbolicLink(); } catch { return false; } };

// A relative install folder is one under the Lazyel home: read from the current folder it would name
// another place for each command, and the hook would guard a third.
const installDir = (dir, home) => (/^~(?=$|[\\/])/.test(dir) || isAbsolute(dir) ? dir : join(home, dir));

// Returns the effective config. `ok: false` means "fail closed": callers must refuse protected work.
export function loadConfig({ root = ROOT, home = lazyelHome() } = {}) {
  const core = loadCore(root);
  if (!core.ok) {
    return { ok: false, coreOk: false, problems: core.problems, home, root, ...core };
  }
  const base = {
    ok: true,
    coreOk: true,
    problems: [],
    home,
    root,
    elements: core.elements,
    routing: core.routing,
    methods: core.methods,
    methodTable: core.methodTable,
    claimRules: core.claimRules,
    claims: { stop: 'block' },
    assist: ASSIST,
    lz: core.defaults.lz,
    quota: core.defaults.quota,
    update: core.defaults.update,
    userConfig: null,
    bench: {},
  };
  const path = join(home, 'config.json');
  if (!existsSync(path) && !linked(path)) return base;

  const problems = [];
  const user = readChecked(path, USER_SCHEMA, 'config.json', problems);
  let table = core.elements;
  if (user) {
    const added = {};
    for (const [name, entry] of Object.entries(user.elements ?? {})) {
      // Names become part of patterns and model lookups, so they are plain lowercase words.
      if (!/^[a-z]+$/.test(name)) problems.push(`config.json: elements: "${name}"은 소문자 낱말이 아니다`);
      if (entry.verified === true && !entry.evidence) problems.push(`config.json: elements.${name}: verified에는 자기 근거(evidence)가 필요하다`);
      const shipped = Object.hasOwn(core.elements.elements, name) ? core.elements.elements[name] : null;
      const merged = { ...core.elements.unknown, verified: false, ...shipped, ...entry };
      // Evidence was gathered for one tier. Moving an element to another tier starts it unverified.
      if (shipped && entry.tier !== shipped.tier && entry.verified !== true) {
        merged.verified = false;
        delete merged.evidence;
      }
      Object.defineProperty(added, name, { value: merged, enumerable: true });
    }
    table = {
      ...core.elements,
      seats: { ...core.elements.seats, ...user.seats },
      elements: { ...core.elements.elements, ...added },
    };
    problems.push(...seatProblems(table).map((p) => `config.json: ${p}`));
  }
  // A config that does not validate may have been stricter than the defaults (a stop line, ask: always).
  // Its values are unknown, so every run asks first and nothing is looked up on the network unasked.
  if (problems.length) {
    return { ...base, ok: false, problems, userConfig: path, lz: { ...core.defaults.lz, ask: 'always', sandbox: 'off' }, update: { ...core.defaults.update, auto_check: false } };
  }
  const update = { ...core.defaults.update, ...user.update };
  return {
    ...base,
    elements: table,
    claims: { ...base.claims, ...user.claims },
    assist: { ...ASSIST, ...user.assist },
    lz: merge(core.defaults.lz, user.lz),
    quota: merge(core.defaults.quota, user.quota),
    bench: user.bench ?? {},
    update: { ...update, pluginDir: installDir(update.pluginDir, home) },
    userConfig: path,
  };
}
