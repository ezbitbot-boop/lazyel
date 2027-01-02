import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderDoctor, runDoctor } from '../lib/doctor.mjs';
import { GUARDED_TOOLS, handle } from '../lib/hooks.mjs';
import { LIMITS, frontmatter, measure } from '../lib/budget.mjs';
import { renderUpdate } from '../lib/update.mjs';
import { sessionDigest } from '../lib/hook-observation.mjs';
import { FIXTURES, ROOT, sandbox } from '../fixtures/kit.mjs';

const levelOf = (result, id) => result.checks.find((check) => check.id === id)?.level;

// A private copy of the plugin so a test can break one thing and see the doctor name it.
function copyOf(t, mutate) {
  const dir = mkdtempSync(join(tmpdir(), 'lazyel-doctor-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'lazyel');
  cpSync(ROOT, root, {
    recursive: true,
    filter: (source) => !/[\\/](\.git|node_modules|bench|test|fixtures|\.lazyel)([\\/]|$)/.test(source.slice(ROOT.length)),
  });
  mutate(root);
  return { dir, root };
}

function brokenCopy(t, mutate) {
  const { dir, root } = copyOf(t, mutate);
  return runDoctor({ root, home: join(dir, 'home'), workspace: dir });
}

const edit = (root, file, change) => writeFileSync(join(root, file), change(readFileSync(join(root, file), 'utf8')));
const editJson = (root, file, change) => edit(root, file, (text) => JSON.stringify(change(JSON.parse(text)), null, 2));

test('the shipped checkout passes the offline doctor', (t) => {
  const box = sandbox(t);
  const result = runDoctor({ home: box.home, workspace: box.workspace });
  assert.deepEqual(result.checks.filter((check) => check.level === 'FAIL'), []);
  assert.equal(result.ok, true);
  const ids = result.checks.map((check) => check.id);
  for (const id of ['plugin.schema', 'hooks.shape', 'skills', 'rules.reasons', 'config.core', 'config.user', 'safety.defaults', 'budget.always-on', 'safety.static', 'addons']) {
    assert.ok(ids.includes(id), id);
  }
  assert.match(renderDoctor(result), /결과: FAIL 0, WARN \d+ \(통과\)/);
  assert.match(renderDoctor(result), /가정값/);
});

test('a broken user config fails the doctor and says the gates are shut', (t) => {
  const box = sandbox(t, { userConfig: { lz: { workers: 'swarm' } } });
  const result = runDoctor({ home: box.home, workspace: box.workspace });
  assert.equal(result.ok, false);
  assert.equal(levelOf(result, 'config.user'), 'FAIL');
  assert.match(result.checks.find((check) => check.id === 'config.user').message, /보호 게이트는 닫힌다/);
});

test('turning subagents on is allowed but called out', (t) => {
  const box = sandbox(t, { userConfig: { lz: { workers: 'parallel' } } });
  const result = runDoctor({ home: box.home, workspace: box.workspace });
  assert.equal(result.ok, true);
  assert.equal(levelOf(result, 'safety.workers'), 'WARN');
});

test('turning lz.auto to table warns with safety.auto', (t) => {
  const box = sandbox(t, { userConfig: { lz: { auto: 'table' } } });
  const result = runDoctor({ home: box.home, workspace: box.workspace });
  assert.equal(result.ok, true);
  assert.equal(levelOf(result, 'safety.auto'), 'WARN');
});

const breakages = {
  'an empty registered hook': ['hooks.shape', root => writeFileSync(join(root, 'scripts/hook.mjs'), '')],
  'a directory as hook': ['hooks.shape', root => edit(root, 'hooks.json', text => text.replace('scripts/hook.mjs', 'scripts/'))],
  'a missing SessionStart evidence skill': ['skills', root => rmSync(join(root, 'skills/lz-evidence'), { recursive: true })],
  'a key outside the official plugin schema': ['plugin.schema', (root) => editJson(root, 'plugin.json', (m) => ({ ...m, hooks: './hooks.json' }))],
  'a fourth suggested prompt': ['plugin.schema', (root) => editJson(root, 'plugin.json', (m) => ({ ...m, suggestedPrompts: [...m.suggestedPrompts, '/lz 하나 더'] }))],
  'a suggested prompt that is not /lz': ['plugin.fields', (root) => editJson(root, 'plugin.json', (m) => ({ ...m, suggestedPrompts: ['/ulw 예전 방식으로'] }))],
  'hooks.json wrapped in a "hooks" key': ['hooks.shape', (root) => editJson(root, 'hooks.json', (h) => ({ hooks: h['lazyel-core'] }))],
  'a hook command using ${PLUGIN_ROOT}': ['hooks.shape', (root) => edit(root, 'hooks.json', (text) => text.replace('node ./scripts/hook.mjs Stop', 'node ${PLUGIN_ROOT}/scripts/hook.mjs Stop'))],
  'an event the host does not have': ['hooks.shape', (root) => editJson(root, 'hooks.json', (h) => ({ 'lazyel-core': { ...h['lazyel-core'], UserPromptSubmit: h['lazyel-core'].Stop } }))],
  'a skill the model could trigger on its own': ['skills', (root) => edit(root, 'skills/lz/SKILL.md', (text) => text.replace('disable-model-invocation: true\n', ''))],
  'a rule without a reason': ['rules.reasons', (root) => appendFileSync(join(root, 'rules/AGENTS.md'), '- R6 Always answer in formal Korean.\n')],
  'a rule missing from the ledger': ['rules.reasons', (root) => appendFileSync(join(root, 'rules/AGENTS.md'), '- R9 Never guess a file path. Why: guesses were wrong.\n')],
  'rules over the byte budget': ['budget.always-on', (root) => appendFileSync(join(root, 'rules/AGENTS.md'), `${'<!-- padding -->\n'.repeat(120)}`)],
  'a repeating timer in the core': ['safety.static', (root) => appendFileSync(join(root, 'lib/pool.mjs'), '\nsetInterval(() => {}, 60000);\n')],
  'a network import in the core': ['safety.static', (root) => appendFileSync(join(root, 'lib/pool.mjs'), "\nimport https from 'node:https';\n")],
  'unsafe shipped defaults': ['safety.defaults', (root) => editJson(root, 'config/defaults.json', (d) => ({ ...d, lz: { ...d.lz, workers: 'parallel' } }))],
  'unsafe shipped default auto': ['safety.defaults', (root) => editJson(root, 'config/defaults.json', (d) => ({ ...d, lz: { ...d.lz, auto: 'table' } }))],
  'a pro seat held by an unverified element': ['config.core', (root) => editJson(root, 'config/elements.json', (e) => ({ ...e, seats: { ...e.seats, pro: 'hydrogen' } }))],
  'a model name branched on in code': ['model.names', (root) => appendFileSync(join(root, 'lib/classify.mjs'), "\nexport const pick = (seat) => (seat === 'hydrogen' ? 'flash' : 'pro');\n")],
  'the model family written into a pattern': ['model.names', (root) => appendFileSync(join(root, 'lib/elements.mjs'), "\nexport const ID = 'gemini';\n")],
  'a second rules file that takes the rules past their budget': ['budget.always-on', (root) => writeFileSync(join(root, 'rules/STYLE.md'), `${'- prefer small diffs\n'.repeat(30)}`)],
  'a new skill whose body is past the skill limit': ['skills', (root) => {
    mkdirSync(join(root, 'skills/big'));
    writeFileSync(join(root, 'skills/big/SKILL.md'), `---\nname: big\ndescription: A big one.\ndisable-model-invocation: true\n---\n\n${'긴 본문 '.repeat(800)}\n`);
  }],
  'a plugin agent shipped in the core': ['agents.custom', (root) => {
    mkdirSync(join(root, 'agents'));
    writeFileSync(join(root, 'agents/reviewer.md'), '---\nname: reviewer\n---\nReview the diff.\n');
  }],
  'a skill that tells the model to pass --agent': ['agents.custom', (root) => appendFileSync(join(root, 'skills/ulw/SKILL.md'), '\nRun the review with `agy -p --agent reviewer`.\n')],
  'a rule that sends work to define_subagent': ['agents.custom', (root) => appendFileSync(join(root, 'rules/AGENTS.md'), '- R1 Call define_subagent for reviews. Why: speed.\n')],
  'a matcher that no longer hands the definition tools to the guard': ['hooks.routes', (root) => edit(root, 'hooks.json', (text) => {
    assert.ok(text.includes('"matcher": "*"'));
    return text.replace('"matcher": "*"', '"matcher": "run_command|write_file|mcp_.*"');
  })],
  'a matcher that no longer hands shell commands to the guard': ['hooks.routes', (root) => edit(root, 'hooks.json', (text) => text.replace('"matcher": "*"', '"matcher": "(?!run_command$).*"'))],
  'a matcher of known names alone, which a later tool would slip past': ['hooks.routes', (root) => editJson(root, 'hooks.json', (h) => { h['lazyel-core'].PreToolUse[0].matcher = [...GUARDED_TOOLS, 'mcp_.*'].join('|'); return h; })],
  'a hook group turned off': ['hooks.routes', (root) => editJson(root, 'hooks.json', (h) => ({ 'lazyel-core': { ...h['lazyel-core'], enabled: false } }))],
  'a Stop event that never reaches the Stop check': ['hooks.routes', (root) => edit(root, 'hooks.json', (text) => text.replace('hook.mjs Stop', 'hook.mjs SessionStart'))],
};

for (const [name, [id, mutate]] of Object.entries(breakages)) {
  test(`doctor catches: ${name}`, (t) => {
    const result = brokenCopy(t, mutate);
    assert.equal(levelOf(result, id), 'FAIL', renderDoctor(result));
    assert.equal(result.ok, false);
  });
}

test('a check that cannot finish is a finding, and the other checks still run', (t) => {
  const box = sandbox(t);
  mkdirSync(join(box.workspace, '.agents'));
  writeFileSync(join(box.workspace, '.agents/agents'), 'not a folder\n');
  mkdirSync(join(box.home, 'open-run.json'));
  const result = runDoctor({ home: box.home, workspace: box.workspace });
  assert.equal(levelOf(result, 'agents.workspace'), 'WARN');
  assert.match(result.checks.find((check) => check.id === 'run.open').message, /검사를 마치지 못했다/);
  assert.equal(result.ok, false);

  const copy = brokenCopy(t, (root) => {
    rmSync(join(root, 'plugin.json'));
    rmSync(join(root, 'docs'), { recursive: true });
    writeFileSync(join(root, 'docs'), '');
  });
  for (const id of ['plugin.schema', 'docs.links']) assert.equal(levelOf(copy, id), 'FAIL', id);
  assert.equal(levelOf(copy, 'safety.static'), 'PASS');
});

// The byte audit of the hooks measures the copy's own code, so it is run as that copy's CLI.
test('doctor catches: a hook that adds text to every allowed tool call', (t) => {
  const { dir, root } = copyOf(t, (at) => edit(at, 'lib/hooks.mjs', (text) => {
    const quiet = "const ALLOW = Object.freeze({ decision: 'allow' });";
    assert.ok(text.includes(quiet));
    return text.replace(quiet, "const ALLOW = Object.freeze({ decision: 'allow', reason: 'Lazyel: 완료라고 하기 전에 lazyel check를 돌린다' });");
  }));
  const result = spawnSync(process.execPath, [join(root, 'bin/lazyel'), 'doctor'], { cwd: dir, encoding: 'utf8', env: { ...process.env, LAZYEL_HOME: join(dir, 'home') } });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /^FAIL\s+budget\.hooks\s/m);
});

test('doctor passes the shipped copy on custom agents and names the ones a workspace or an add-on carries', (t) => {
  const box = sandbox(t);
  const clean = runDoctor({ home: box.home, workspace: box.workspace });
  assert.equal(levelOf(clean, 'agents.custom'), 'PASS');
  assert.equal(levelOf(clean, 'hooks.routes'), 'PASS');
  assert.equal(levelOf(clean, 'agents.workspace'), undefined);

  mkdirSync(join(box.workspace, '.agents/agents'), { recursive: true });
  writeFileSync(join(box.workspace, '.agents/agents/reviewer.md'), '---\nname: reviewer\n---\n');
  const defined = runDoctor({ home: box.home, workspace: box.workspace });
  assert.equal(levelOf(defined, 'agents.workspace'), 'WARN');
  assert.match(defined.checks.find((check) => check.id === 'agents.workspace').message, /\.agents\/agents\/reviewer\.md/);
  assert.equal(defined.ok, true);

  const withAddon = brokenCopy(t, (root) => {
    cpSync(join(FIXTURES, 'addons/good-pack'), join(root, '../good-pack'), { recursive: true });
    mkdirSync(join(root, '../good-pack/agents'));
    writeFileSync(join(root, '../good-pack/agents/judge.md'), '---\nname: judge\n---\n');
  });
  assert.equal(levelOf(withAddon, 'agents.addons'), 'WARN', renderDoctor(withAddon));
  assert.match(withAddon.checks.find((check) => check.id === 'agents.addons').message, /good-pack/);
});

// What the host was measured to drop without a word (hol.org, 210 plugins on agy 1.5.6).
test('doctor warns about a skill past the host read limit and a rule the host will not read', (t) => {
  const result = brokenCopy(t, (root) => {
    appendFileSync(join(root, 'skills/ulw/SKILL.md'), `\n${'긴 본문 '.repeat(2500)}\n`);
    writeFileSync(join(root, 'AGENTS.md'), '- always answer in Korean\n');
    writeFileSync(join(root, 'docs/GEMINI.md'), '- prefer small diffs\n');
  });
  assert.equal(levelOf(result, 'skills.host-limit'), 'WARN');
  assert.match(result.checks.find((check) => check.id === 'skills.host-limit').message, /ulw \d{5} B/);
  assert.equal(levelOf(result, 'rules.location'), 'WARN');
  assert.match(result.checks.find((check) => check.id === 'rules.location').message, /AGENTS\.md, docs\/GEMINI\.md/);
});

test('doctor distinguishes the on-demand file read from preloaded Markdown', (t) => {
  const { root, dir } = copyOf(t, () => {});
  const file = join(root, 'skills/ulw/SKILL.md');
  const header = (padding = '') => `---\nname: ulw\ndescription: alias\ndisable-model-invocation: true\n#${padding}\n---\n`;
  const check = (text) => {
    writeFileSync(file, text);
    return runDoctor({ root, home: join(dir, 'home'), workspace: dir }).checks.find(c => c.id === 'skills.host-limit');
  };
  const atLineLimit = header() + 'x\r\n'.repeat(794);
  assert.equal(check(atLineLimit).level, 'PASS');
  assert.match(check(atLineLimit + 'x').message, /ulw.*801줄/);
  assert.equal(check(header() + '한'.repeat(8000)).level, 'PASS');
  assert.match(check(header() + '한'.repeat(8000) + 'x').message, /ulw 24001 B/);
  const padded = header('x'.repeat(46080 - header().length));
  assert.equal(check(padded).level, 'PASS');
  assert.match(check(padded + 'x').message, /ulw.*46081 B/);
});

test('hook firing counts only fresh events from this installation, workspace and session', t => {
  const box = sandbox(t);
  const sessionId = 'synthetic-current';
  const fired = (extra = {}) => runDoctor({ home: box.home, workspace: box.workspace, sessionId, ...extra })
    .checks.find(check => check.id === 'hooks.fired');
  assert.equal(fired().level, 'WARN');

  const env = { LAZYEL_HOME: box.home };
  const input = { cwd: box.workspace, conversationId: sessionId };
  handle('SessionStart', input, env);
  assert.match(fired().message, /PreToolUse, Stop/);
  handle('PreToolUse', { ...input, toolCall: { name: 'run_command', args: { CommandLine: 'ls' } } }, env);
  handle('Stop', input, env);
  assert.equal(fired().level, 'PASS');
  for (const extra of [{ sessionId: undefined }, { sessionId: 'elsewhere' }, { workspace: box.dir }]) {
    assert.equal(fired(extra).level, 'WARN');
  }

  const file = join(box.home, 'hook-sessions', `${sessionDigest(sessionId)}.json`);
  const current = JSON.parse(readFileSync(file, 'utf8'));
  for (const change of [{ root: '/elsewhere/lazyel' }, { build: 'old-build' },
    { at: '2000-01-01T00:00:00Z' }, { at: '2999-01-01T00:00:00Z' }, { session: undefined }]) {
    writeFileSync(file, JSON.stringify({ ...current, Stop: { ...current.Stop, ...change } }));
    assert.equal(fired().level, 'WARN', JSON.stringify(change));
  }
  handle('PreToolUse', { ...input, conversationId: 'next', toolCall: { name: 'run_command', args: { CommandLine: 'ls' } } }, env);
  assert.notEqual(JSON.parse(readFileSync(join(box.home, 'hooks-seen.json'), 'utf8')).PreToolUse.session, current.PreToolUse.session);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /synthetic-current/);
});

test('doctor separates interleaved conversations and a new start cannot borrow a prior tool observation', t => {
  const box = sandbox(t);
  const env = { LAZYEL_HOME: box.home };
  const fire = (event, conversationId) => handle(event, { cwd: box.workspace, conversationId, toolCall: { name: 'view_file', args: { Path: 'a.txt' } } }, env);
  const result = sessionId => runDoctor({ home: box.home, workspace: box.workspace, sessionId }).checks.find(c => c.id === 'hooks.fired');
  for (const event of ['SessionStart', 'PreToolUse', 'Stop']) {
    fire(event, 'one');
    fire(event, 'two');
  }
  assert.equal(result('one').level, 'PASS');
  fire('SessionStart', 'two');
  fire('Stop', 'two');
  assert.match(result('two').message, /훅 미작동.*PreToolUse/);
});

test('always-loaded core text stays inside the 2,500 B budget', () => {
  const m = measure();
  assert.ok(m.alwaysOn.rules > 0 && m.alwaysOn.rules <= LIMITS.rules, `rules ${m.alwaysOn.rules}`);
  assert.ok(m.alwaysOn.session > 0 && m.alwaysOn.session <= LIMITS.session, `session ${m.alwaysOn.session}`);
  assert.equal(m.alwaysOn.total, m.alwaysOn.rules + m.alwaysOn.descriptions + m.alwaysOn.session);
  assert.ok(m.alwaysOn.total <= LIMITS.alwaysOn, `total ${m.alwaysOn.total}`);
  assert.ok(m.lz.skill > 0 && m.lz.skill <= LIMITS.skill, `skill ${m.lz.skill}`);
});

test('the budget holds at the longest session block, and every always-on byte is listed by its file', () => {
  const m = measure();
  assert.ok(m.worst.session > m.alwaysOn.session, `ceiling ${m.worst.session}`);
  assert.equal(m.worst.total, m.alwaysOn.rules + m.alwaysOn.descriptions + m.worst.session);
  assert.ok(m.worst.total <= LIMITS.alwaysOn, `worst total ${m.worst.total}`);
  const sum = (kind) => m.items.filter((item) => item.kind === kind).reduce((total, item) => total + item.bytes, 0);
  assert.equal(sum('rules'), m.alwaysOn.rules);
  assert.equal(sum('description'), m.alwaysOn.descriptions);
  assert.deepEqual(m.items.map((item) => item.path), ['rules/AGENTS.md', 'skills/lz/SKILL.md', 'skills/lz-bench/SKILL.md', 'skills/lz-evidence/SKILL.md', 'skills/lz-research/SKILL.md', 'skills/ulw/SKILL.md']);
});

test('a tool call the guard allows and an idle stop carry no text; the stop nudge is short', () => {
  const { hooks } = measure();
  assert.equal(hooks.toolCall, Buffer.byteLength(JSON.stringify({ decision: 'allow' })));
  assert.equal(hooks.fileWrite, hooks.toolCall);
  assert.equal(hooks.stop, Buffer.byteLength('{}'));
  assert.ok(hooks.nudge > 0 && hooks.nudge <= LIMITS.hookNudge, `nudge ${hooks.nudge}`);
});

test('frontmatter reader handles folded descriptions', () => {
  const { fields, body } = frontmatter('---\nname: lz\ndescription: >-\n  first line\n  second line\ndisable-model-invocation: true\n---\n\n# Body\n');
  assert.deepEqual(fields, { name: 'lz', description: 'first line second line', 'disable-model-invocation': 'true' });
  assert.equal(body, '\n# Body\n');
});

test('budget.always-on does not fail solely because the user install path is long or Korean', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'lazyel-long-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, '폴더 이름 공백 한글 테스트', 'a'.repeat(50), '.gemini', 'config', 'plugins', 'lazyel');
  mkdirSync(root, { recursive: true });
  for (const name of ['package.json', 'plugin.json', 'hooks.json', 'README.md', 'CHANGELOG.md', 'bin', 'lib', 'scripts', 'config', 'skills', 'rules', 'docs', 'contract', 'playbooks', 'assets']) {
    // The filter keeps Node 22 on Windows off its native copy, which drops files under a Korean path (nodejs/node#61878).
    cpSync(join(ROOT, name), join(root, name), { recursive: true, filter: () => true });
  }
  const result = runDoctor({ root, home: join(base, 'home'), workspace: base });
  assert.equal(result.ok, true, renderDoctor(result));
});

test('an old plugin beside this one is named with the command that takes it away, by the doctor and after an install', (t) => {
  let pluginDir;
  const result = brokenCopy(t, (root) => {
    pluginDir = root;
    for (const name of ['lazyneon', 'other']) { mkdirSync(join(root, '..', name)); writeFileSync(join(root, '..', name, 'hooks.json'), '{}'); }
  });
  const found = result.checks.find((check) => check.id === 'residue'), said = [];
  assert.equal(found.level, 'WARN');
  assert.match(found.message, /agy plugin uninstall lazyneon$/);
  const installed = { status: 'installed', pluginDir, version: '1.0.0' };
  renderUpdate(installed, (line) => said.push(line));
  assert.match(said.at(-1), /agy plugin uninstall lazyneon$/);
  rmSync(join(pluginDir, '..', 'lazyneon'), { recursive: true });
  said.length = 0;
  renderUpdate(installed, (line) => said.push(line));
  assert.doesNotMatch(said.join(), /uninstall/);
});
