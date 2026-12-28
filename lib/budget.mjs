// Always-loaded bytes of the core: every file under rules/, every skill's name and description, and
// the session-start block. This is the number the plan caps at about 2,500 B. The hooks are
// measured beside it: what they add to a turn that needs nothing from them.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, bytes, readJson } from './util.mjs';
import { STOP_LEFT_BYTES, respond, sessionBlock, sessionCeiling, stopNudge } from './hooks.mjs';

export const LIMITS = Object.freeze({
  alwaysOn: 2500,
  rules: 1500,
  session: 700,
  skill: 8000,
  descriptionChars: 1024,
  aliasDescription: 60,
  // `{"decision":"allow"}`: an allowed call gets the decision and not one byte of text.
  hookQuiet: 20,
  hookNudge: 300,
});

// Frontmatter subset: `key: value` lines and folded blocks (`key: >-` followed by indented lines).
export function frontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) return { fields: {}, body: text };
  const fields = {};
  let key = null;
  for (const line of match[1].split(/\r?\n/)) {
    const pair = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (pair) {
      key = pair[1];
      const value = /^(?:"(?:\\.|[^"\\])*"|'(?:''|[^'])*')(?=\s*(?:#|$))/.exec(pair[2])?.[0]
        ?? pair[2].replace(/(?:^|\s+)#.*$/, '');
      fields[key] = /^[>|][+-]?$/.test(value) ? '' : value.replace(/^(["'])(.*)\1$/, '$2');
    } else if (key && /^\s+\S/.test(line)) {
      fields[key] = `${fields[key]} ${line.trim()}`.trim();
    }
  }
  return { fields, body: text.slice(match[0].length) };
}

export function readSkills(root = ROOT) {
  const dir = join(root, 'skills');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const file = join(dir, entry.name, 'SKILL.md');
      const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
      return { dir: entry.name, file, text, bytes: bytes(text), ...frontmatter(text) };
    });
}

// The host loads the rules folder, not one file in it: a second file there is always on too.
function ruleFiles(root) {
  const out = [];
  const visit = (dir, rel) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = `${rel}/${entry.name}`;
      if (entry.isDirectory()) visit(join(dir, entry.name), path);
      else if (entry.isFile()) out.push({ kind: 'rules', path, bytes: bytes(readFileSync(join(dir, entry.name), 'utf8')) });
    }
  };
  if (existsSync(join(root, 'rules'))) visit(join(root, 'rules'), 'rules');
  return out;
}

// What the hooks answer in a turn that needs nothing from them: a shell call and a file write the
// guard allows, and a stop with no run open. The real handlers are asked, with a Lazyel home and a
// workspace that do not exist, so nothing is read from the user and nothing is written. They sit
// outside the plugin folder, which the guard keeps for a person to change. The stop nudge is the
// one text a hook adds unasked, at most once per conversation.
function hookBytes() {
  const none = join(tmpdir(), '.lazyel-budget-none');
  const cwd = join(none, 'ws');
  const answer = (event, input) => bytes(JSON.stringify(respond(event, { cwd, ...input }, { LAZYEL_HOME: join(none, 'home') })));
  return {
    toolCall: answer('PreToolUse', { toolCall: { name: 'run_command', args: { CommandLine: 'ls' } } }),
    fileWrite: answer('PreToolUse', { toolCall: { name: 'write_file', args: { TargetFile: join(cwd, 'a.txt') } } }),
    stop: answer('Stop', { terminationReason: 'NO_TOOL_CALL' }),
    nudge: Math.max(...['working', 'verified'].map((state) => bytes(stopNudge({ id: '20261206-000000-0000', state }, '가'.repeat(STOP_LEFT_BYTES))))),
  };
}

const sum = (items) => items.reduce((total, item) => total + item.bytes, 0);

export function measure(root = ROOT) {
  const rules = ruleFiles(root).sort((a, b) => a.path.localeCompare(b.path));
  const skills = readSkills(root).sort((a, b) => a.dir.localeCompare(b.dir));
  const descriptions = skills.map((skill) => ({
    kind: 'description',
    path: `skills/${skill.dir}/SKILL.md`,
    bytes: bytes(skill.fields.name ?? '') + bytes(skill.fields.description ?? ''),
  }));
  // Measured for the core alone: a known model, no add-ons, no open run, no user config.
  const session = bytes(sessionBlock({
    modelName: readJson(join(root, 'config', 'elements.json')).names.sample,
    home: join(root, '.lazyel-budget-none'),
    root,
    addons: [],
  }));
  const fixed = sum(rules) + sum(descriptions);
  // The same core at its longest session block: a model the table cannot read, a broken config
  // and an open run. Add-on lines are the add-ons' bytes and are not in it.
  const ceiling = sessionCeiling({ root });
  return {
    alwaysOn: { rules: sum(rules), descriptions: sum(descriptions), session, total: fixed + session },
    worst: { session: ceiling, total: fixed + ceiling },
    hooks: hookBytes(),
    items: [...rules, ...descriptions],
    skills: skills.map((skill) => ({ dir: skill.dir, bytes: skill.bytes })),
    lz: { skill: skills.find((skill) => skill.dir === 'lz')?.bytes ?? 0 },
    limits: {
      alwaysOn: LIMITS.alwaysOn, rules: LIMITS.rules, session: LIMITS.session, skill: LIMITS.skill,
      hookQuiet: LIMITS.hookQuiet, hookNudge: LIMITS.hookNudge,
    },
  };
}
