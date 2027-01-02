// Offline doctor. Reads the checkout and the user's config; runs nothing from the host and opens no socket.

import { ASSISTS } from './assist.mjs';
import { accessSync, constants, existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { HARD, ROOT, bytes, homeClosed, lazyelHome, readJson } from './util.mjs';
import { validate, formatErrors } from './schema.mjs';
import { loadConfig, loadCore } from './config.mjs';
import { LIMITS, measure, readSkills } from './budget.mjs';
import { discoverAddons } from './registry.mjs';
import { SEEN_FILE, findOpen, interruptionNotice, readQuotaHold, takeSession } from './run.mjs';
import { TELEMETRY, maskSettings, readWords } from './mask/settings.mjs';
import { GUARDED_TOOLS, UNREAD_KEY, UNREAD_MCP_KEY } from './hooks.mjs';
import { HOOK_FRESH_MS, hookBuild, sessionDigest, sessionHooks } from './hook-observation.mjs';
import { dailyCounts } from './asks.mjs';
import { checkDocs } from './doctor-docs.mjs';
import { checkInstructions } from './doctor-instructions.mjs';
import { checkPlaybooks } from './playbooks.mjs';
import { coreProvenance, provenanceText } from './provenance.mjs';
import { loadBench } from './bench-scores.mjs';
import { envDoctor } from './bench-loop.mjs';
import { contractStatus } from './value-contract/session.mjs';
import { renderStatus } from './value-contract/cli.mjs';

// The score table must validate, and a host edition change since the loop last looked is a
// warning: the scores were measured on another edition. Read only.
function checkBench(root, home, env, config, add) {
  let bench;
  try {
    bench = loadBench({ root, home, config });
  } catch (error) {
    add('FAIL', 'bench.scores', `config/bench-scores.json을 읽지 못했다: ${error.message}`);
    return;
  }
  if (bench.problems.length) add('FAIL', 'bench.scores', `점수표가 깨졌다: ${bench.problems.join('; ')}`);
  else add('PASS', 'bench.scores', `점수표 종류 ${Object.keys(bench.kinds).length}개, 배정 목록 모델 ${Object.keys(bench.catalog.models).length}개`);
  const seen = envDoctor(bench, home, { env });
  add(seen.level, 'bench.env', seen.message);
}

const EVENTS = ['SessionStart', 'PreToolUse', 'PostToolUse', 'PreInvocation', 'PostInvocation', 'Stop'];
const WRAPPED = new Set(['PreToolUse', 'PostToolUse']);

// Things the core must never contain. Built from pieces so this file does not match itself.
const BANNED = [
  ['network module', new RegExp(`from\\s+['"]node:(${['http', 'https', 'http2', 'net', 'tls', 'dgram', 'dns'].join('|')})['"]`)],
  ['network call', new RegExp(`\\b${'fet'}${'ch'}\\s*\\(`)],
  ['timer loop', new RegExp(`\\bset${'Interval'}\\s*\\(`)],
  ['agent CLI spawn', new RegExp(`(spawn|exec)\\w*\\(\\s*['"\`]${'a'}${'gy'}\\b`)],
  ['package install', new RegExp(`\\b(npm|pnpm|yarn|pip)\\s+${'inst'}${'all'}\\b`)],
];

// A listed name that is itself a file counts as one found file.
function filesIn(root, dirs) {
  const out = [];
  const visit = (path) => {
    const stat = statSync(path, { throwIfNoEntry: false });
    if (stat?.isDirectory()) {
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        if (entry.isDirectory() || entry.isFile()) visit(join(path, entry.name));
      }
    } else if (stat?.isFile()) out.push(path);
  };
  for (const dir of dirs) visit(join(root, dir));
  return out;
}

const sourceFiles = (root) => filesIn(root, ['lib', 'scripts', 'bin']);

function checkPlugin(root, add) {
  let manifest;
  try {
    manifest = readJson(join(root, 'plugin.json'));
  } catch (error) {
    add('FAIL', 'plugin.schema', `plugin.json을 읽지 못했다: ${error.message}`);
    return;
  }
  const errors = formatErrors(validate(readJson(join(root, 'contract/plugin.schema.json')), manifest));
  if (errors.length) add('FAIL', 'plugin.schema', `공식 스키마 위반: ${errors.join('; ')}`);
  else add('PASS', 'plugin.schema', 'plugin.json이 공식 스키마를 통과한다 (스키마 밖 키 없음)');

  const issues = [];
  if (manifest.logo && !existsSync(join(root, manifest.logo))) issues.push(`logo 파일 없음: ${manifest.logo}`);
  if ((manifest.suggestedPrompts ?? []).some((prompt) => !prompt.startsWith('/lz '))) issues.push('추천 프롬프트는 모두 /lz 로 시작한다');
  if (manifest.version !== readJson(join(root, 'package.json')).version) issues.push('plugin.json과 package.json의 버전이 다르다');
  if (issues.length) add('FAIL', 'plugin.fields', issues.join('; '));
  else add('PASS', 'plugin.fields', `이름 ${manifest.name}, 버전 ${manifest.version}, 로고와 추천 프롬프트 확인`);
}

function checkHooks(root, add) {
  let hooks;
  try {
    hooks = readJson(join(root, 'hooks.json'));
  } catch (error) {
    add('FAIL', 'hooks.shape', `hooks.json을 읽지 못했다: ${error.message}`);
    return;
  }
  const issues = [];
  const handler = (item, where) => {
    if (typeof item?.command !== 'string') return issues.push(`${where}: command 없음`);
    if (item.type !== undefined && item.type !== 'command') issues.push(`${where}: type은 command만 된다`);
    if (item.command.includes('PLUGIN_ROOT')) issues.push(`${where}: \${PLUGIN_ROOT} 대신 상대 경로를 쓴다`);
    const script = /^node (\.\/scripts\/[\w./-]+)/.exec(item.command);
    if (!script) issues.push(`${where}: "node ./scripts/..." 꼴이 아니다`);
    else {
      const file = join(root, script[1]);
      try {
        const stat = statSync(file);
        accessSync(file, constants.R_OK);
        if (!stat.isFile() || !stat.size) issues.push(`${where}: 비어 있거나 일반 파일이 아닌 스크립트 ${script[1]}`);
      } catch (error) {
        issues.push(`${where}: 스크립트를 읽을 수 없음 ${script[1]} (${error.code})`);
      }
    }
  };
  for (const [group, spec] of Object.entries(hooks)) {
    if (group === 'hooks') issues.push('최상위 키는 훅 그룹 이름이다 ("hooks" 하나로 감싸지 않는다)');
    for (const [key, value] of Object.entries(spec ?? {})) {
      if (key === 'enabled') continue;
      if (!EVENTS.includes(key)) {
        issues.push(`${group}.${key}: 지원하지 않는 이벤트`);
        continue;
      }
      if (!Array.isArray(value)) {
        issues.push(`${group}.${key}: 배열이 아니다`);
        continue;
      }
      value.forEach((item, index) => {
        const where = `${group}.${key}[${index}]`;
        if (WRAPPED.has(key)) {
          if (typeof item.matcher !== 'string' || !Array.isArray(item.hooks)) issues.push(`${where}: { matcher, hooks } 꼴이어야 한다`);
          else item.hooks.forEach((inner, at) => handler(inner, `${where}.hooks[${at}]`));
        } else if ('hooks' in item || 'matcher' in item) issues.push(`${where}: 이 이벤트는 평평한 배열이다`);
        else handler(item, where);
      });
    }
  }
  if (issues.length) add('FAIL', 'hooks.shape', issues.join('; '));
  else add('PASS', 'hooks.shape', `hooks.json이 공식 형식이다 (그룹 ${Object.keys(hooks).join(', ')})`);
}

// hooks.json decides which events and tool calls reach the guard at all. A tool the guard has a rule
// for but the matcher does not name is never shown to it, and nothing says so. The same goes for a
// group turned off and for an event handed to the script under another name.
function checkHookRoutes(root, add) {
  let hooks;
  try {
    hooks = readJson(join(root, 'hooks.json'));
  } catch {
    return;
  }
  const groups = Object.values(hooks).filter((group) => group?.enabled !== false);
  const handles = (item, event) => typeof item?.command === 'string' && item.command.trim().split(/\s+/)[2] === event;
  const matchers = groups
    .flatMap((group) => (Array.isArray(group?.PreToolUse) ? group.PreToolUse : []))
    .filter((item) => Array.isArray(item?.hooks) && item.hooks.some((inner) => handles(inner, 'PreToolUse')))
    .map((item) => item.matcher);
  const silent = ['SessionStart', 'Stop'].filter((event) => !groups.some((group) => Array.isArray(group?.[event]) && group[event].some((item) => handles(item, event))));
  const routed = (name) => matchers.some((matcher) => {
    if (matcher === '' || matcher === '*') return true;
    try {
      return new RegExp(`^(?:${matcher})$`).test(name);
    } catch {
      return false;
    }
  });
  // Independent host contract: removing both a matcher and its handler is still a failure.
  const required = new Set([...GUARDED_TOOLS, 'swarm', 'run_workflow', 'multi_replace_file_content']);
  const missing = [...required].filter(name => !GUARDED_TOOLS.includes(name) || !routed(name));
  // An MCP server set to "eager" calls its tools by names of their own.
  if (!routed('mcp_server_tool')) missing.push('mcp_<서버>_<도구>');
  // One that comes with a later host is judged by its arguments, if it is handed over at all.
  if (!routed('a_later_tool')) missing.push('이름을 모르는 도구');
  const issues = [];
  if (missing.length) issues.push(`hooks.json의 PreToolUse matcher가 가드에 넘기지 않는 도구: ${missing.join(', ')}. 그 도구에는 삭제 방지, 기록 보호, custom agent 금지, 위임 차단이 걸리지 않는다`);
  if (silent.length) issues.push(`hooks.json이 라젤에 넘기지 않는 이벤트: ${silent.join(', ')}. 세션 안내나 끝낼 때의 확인이 돌지 않는다`);
  if (issues.length) add('FAIL', 'hooks.routes', `${issues.join('. ')}${groups.length < Object.keys(hooks).length ? ' (enabled: false로 꺼 둔 훅 그룹이 있다)' : ''}`);
  else add('PASS', 'hooks.routes', `가드가 보는 도구 ${GUARDED_TOOLS.length}개가 모두 matcher에 있고, SessionStart와 Stop도 라젤에 온다`);
}

function checkSkills(skills, add) {
  const issues = [];
  for (const skill of skills) {
    const { name, description } = skill.fields;
    if (name !== skill.dir) issues.push(`${skill.dir}: name이 폴더 이름과 다르다`);
    const length = [...(description ?? '')].length;
    if (length < 1 || length > LIMITS.descriptionChars) issues.push(`${skill.dir}: description ${length}자 (1~${LIMITS.descriptionChars})`);
    // Lazyel acts only when the user types the command, so no skill may trigger on its own.
    if (skill.fields['disable-model-invocation'] !== 'true') issues.push(`${skill.dir}: disable-model-invocation: true가 없다`);
    if (skill.bytes > LIMITS.skill) issues.push(`${skill.dir}/SKILL.md ${skill.bytes} B > ${LIMITS.skill} B`);
  }
  const lz = skills.find((skill) => skill.dir === 'lz');
  const alias = skills.find((skill) => skill.dir === 'ulw');
  for (const required of ['lz', 'lz-evidence']) {
    if (!skills.some(skill => skill.dir === required)) issues.push(`skills/${required} 없음`);
  }
  if (!alias) issues.push('숨은 별칭 skills/ulw 없음');
  else if (bytes(alias.fields.description ?? '') > LIMITS.aliasDescription) issues.push(`ulw description이 ${LIMITS.aliasDescription} B를 넘는다`);
  if (issues.length) add('FAIL', 'skills', issues.join('; '));
  else add('PASS', 'skills', `스킬 ${skills.length}개 (lz ${lz.bytes} B, 숨은 별칭 1개)`);
}

// https://antigravity.google/docs/skills/#size-limits-and-token-budgets
function checkSkillHostLimit(skills, add) {
  const issues = [];
  for (const skill of skills) {
    const bodyBytes = bytes(skill.body);
    if (bodyBytes > 24000) issues.push(`미리 삽입하는 본문: ${skill.dir} ${bodyBytes} B (24000 B 뒤 잘림)`);
    let lines = skill.text && !skill.text.endsWith('\n') ? 1 : 0;
    for (let i = skill.text.indexOf('\n'); i !== -1; i = skill.text.indexOf('\n', i + 1)) lines++;
    if (lines > 800 || skill.bytes > 46080) {
      issues.push(`요청 시 읽는 파일: ${skill.dir} ${lines}줄, ${skill.bytes} B (800줄 또는 46080 B 뒤는 추가 읽기 필요)`);
    }
  }
  add(issues.length ? 'WARN' : 'PASS', 'skills.host-limit', issues.join('; ') || '모든 스킬이 본문 삽입·파일 1회 읽기 한도 이내');
}

// A plugin's rules are read from `rules/` only; a GEMINI.md or AGENTS.md anywhere else in the
// plugin is ignored by the host (same measurement). A rule placed there does nothing.
const RULE_NAMES = new Set(['gemini.md', 'agents.md']);
// Test data is not the plugin's: a fixture may hold a fake plugin with rules of its own.
const NOT_PLUGIN = new Set(['.git', 'node_modules', 'fixtures']);

function checkRulesLocation(root, add) {
  const stray = [];
  const visit = (dir, rel) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory() && !NOT_PLUGIN.has(entry.name)) visit(join(dir, entry.name), path);
      else if (entry.isFile() && RULE_NAMES.has(entry.name.toLowerCase()) && !path.startsWith('rules/')) stray.push(path);
    }
  };
  visit(root, '');
  if (stray.length) {
    return add('WARN', 'rules.location', `호스트는 플러그인 규칙을 rules/에서만 읽는다. 읽히지 않는 규칙 파일: ${stray.join(', ')}. 규칙이면 rules/로 옮기고, 아니면 이름을 바꾼다`);
  }
  return add('PASS', 'rules.location', '규칙 파일은 rules/에만 있다 (호스트가 읽는 곳)');
}

// Whether the host runs the hooks at all can only be seen from the host. Each hook call leaves a
// note in the Lazyel home; this reads it. Hook runs have been reported broken on some platforms.
function checkHooksFired(root, home, workspace, sessionId, add) {
  let registered, seen = {}, build, localRoot, localWorkspace;
  try {
    registered = [...new Set(Object.values(readJson(join(root, 'hooks.json'))).flatMap(group => Object.keys(group ?? {}).filter(key => key !== 'enabled')))];
    localRoot = realpathSync(root);
    localWorkspace = realpathSync(workspace);
    build = hookBuild(root);
    seen = sessionHooks(home, sessionId);
  } catch { /* An unverifiable observation must not pass. */ }
  const session = sessionDigest(sessionId);
  const current = event => {
    const item = seen?.[event];
    const age = Date.now() - Date.parse(item?.at);
    return !!session && !!build && (event !== 'PreToolUse' || item?.named) && item?.session === session && item.root === localRoot &&
      item.workspace === localWorkspace && item.build === build && age >= 0 && age <= HOOK_FRESH_MS;
  };
  // The hooks that only help may have had no occasion: they are named, and hold nothing up. With the mask on they protect.
  const helps = event => ASSISTS.includes(event) && maskSettings(home).mode === 'off';
  const unseen = (registered ?? []).filter(event => !current(event)), missing = unseen.filter(event => !helps(event)), quiet = unseen.filter(helps);
  const ok = !!registered?.length && !missing.length;
  add(ok ? 'PASS' : 'WARN', 'hooks.fired', ok
    ? `현재 세션·작업 폴더·설치본: 최근 15분 내 ${quiet.length ? `검사 훅 모두 관측 (도움 훅 미관측: ${quiet.join(', ')})` : '등록 훅 모두 관측'}`
    : !session ? '현재 호스트 세션 ID 미제공: 훅 발화 미확인'
      : `${missing.includes('PreToolUse') ? '훅 미작동 여부 판정불가. ' : ''}현재 조건에서 미확인인 훅: ${missing.join(', ') || '등록 훅 확인 불가'} (다른 사본·폴더·세션 또는 15분 넘은 기록은 제외)`);
  if (session || seen?.PreToolUse) {
    const observed = current('PreToolUse') && seen.PreToolUse.modelPath === 'modelName';
    add(observed ? 'PASS' : 'WARN', 'hooks.model', observed
      ? '현재 PreToolUse.modelName에서 모델 이름을 읽었다 (값은 보관하지 않음)'
      : '현재 세션·작업 폴더·설치본의 PreToolUse.modelName은 미확인');
  }
}

// Whether what a person chose for the mask can work here.
function checkMask(root, home, add) {
  const { mode, folders, unread } = maskSettings(home);
  if (unread) return add('WARN', 'mask', '설정 파일을 읽지 못해 가림을 strict로 켜 둔다. ~/.lazyel/config.json을 고친다');
  if (mode === 'off') return add('NOTE', 'mask', '개인정보 가림이 꺼져 있다. 켜려면 lazyel mask mode mask');
  try {
    const groups = Object.values(readJson(join(root, 'hooks.json')));
    const silent = ['PostToolUse', 'PreInvocation'].filter((event) => !groups.some((group) => group?.enabled !== false && group?.[event]?.length));
    if (silent.length) return add('FAIL', 'mask', `가림이 ${mode}인데 hooks.json에 ${silent.join(', ')}가 없다. 아무것도 가려지지 않는다`);
    const words = readWords(home).length;
    return add('PASS', 'mask', `개인정보 가림 ${mode}, 지정한 낱말 ${words}개, 막은 폴더 ${folders.length}개. 호스트가 가린 글로 바꾸는지는 새 대화에서 lazyel mask probe로 본다${mode === 'strict' ? `. ${TELEMETRY}` : ''}`);
  } catch (error) { return add('FAIL', 'mask', `가림이 ${mode}인데 준비가 안 됐다: ${error.message}`); }
}

// A PreToolUse input with no tool name reaches no guard. The hook keeps the key names of the last
// one; if the host's payload shape changed, every guard is silently off until the reader follows.
function checkHookPayload(home, add) {
  let unread, mcp;
  try {
    ({ [UNREAD_KEY]: unread, [UNREAD_MCP_KEY]: mcp } = readJson(join(home, SEEN_FILE)));
  } catch {
    return;
  }
  if (mcp?.at) {
    const tools = Object.entries(mcp.tools ?? {}).reverse(), shown = tools.slice(0, 8).map(([tool, { count, keys }]) => `${tool} ${count}번(인자 ${keys?.length ? keys.join(', ') : '없음'})`);
    add('NOTE', 'hooks.mcp', `실행·파일 쓰기·지우기로 보이지만 인자에서 명령·경로를 찾지 못해 통과시킨 MCP·모르는 도구 호출이 ${mcp.count ?? 1}번 있었다 (마지막 ${mcp.at.slice(0, 16).replace('T', ' ')}): ${shown.join('; ')}${tools.length > 8 ? ` 외 ${tools.length - 8}개` : ''}. 이 호출에는 삭제 방지가 걸리지 않았다`);
  }
  if (!unread?.at) return;
  const shape = `키 ${unread.keys?.length ? unread.keys.join(', ') : '(없음)'}${unread.toolCallKeys?.length ? `, toolCall 키 ${unread.toolCallKeys.join(', ')}` : ''}`;
  add('WARN', 'hooks.payload', `도구 이름을 읽지 못한 PreToolUse 입력이 ${unread.count ?? 1}번 있었다 (마지막 ${unread.at.slice(0, 16).replace('T', ' ')}, ${shape}). 가드 판정 대신 사람 확인을 요청한다. 호스트의 훅 입력 형식이 바뀌었는지 본다`);
}

function checkRules(root, add) {
  const file = join(root, 'rules', 'AGENTS.md');
  if (!existsSync(file)) return add('FAIL', 'rules.reasons', 'rules/AGENTS.md 없음');
  const ledgerFile = join(root, 'docs', 'rules.md');
  const ledger = existsSync(ledgerFile) ? readFileSync(ledgerFile, 'utf8') : '';
  const rules = readFileSync(file, 'utf8').split('\n').filter((line) => line.startsWith('- '));
  const issues = [];
  for (const line of rules) {
    const id = /^- (R\d+)\b/.exec(line)?.[1];
    if (!id) issues.push(`규칙 ID 없음: ${line.slice(0, 40)}`);
    else if (!ledger.includes(`| ${id} |`)) issues.push(`${id}: docs/rules.md에 근거 행이 없다`);
    if (!/ Why: \S/.test(line)) issues.push(`${id ?? '?'}: 이유(Why:)가 없다`);
  }
  if (!rules.length) issues.push('규칙이 없다');
  if (issues.length) return add('FAIL', 'rules.reasons', issues.join('; '));
  return add('PASS', 'rules.reasons', `상시 규칙 ${rules.length}줄 모두 이유와 근거 행이 있다`);
}

const REF_ROOT_BYTES = bytes('~/.gemini/config/plugins/lazyel');

function checkBudget(root, add) {
  const m = measure(root);
  const { rules, descriptions, session, total } = m.alwaysOn;
  const pathExtra = Math.max(0, bytes(root) - REF_ROOT_BYTES);
  const coreSession = Math.max(0, session - pathExtra);
  const coreTotal = Math.max(0, total - pathExtra);
  const coreWorst = Math.max(0, m.worst.total - pathExtra);
  const files = m.items.filter((item) => item.kind === 'rules');
  const detail = `규칙 ${rules}${files.length > 1 ? `(파일 ${files.length}개: ${files.map((item) => `${item.path} ${item.bytes}`).join(', ')})` : ''} + 스킬 설명 ${descriptions} + 세션 블록 ${session} = ${total} B`;
  const over = [];
  if (rules > LIMITS.rules) over.push(`규칙 > ${LIMITS.rules}`);
  if (coreSession > LIMITS.session) over.push(`세션 블록 > ${LIMITS.session}`);
  if (coreTotal > LIMITS.alwaysOn) over.push(`합계 > ${LIMITS.alwaysOn}`);
  // The session block grows with an unread model name, a broken config and an open run. The cap
  // has to hold then too, not only on the day everything is in order. Exclude user-specific install
  // path length beyond the default plugin path so Korean/long Windows paths or update staging do not
  // falsely reject a clean copy.
  else if (coreWorst > LIMITS.alwaysOn) over.push(`세션 블록이 가장 길 때(${m.worst.session - pathExtra}) 합계 ${coreWorst} > ${LIMITS.alwaysOn}`);
  if (over.length) add('FAIL', 'budget.always-on', `${detail} (${over.join(', ')})`);
  else if (m.worst.total > LIMITS.alwaysOn || session > LIMITS.session) add('WARN', 'budget.always-on', `${detail} (설치 경로 길이가 +${pathExtra} B를 더해 최악 시 ${m.worst.total} B > ${LIMITS.alwaysOn} B; 플러그인 자체 최악 ${coreWorst} B는 상한 이내)`);
  else add('PASS', 'budget.always-on', `${detail} (상한 ${LIMITS.alwaysOn} B, 세션 블록이 가장 길 때 ${m.worst.total} B)`);

  const h = m.hooks;
  const loud = [];
  if (h.toolCall > LIMITS.hookQuiet) loud.push(`허용된 셸 호출 ${h.toolCall} > ${LIMITS.hookQuiet}`);
  if (h.fileWrite > LIMITS.hookQuiet) loud.push(`허용된 파일 쓰기 ${h.fileWrite} > ${LIMITS.hookQuiet}`);
  if (h.stop > LIMITS.hookQuiet) loud.push(`열린 실행 없는 Stop ${h.stop} > ${LIMITS.hookQuiet}`);
  if (h.nudge > LIMITS.hookNudge) loud.push(`Stop 알림 ${h.nudge} > ${LIMITS.hookNudge}`);
  if (loud.length) add('FAIL', 'budget.hooks', `훅이 턴마다 싣는 바이트가 상한을 넘는다: ${loud.join(', ')} B. 허용된 호출에는 글을 붙이지 않는다`);
  else add('PASS', 'budget.hooks', `훅이 턴에 싣는 것: 허용된 셸 호출 ${h.toolCall} B, 파일 쓰기 ${h.fileWrite} B, 열린 실행 없는 Stop ${h.stop} B (상한 ${LIMITS.hookQuiet} B), Stop 알림 ${h.nudge} B × 대화당 최대 ${HARD.stopNudges}번 (상한 ${LIMITS.hookNudge} B)`);
}

function checkStatic(root, add) {
  const hits = [];
  for (const file of sourceFiles(root)) {
    const text = readFileSync(file, 'utf8');
    for (const [label, pattern] of BANNED) {
      if (pattern.test(text)) hits.push(`${file.slice(root.length + 1)}: ${label}`);
    }
  }
  if (hits.length) add('FAIL', 'safety.static', hits.join('; '));
  else add('PASS', 'safety.static', '코어 소스에 네트워크, 반복 타이머, agy 실행, 자동 설치가 없다');
}

// Workers run on the default agent only: custom agents were billed at four times the tokens and one
// ban is suspected to follow their use (antigravity-cli #1890, #2229, #1597). The rule has four
// doors: the `--agent` flag, a definition under `.agents/agents`, a plugin's `agents` folder and
// the definition tools. The hook shuts them at run time; this looks at what the copy ships and at
// what the workspace already holds.
const AGENT_WORDS = /(?:^|[\s`"'(])--agent(?:[=\s`"')]|$)|\bdefine_subagent\b|\bmanage_subagents\b|\.agents[\\/]agents\b/;

function checkCustomAgents(root, add) {
  const rel = (file) => file.slice(root.length + 1).replaceAll('\\', '/');
  const hits = filesIn(root, ['agents', '.agents/agents']).map((file) => `${rel(file)}: 플러그인 agent 정의`);
  for (const file of filesIn(root, ['skills', 'rules'])) {
    readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
      if (AGENT_WORDS.test(line)) hits.push(`${rel(file)}:${index + 1}: 지시문이 custom agent를 가리킨다`);
    });
  }
  if (hits.length) add('FAIL', 'agents.custom', `${hits.join('; ')}. 일꾼과 역할은 기본 agent에 스킬과 규칙만 얹는다. 막는 일은 훅이 하므로 지시문에는 그 이름을 적지 않는다`);
  else add('PASS', 'agents.custom', '코어에 custom agent가 없다 (agents/ 폴더 없음, 스킬과 규칙에 --agent·define_subagent 지시 없음)');
}

function checkWorkspaceAgents(root, workspace, add) {
  if (workspace === root) return;
  const defined = filesIn(workspace, ['.agents/agents']).map((file) => file.slice(workspace.length + 1).replaceAll('\\', '/'));
  if (defined.length) {
    add('WARN', 'agents.workspace', `작업 폴더에 custom agent 정의가 있다: ${defined.slice(0, 5).join(', ')}${defined.length > 5 ? ` 외 ${defined.length - 5}개` : ''}. 그 agent로 도는 대화는 쿼터를 4배까지 쓴 보고가 있다 (antigravity-cli #1890). /lz 일꾼은 기본 agent만 쓰고, 훅은 /lz 중에 정의를 고치거나 --agent로 부르는 것을 거절한다`);
  }
}

// Model differences live in config/elements.json, never in a branch of code: no source string may
// hold an element, family or composite-session name from the table. Comments are not code. A name
// is a whole word: the tier "flash-lite" and the file "gemini.md" are not the element "lite" or the
// family. User-facing words for the host feature ("Orchestrator 세션") are capitalised and not names.
function checkModelNames(root, add) {
  let table;
  try {
    table = readJson(join(root, 'config', 'elements.json'));
  } catch {
    return;
  }
  const words = [...Object.keys(table.elements ?? {}), table.names?.family, table.names?.composite].filter(Boolean);
  const named = new RegExp(`(['"\`])[^'"\`\\n]*?(?<![\\w.-])(${words.join('|')})(?![\\w.-])[^'"\`\\n]*?\\1`);
  const hits = [];
  for (const file of sourceFiles(root)) {
    readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      const hit = named.exec(line.replace(/\s\/\/\s.*$/, ''));
      if (hit) hits.push(`${file.slice(root.length + 1)}:${index + 1} "${hit[2]}"`);
    });
  }
  if (hits.length) add('FAIL', 'model.names', `코드가 모델 이름을 들고 있다: ${hits.join(', ')}. 이름은 config/elements.json에만 둔다`);
  else add('PASS', 'model.names', `코드에 모델 이름 분기가 없다 (원소·계열 이름 ${words.length}개는 config/elements.json에만)`);
}

function checkConfig(root, home, add) {
  const core = loadCore(root);
  if (!core.ok) {
    add('FAIL', 'config.core', core.problems.join('; '));
    return null;
  }
  const routing = core.routing.provisional ? ' (등급표: 임시)' : '';
  add('PASS', 'config.core', `원소 ${Object.keys(core.elements.elements).length}개, 역할 ${Object.keys(core.routing.roles).length}개${routing}`);

  const config = loadConfig({ root, home });
  if (!config.ok) {
    add('FAIL', 'config.user', `${config.userConfig}: ${config.problems.join('; ')}. 고칠 때까지 엄격한 기본값으로 돌고 보호 게이트는 닫힌다`);
  } else add('PASS', 'config.user', config.userConfig ? `${config.userConfig} 유효` : '사용자 설정 없음 (기본값)');
  add('NOTE', 'claims.stop', `${config.claims.stop} (Stop 주장 검사 ${config.claims.stop === 'off' ? '꺼짐' : '켜짐'})`);

  const defaults = core.defaults.lz;
  const safe = defaults.workers === 'session' && defaults.ask === 'once' && defaults.auto === 'off' && defaults.parallel.max <= HARD.parallelCap;
  if (!safe) add('FAIL', 'safety.defaults', '기본값이 계정 안전 기본값과 다르다 (workers: session, ask: once, auto: off, parallel.max <= 3)');
  else add('PASS', 'safety.defaults', `동시 실행 ${HARD.concurrentRuns}개, 일꾼 session, 자동 off, 병렬 꺼짐(상한 ${HARD.parallelCap}), 승급 최대 ${HARD.escalations}번`);
  if (config.ok && config.lz.workers !== 'session') {
    add('WARN', 'safety.workers', `서브에이전트가 켜져 있다 (lz.workers: ${config.lz.workers}). 병렬·위임은 쿼터를 더 쓰고 계정 위험이 커진다`);
  }
  if (config.ok && config.lz.auto === 'table') {
    add('WARN', 'safety.auto', '표에 따라 이번 실행의 일꾼 상한을 올리는 자동 모드가 켜져 있다 (lz.auto: table). 병렬·위임은 쿼터를 더 쓰고 계정 위험이 커진다');
  }
  const gateSeat = core.elements.seats.pro;
  if (!gateSeat || !core.elements.elements[gateSeat]?.verified) {
    add('WARN', 'gate.seat', 'pro 자리에 확인된 원소가 없어 보호 작업을 시작할 수 없다');
  }
  const weekly = config.quota?.weekly;
  if (weekly) add('NOTE', 'pool.source', `주간 풀 값은 가정값이다 (${weekly.source}, ${weekly.asOf}). 사람이 확인해 고친다`);
  return config;
}

function checkAddons(root, config, env, add) {
  const registry = discoverAddons({ coreRoot: root, elements: config?.elements ?? null, env });
  for (const problem of registry.problems) add('WARN', 'addons', `${problem.addon ?? '-'}: ${problem.message}`);
  if (!registry.addons.length) return add('PASS', 'addons', `애드온 없음 (형제 폴더 ${registry.scanned}만 읽는다)`);
  const list = registry.addons.map((addon) => `${addon.id} ${addon.version}`).join(', ');
  const cost = registry.addons.reduce((sum, addon) => sum + addon.rulesBytes + bytes(addon.sessionLine ?? ''), 0);
  add('PASS', 'addons', `설치돼 있음: ${list} (선언한 상시 비용 ${cost} B). 켜짐 여부는 호스트 화면에서 본다`);
  // Only whether the folder is there: a plugin's `agents` folder is how it ships custom agents.
  const shipping = registry.addons.filter((addon) => existsSync(join(addon.dir, 'agents'))).map((addon) => addon.id);
  if (shipping.length) add('WARN', 'agents.addons', `플러그인 agent를 싣는 애드온: ${shipping.join(', ')}. 그 agent로 도는 대화는 쿼터를 4배까지 쓴 보고가 있다 (antigravity-cli #1890). /lz 일꾼은 그것을 쓰지 않는다`);
  return add('NOTE', 'addons.privacy', '애드온 이름은 이 기기의 정보다. 공개 이슈에 붙이기 전에 가린다');
}

function checkResidue(root, workspace, add) {
  const parent = dirname(root);
  let old = [];
  try {
    // lazyel-2v is the lean Lazyel 2.0 whose value contract this core now carries.
    old = readdirSync(parent).filter((name) => /^(lazyneon|lazyargon|lazyantigravity|lazyel-2v)/i.test(name) && existsSync(join(parent, name, 'hooks.json')));
  } catch { /* An unreadable parent folder leaves the list empty. */ }
  if (old.length) add('WARN', 'residue', `옛 플러그인이 옆에 있다: ${old.join(', ')}. 둘 다 켜면 훅이 겹쳐 돈다. 치우는 일은 사용자가 한다`);
  const stale = ['.lazyneon', '.lazyargon'].filter((name) => existsSync(join(workspace, name)));
  if (stale.length) add('NOTE', 'residue.state', `옛 상태 폴더: ${stale.join(', ')} (읽지도 지우지도 않는다)`);
}

// The value contract this folder is held to (docs/value-contract.md). Read only: nothing is sealed.
function checkContract(home, workspace, env, add) {
  const status = contractStatus({ env, home, workspace });
  if (!status.source) return add('NOTE', 'contract', `값 계약 없음: 이 폴더의 결과 값은 ${status.status} (고를 때 lazyel contract use <계약.json>)`);
  // A contract that reads but would not seal leaves new conversations unchecked: a warning.
  return add(status.status === 'ready' && status.sealReady && !status.originalChanged ? 'PASS' : 'WARN', 'contract', renderStatus(status).join(' · '));
}

export function runDoctor({ root = ROOT, home = lazyelHome(), workspace = process.cwd(), env = process.env, sessionId } = {}) {
  const checks = [];
  const add = (level, id, message) => {
    checks.push({ level, id, message });
  };
  const major = Number(process.versions.node.split('.')[0]);
  add(major >= 20 ? 'PASS' : 'FAIL', 'node', `Node ${process.versions.node} (20 이상 필요)`);
  // A check that cannot finish is a finding of its own, and the checks after it still run. What
  // belongs to the workspace, not to this copy, is a warning.
  const check = (id, run, level = 'FAIL') => {
    try {
      return run();
    } catch (error) {
      add(level, id, `검사를 마치지 못했다: ${error.message}`);
      return null;
    }
  };
  check('core.provenance', () => add('NOTE', 'core.provenance', `이 사본: ${provenanceText(coreProvenance(root))}. 실행 기록(run.json)에도 같은 값이 남는다`));
  check('plugin.schema', () => checkPlugin(root, add));
  check('hooks.shape', () => checkHooks(root, add));
  check('hooks.routes', () => checkHookRoutes(root, add));
  check('hooks.fired', () => checkHooksFired(root, home, workspace, sessionId, add));
  check('hooks.payload', () => checkHookPayload(home, add));
  check('mask', () => checkMask(root, home, add));
  check('home.write', () => checkHome(home, add));
  try {
    const { asks, claims, unreadable } = dailyCounts(home);
    const partial = unreadable ? ` (읽지 못한 기록 ${unreadable}개 제외)` : '';
    add('NOTE', 'hooks.asks', `최근 24시간 확인 요청 ${asks}건 (ask·force_ask), 주장 검사 알림 ${claims}건${partial} — lazyel asks --since 1d`);
  } catch {
    add('NOTE', 'hooks.asks', '최근 24시간 확인 요청 수를 읽을 수 없다');
  }
  check('skills', () => {
    const skills = readSkills(root);
    checkSkills(skills, add);
    checkSkillHostLimit(skills, add);
  });
  check('docs.links', () => checkDocs(root, add));
  check('playbooks', () => checkPlaybooks(root, add));
  check('rules.reasons', () => checkRules(root, add));
  check('rules.location', () => checkRulesLocation(root, add));
  check('rules.lint', () => checkInstructions({ root, workspace, env }, add));
  const config = check('config.core', () => checkConfig(root, home, add));
  if (config) check('budget.always-on', () => checkBudget(root, add));
  check('safety.static', () => checkStatic(root, add));
  check('agents.custom', () => checkCustomAgents(root, add));
  check('agents.workspace', () => checkWorkspaceAgents(root, workspace, add), 'WARN');
  check('model.names', () => checkModelNames(root, add));
  if (config) check('addons', () => checkAddons(root, config, env, add));
  check('residue', () => checkResidue(root, workspace, add), 'WARN');
  check('contract', () => checkContract(home, workspace, env, add), 'WARN');
  if (config) check('bench.scores', () => checkBench(root, home, env, config, add));
  check('run.open', () => checkRun(home, workspace, add));
  const bin = join(root, 'bin', 'lazyel');
  if (!existsSync(bin) || !statSync(bin).isFile()) add('FAIL', 'cli', 'bin/lazyel 없음');

  const count = (level) => checks.filter((item) => item.level === level).length;
  return { ok: count('FAIL') === 0, fail: count('FAIL'), warn: count('WARN'), checks };
}

// Runs, locks and hook records all live in the Lazyel home. One command run with sudo leaves it to
// root: it reads well, and `open` is refused. A home that is not there yet is made by the first use.
function checkHome(home, add) {
  try {
    let parent = home;
    let stat = statSync(parent, { throwIfNoEntry: false });
    while (!stat && parent !== dirname(parent)) {
      parent = dirname(parent);
      stat = statSync(parent, { throwIfNoEntry: false });
    }
    if (!stat?.isDirectory()) return add('WARN', 'home.write', `${home}: ${homeClosed('ENOTDIR')}`);
    accessSync(parent, constants.W_OK | constants.X_OK);
  } catch (error) {
    add('WARN', 'home.write', `${home}: ${homeClosed(error.code)}`);
  }
}

function checkRun(home, workspace, add) {
  const open = findOpen({ workspace, home });
  if (open) {
    const session = takeSession(home, 'doctor', { keep: true });
    const notice = interruptionNotice(open, home, session?.conversationId);
    add(notice ? 'WARN' : 'NOTE', 'run.open', `열린 실행 ${open.run.id} (${open.run.state}) ${open.workspace}${notice ? ` — ${notice}` : ''}`);
  }
  const quota = readQuotaHold(home);
  if (quota) add('WARN', 'quota.hold', `한도 보류가 풀리지 않아 새 /lz 실행이 열리지 않는다 (${quota.at}: ${quota.seen}). 회복을 본 사람이 lazyel resolve ${quota.step} --run ${quota.run} --workspace "${quota.workspace}"`);
}

export function renderDoctor(result) {
  const lines = result.checks.map((check) => `${check.level.padEnd(4)}  ${check.id.padEnd(18)} ${check.message}`);
  lines.push(`결과: FAIL ${result.fail}, WARN ${result.warn}${result.ok ? ' (통과)' : ''}`);
  lines.push('규칙 로드와 agy plugin validate는 호스트에서만 볼 수 있어 이 검사에 없다 [미확인]. 훅 발화는 hooks.fired가 훅이 남긴 기록으로 본다');
  return lines.join('\n');
}
