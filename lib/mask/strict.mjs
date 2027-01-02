// Strict mode: what masking cannot see is refused, and the folders a person listed stay closed until this conversation
// has shown that the host really puts the masked text in place of the result. Hooks fail open, so that a hook ran is no
// proof; the host's own record of the conversation is.
import { basename, isAbsolute, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { hostHome, snapshot, transcriptEntry } from '../command-transcript.mjs';
import { parseToolEffect } from '../file-tool-input.mjs';
import { isHostTool, isMcpTool, mcpEffects } from '../mcp-call.mjs';
import { placeOf } from '../places.mjs';
import { splitPersonal } from './detect.mjs';
import { changeVault, hasToken } from './vault.mjs';

// Pictures, pages and recordings reach the model as they are: a PostToolUse hook is given text only. Office files and archives are
// shown by the host in ways of its own.
const SHOWN = /\.(?:png|jpe?g|jfif|gif|webp|bmp|ico|tiff?|heic|heif|avif|svg|pdf|docx?|xlsx?|pptx?|hwpx?|odt|ods|odp|rtf|pages|numbers|key|mp[34]|mov|avi|mkv|webm|wav|m4a|flac|ogg|zip|7z|rar|gz|tar|eml|msg|db|sqlite3?)$/i;
const SEES = /^(?:view_(?:image|video|pdf|media|content)\w*|\w*browser\w*|capture_\w+|read_resource)$/;
const MCP_SEES = /screen|capture|image|photo|picture|video|media|pdf|record|download|attachment/i;

export const within = (dir, path) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);
const real = (path) => placeOf(path) ?? resolve(path);
const expand = (path) => path.replace(/^~(?=$|[\\/])/, homedir());
const placed = (path, cwd) => real(isAbsolute(expand(path)) ? expand(path) : resolve(cwd || '/', path));

export function strictAnswer(input, env, { home, id, settings, vault, probe, cli }) {
  const { name = '', args } = input.toolCall ?? {}, deny = (reason) => ({ decision: 'deny', reason: `Lazyel 엄격 가림: ${reason}` });
  const kind = /^(?:read_file|view_file)$/.test(name) ? 'read' : /search|^(?:list_dir|find_by_name)$/.test(name) && name !== 'search_web' ? 'search' : null;
  const tool = isMcpTool(name) ? String(args?.ToolName ?? name) : '';
  if (SEES.test(name) || tool && MCP_SEES.test(tool)) return deny('이 도구가 가져오는 그림·화면·첨부는 라젤이 가릴 수 없다. 글로 뽑아 읽는 방법을 쓴다');
  if (name === 'generate_image' && args?.ImagePaths?.length) return deny('그림 파일은 가릴 수 없어서 넘기지 않는다');
  const { paths, known } = kind ? parseToolEffect('read', args) : { paths: [], known: false };
  if (kind === 'read' && paths.some((path) => SHOWN.test(path))) return deny(`${[...new Set(paths.map((path) => /\.\w+$/.exec(path)?.[0]))].join(', ')} 파일은 호스트가 직접 보여 주어 가릴 수 없다. 프로젝트 안에서 글로 바꾼 뒤 그 글을 읽는다`);
  if (!settings.folders.length || probe || proven(input, env, { home, id, settings, vault })) return null;
  // Not shown to work here yet. A file tool says what it opens; a command or an MCP tool may open anything.
  const closed = settings.folders.map(real);
  const touches = (path) => closed.some((dir) => within(dir, path) || kind === 'search' && within(path, dir));
  const open = name === 'run_command' || tool || isHostTool(name) && mcpEffects(input.toolCall).calls.length > 0 || kind && (!known || paths.some((path) => touches(placed(path, input.cwd))));
  return open ? deny(`가림이 이 대화에서 통하는지 아직 모른다. 먼저 이 명령을 그대로 실행한다: ${cli} mask probe`) : null;
}

// The probe printed a number, the hook put another in its place: the host's record must hold the second and nowhere the first.
function proven(input, env, { home, id, settings, vault }) {
  const proof = vault?.data.proof;
  if (!proof) return false;
  if (proof.seen) return true;
  const host = hostHome(env, id), bytes = snapshot(host, id);
  if (!bytes || !bytes.includes(proof.shown) || bytes.includes(proof.raw)) return false;
  changeVault(home, id, (now) => { Object.assign(now.data.proof, { seen: true }); }, settings);
  return true;
}

// What came into the host's record since the last look and still holds a value: a hook that did not run, or the output of a
// background command, which comes as a message and passes no hook. Where the record keeps the host's own text in spite of the
// hook (tokens were given out and none stands there), it says nothing of what the model is shown.
export function unmasked(input, env, vault, options) {
  const { at: from, kept = false } = vault.data.scan ?? {}, home = hostHome(env, input.conversationId);
  const entry = transcriptEntry(home, input.conversationId), size = entry?.file.size ?? 0;
  // What was there before the first look has been sent already.
  if (from === undefined || size <= from) return { places: [], scan: { at: from ?? size, kept } };
  const bytes = snapshot(home, input.conversationId, {}, { from, full: entry.path.endsWith('_full.jsonl') }), end = bytes ? bytes.lastIndexOf(10) + 1 : 0;
  const places = [];
  let masked = kept || Boolean(vault.data.proof?.seen);
  for (const line of end ? bytes.toString('utf8', 0, end).split('\n') : []) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const text = typeof row.content === 'string' ? row.content : '';
    if (row.type !== 'GENERIC' && !(row.type === 'SYSTEM_MESSAGE' && /^Command output:/m.test(text))) continue;
    masked ||= hasToken(text);
    places.push(...splitPersonal(text, options).filter((part) => typeof part !== 'string'));
  }
  return { places: masked || vault.empty ? places : [], scan: { at: from + end, kept: masked } };
}

// `@[path]` hands the host a file to put into the message: the hook sees its name only.
export function typedFiles(text, settings, input) {
  const closed = settings.folders.map(real), bad = [];
  for (const [, path] of text.matchAll(/@\[([^\]\r\n]+)\]/g)) {
    const file = placed(path.replace(/^file:\/\//, ''), input.cwd);
    if (SHOWN.test(path) || closed.some((dir) => within(dir, file))) bad.push(basename(path).replace(/^.*(?=\.\w+$)/, '*'));
  }
  return bad.length ? `멘션한 파일 ${bad.length}개(${bad.slice(0, 3).join(', ')})는 가리지 못하고 그대로 실린다. 멘션 대신 경로를 글로 적는다.` : '';
}
