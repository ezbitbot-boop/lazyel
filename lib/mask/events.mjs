// The two events that stand between this machine and the model: what a tool printed, and what a person typed.
// scripts/hook.mjs loads only this file for them, so that with `mask.mode` off a call costs the start of Node and one
// small file. Where masking is on and something here fails, the text is held back, not let through.
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { isUtf8 } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { ROOT, lazyelHome } from '../util.mjs';
import { isQuietTool, isReadTool, isWriteTool } from '../tool-routes.mjs';
import { maskSettings } from './settings.mjs';

export const WITHHELD = '[라젤: 이 결과에서 개인정보를 가리지 못해 내보내지 않았다. 범위를 좁혀 다시 읽는다. 되풀이되면 사람에게 알린다.]';
export const PROBE = /라젤 가림 확인 ([0-9a-f]{16})(?![0-9a-f])/;
const READ = /^(?:read_file|view_file)$/;

// A part of a table has its columns named in the file's first line only.
async function headerFor(input) {
  const args = input.toolCall?.args ?? {}, names = [];
  for (const [key, value] of Object.entries(args)) {
    if (typeof value !== 'string' || value.length > 20_000) continue;
    if (/path|file/i.test(key)) names.push(value);
    else if (/command/i.test(key)) for (const m of (value.includes('outside-sandbox') ? (await import('../contained.mjs')).calledLine(value) : value).matchAll(/"([^"\n]+\.[ct]sv)"|'([^'\n]+\.[ct]sv)'|([^\s"'`|;&<>()]+\.[ct]sv)/gi)) names.push(m[1] ?? m[2] ?? m[3]);
  }
  for (const name of names.filter((one) => /\.[ct]sv$/i.test(one)).slice(0, 3)) {
    let fd;
    try {
      const file = resolve(typeof args.Cwd === 'string' && args.Cwd || input.cwd || '/', name.replace(/^file:\/\//, ''));
      if (!statSync(file).isFile()) continue;
      fd = openSync(file, 'r');
      const head = Buffer.alloc(4096), line = head.subarray(0, readSync(fd, head, 0, 4096, 0));
      const end = line.indexOf(10), first = end < 0 ? line : line.subarray(0, end);
      return (isUtf8(first) ? first.toString('utf8') : new TextDecoder('euc-kr').decode(first)).replace(/^\uFEFF|\r$/g, '');
    } catch { /* not there, or not to be read: no heading */ } finally { if (fd !== undefined) closeSync(fd); }
  }
  return '';
}

// A cheap look for a token before anything else is loaded.
const TOKENS = /\[[가-힣A-Za-z]{1,8}-\d/;

export async function afterTool(input, env = process.env) {
  const home = lazyelHome(env), settings = maskSettings(home);
  const { name, args } = input.toolCall ?? {};
  let note = '';
  // Also after the mask was turned off: the file of a call that still held tokens has to come out right.
  if ((isWriteTool(name) || name === 'run_command') && TOKENS.test(JSON.stringify(args))) {
    try { note = (await import('./restore.mjs')).mendFiles(input, env); } catch { note = '\n[라젤: 쓴 파일의 가린 표를 실제 값으로 되돌리지 못했다. 사람에게 알린다.]'; }
  }
  if (settings.mode === 'off') return note ? { overwriteResult: `${input.result ?? ''}${note}` } : {};
  try {
    const { maskId, maskText } = await import('./text.mjs');
    // What a command or a server did to files beside what it was asked.
    if (!isWriteTool(name) && !isReadTool(name) && !isQuietTool(name) && !/search/.test(name ?? '')) {
      try {
        const [{ leftLine, leftTokens }, { maskId }] = await Promise.all([import('./left.mjs'), import('./text.mjs')]), found = leftTokens(input, home, maskId(input), { settings });
        if (found.length) note += `\n[${leftLine(found)}]`;
      } catch { /* looked at again before the turn ends */ }
    }
    const { result = '', error = '' } = input;
    if ([result, error].some((text) => text !== null && typeof text !== 'string')) return { overwriteResult: WITHHELD };
    // The hook can only put one text in place of the result. An error that holds a value goes into it, masked.
    const given = result || error;
    if (!given) return note ? { overwriteResult: note.trim() } : {};
    const id = maskId(input), probe = PROBE.exec(given);
    if (probe && input.toolCall?.name === 'run_command') {
      const { changeVault } = await import('./vault.mjs'), shown = `라젤 가림 확인됨 ${randomBytes(8).toString('hex')}`;
      changeVault(home, id, (vault) => { vault.data.proof = { raw: probe[1], shown, seen: false }; }, settings);
      return { overwriteResult: given.replace(probe[0], shown) };
    }
    const text = maskText(given, { home, id, settings, header: await headerFor(input), file: READ.test(input.toolCall?.name ?? '') });
    const beside = result && error ? maskText(error, { home, id, settings }) : error;
    if (beside !== error) note += `\n오류: ${beside}`;
    return text === given && !note ? {} : { overwriteResult: text + (note && maskText(note, { home, id, settings })) };
  } catch {
    return { overwriteResult: WITHHELD };
  }
}

// For `doctor`: that the host runs these events too. Nothing is noted while the mask is off.
export async function noteSeen(event, input, env = process.env) {
  const home = lazyelHome(env);
  if (maskSettings(home).mode === 'off') return;
  try {
    const seen = await import('../hook-observation.mjs');
    if (Date.now() - Date.parse(seen.sessionHooks(home, input.conversationId)[event]?.at) < 300_000) return;
    seen.recordHookObservation(ROOT, home, event, input);
  } catch { /* doctor says "not seen" */ }
}

export const maskOff = (env = process.env) => maskSettings(lazyelHome(env)).mode === 'off';

// The event came too large or not whole: what it held is not known.
export const unread = (event, env = process.env) => (maskOff(env) ? {} : event === 'PostToolUse' ? { overwriteResult: WITHHELD } : stop(UNSEEN));

// What a person writes at the head of a message to send it as it is. Only a person writes `lastUserInput`.
export const ANYWAY = /^\s*(?:\/[\w-]+\s+)?그대로\s?보냄\s?[:：]/;
const said = (input) => {
  const text = String(input.lastUserInput ?? '');
  return /<USER_REQUEST>\r?\n?([\s\S]*?)(?:\r?\n?<\/USER_REQUEST>|$)/.exec(text)?.[1] ?? text;
};

const stop = (message) => ({ injectSteps: [{ errorMessage: { userMessage: message } }], terminationBehavior: 'terminate' });
const UNSEEN = '라젤: 이 글에 개인정보가 있는지 보지 못해 멈췄다. 라젤 홈에 쓸 수 있는지 lazyel mask로 확인한다. 그래도 보내려면 글 맨 앞에 “그대로 보냄:”을 붙인다.';
const WAYS = '이어 가는 길은 둘이다.\n- 새 대화를 열고, 그 값은 프로젝트 안 파일에 적어 둔 뒤 그 파일을 보라고 한다. 라젤이 가려서 읽힌다.\n- 그래도 보내려면 글 맨 앞에 “그대로 보냄:”을 붙여 다시 보낸다. 그 글에만 통한다.';
// The host writes the stopped words into its record of the conversation (seen with agy 1.6.7), and what it reports about its own use is its
// own: only that the model was not called can be said.
const STAYS = '멈춘 글은 이 대화의 기록에 남아서, 여기서 다른 말을 보내면 함께 나갈 수 있다. Antigravity가 따로 보내는 사용 기록은 라젤이 막지 못한다(Antigravity 설정의 Enable Telemetry).';

function described(places, names) {
  const byKind = Map.groupBy ? Map.groupBy(places, ({ kind }) => kind) : places.reduce((map, one) => map.set(one.kind, [...(map.get(one.kind) ?? []), one]), new Map());
  return [...byKind].map(([kind, list]) => `${names[kind] ?? '지정한 낱말'} ${list.length}곳(${list.slice(0, 3).map(({ line, column }) => `${line}줄 ${column}번째 글자`).join(', ')}${list.length > 3 ? ' …' : ''})`).join(', ');
}

function placesIn(parts, isSample) {
  const places = [];
  let line = 1, column = 1;
  for (const part of parts) {
    const text = typeof part === 'string' ? part : part.written ?? part.value;
    if (typeof part !== 'string' && !isSample(part)) places.push({ kind: part.kind, line, column });
    const rows = text.split('\n');
    line += rows.length - 1;
    column = rows.length > 1 ? [...rows.at(-1)].length + 1 : column + [...text].length;
  }
  return places;
}

const TOLD = ({ last_digits: last, restore }) => `Lazyel masks personal data on this PC. In tool results [전화-1], [이메일-2] and the like stand for real values. The same number is the same value; a letter ([전화-1b]) is that value spelled another way${last ? '; digits after a colon are its last digits' : ''}. Count, join and compare by them, and write them exactly as they are, brackets included: in files written inside the project Lazyel puts the real values back${restore === 'disk' ? ' after the write, so the Target of an edit must be text without tokens' : ''}. Never guess the value behind a token.`;

const told = (texts) => (texts.length ? { injectSteps: texts.map((text) => ({ systemMessage: { systemMessage: text } })) } : {});

// `more`: what else is to be said to the model, asked for only once the turn goes on.
export async function beforeModel(input, env = process.env, more = async () => []) {
  const home = lazyelHome(env), settings = maskSettings(home);
  if (settings.mode === 'off') return told(await more());
  const person = !input.rootConversationId || input.rootConversationId === input.conversationId;
  const text = person ? said(input) : '', anyway = ANYWAY.test(text);
  try {
    const [{ finder, maskId, maskText }, { KIND_NAMES, isSample, splitPersonal }, { changeVault, openVault }] = await Promise.all([import('./text.mjs'), import('./detect.mjs'), import('./vault.mjs')]);
    const id = maskId(input), vault = id ? openVault(home, id) : null;
    const hold = (why) => { if (id) changeVault(home, id, (now) => { now.data.held = why; }, settings); };
    if (anyway) { if (vault?.data.held) hold(undefined); } else if (person) {
      const places = placesIn(splitPersonal(text, finder(home, { vault })), isSample);
      const strict = settings.mode === 'strict' ? (await import('./strict.mjs')).typedFiles(text, settings, input) : '';
      if (places.length || strict) {
        hold('said');
        return stop(`라젤: 모델을 부르기 전에 멈췄다.\n${[places.length ? `찾은 것: ${described(places, KIND_NAMES)}.` : '', strict].filter(Boolean).join('\n')}\n${STAYS} ${WAYS}`);
      }
      if (vault?.data.held) return stop(`라젤: 앞서 ${vault.data.held === 'said' ? '멈춘 글' : '가리지 못한 도구 결과'}이 이 대화에 남아 있을 수 있어 멈췄다. ${WAYS}`);
    }
    if (vault && person) {
      const leaked = (await import('./strict.mjs')).unmasked(input, env, vault, finder(home, { vault })), { at, kept } = vault.data.scan ?? {};
      const stops = leaked.places.length > 0 && !anyway;
      if (stops || at !== leaked.scan.at || Boolean(kept) !== leaked.scan.kept) changeVault(home, id, (now) => { now.data.scan = leaked.scan; if (stops) now.data.held = 'result'; }, settings);
      if (stops) {
        return stop(`라젤: 가려지지 않은 도구 결과가 있어 모델에 보내기 전에 멈췄다. 찾은 것: ${[...new Set(leaked.places.map(({ kind }) => KIND_NAMES[kind] ?? '지정한 낱말'))].join(', ')}. ${WAYS}`);
      }
    }
    const texts = (await more()).map((line) => maskText(line, { home, id, settings })), now = id && openVault(home, id);
    if (now && !now.empty && !now.data.told?.includes(input.conversationId)) {
      changeVault(home, id, (given) => { given.data.told = [...(given.data.told ?? []), input.conversationId]; }, settings);
      texts.unshift(TOLD(settings));
    }
    return told(texts);
  } catch {
    // The person's own word to send it stands even then.
    return anyway || !person ? {} : stop(UNSEEN);
  }
}
