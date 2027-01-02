// `lazyel mask`: a person's own view of the mask. In a session the hook lets only `status` and `probe` through.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { UsageError, readJson, writeAtomic } from '../util.mjs';
import { validate, formatErrors } from '../schema.mjs';
import { MASK_SCHEMA, MODES, TELEMETRY, WAYS, WORDS_FILE, folder, maskSettings, readWords } from './settings.mjs';
import { restoreText } from './text.mjs';
import { Vault, forget, holdings, lookAnew } from './vault.mjs';

const WHAT = { off: '꺼짐', mask: '켜짐. 도구 결과를 가리고, 친 글에 있으면 모델을 부르기 전에 멈춘다', strict: '켜짐(엄격). mask에 더해 그림·PDF·화면 읽기를 막고, 막은 폴더는 가림이 통하는 것을 본 뒤에만 연다' };

function change(home, edit) {
  const file = join(home, 'config.json');
  let config = {};
  if (existsSync(file)) {
    try { config = readJson(file); } catch { throw new UsageError('config.json을 읽지 못했다. 먼저 그 파일을 고친다'); }
  }
  const mask = edit({ ...config.mask }), errors = formatErrors(validate(MASK_SCHEMA, mask));
  if (errors.length) throw new UsageError(`mask: ${errors.join('; ')}`);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  writeAtomic(file, `${JSON.stringify({ ...config, mask }, null, 2)}\n`);
}

function status(home, say) {
  const { mode, last_digits: digits, folders, days, restore, unread } = maskSettings(home), held = holdings(home);
  say(`개인정보 가림: ${mode} (${WHAT[mode]})${unread ? '. 설정 파일을 읽지 못해 가장 엄한 쪽으로 켰다' : ''}`);
  say(`지정한 낱말: ${readWords(home).length}개 (${join(home, WORDS_FILE)}에 한 줄에 하나)`);
  say(`표에 남기는 끝자리: ${digits}자리`);
  say(`실제 값으로 되돌리는 때: ${restore === 'disk' ? '파일을 쓴 뒤 (disk)' : '도구를 부르기 전 (overwrite)'}`);
  say(`막은 폴더: ${folders.length ? folders.join(', ') : '없음'}${folders.length && mode !== 'strict' ? ' (strict에서만 막는다)' : ''}`);
  return say(`이 PC에 둔 값: 대화 ${held.length}개, 값 ${held.reduce((n, { data }) => n + Object.keys(data.values).length, 0)}개. 마지막으로 쓴 지 ${days}일이 지나면 지운다`);
}

export function maskCommand({ home, positional, say, stdin }) {
  const [what = 'status', ...rest] = positional;
  const one = (usage) => { if (rest.length !== 1) throw new UsageError(usage); return rest[0]; };
  if (what === 'status' && !rest.length) return status(home, say);
  if (what === 'probe' && !rest.length) return say(`라젤 가림 확인 ${randomBytes(8).toString('hex')}`);
  if (what === 'mode') {
    const mode = one(`mask mode ${MODES.join('|')}`);
    if (!MODES.includes(mode)) throw new UsageError(`mask mode ${MODES.join('|')}`);
    if (maskSettings(home).mode === 'off') lookAnew(home);
    change(home, (mask) => ({ ...mask, mode }));
    if (mode !== 'off') say(TELEMETRY);
    return say(`가림: ${mode} (${WHAT[mode]}). 다음 도구 호출부터 통한다. 이미 보낸 글은 되돌릴 수 없으니 새 대화에서 쓴다`);
  }
  if (what === 'digits') {
    const n = Number(one('mask digits <0-4>'));
    change(home, (mask) => ({ ...mask, last_digits: n }));
    return say(`전화·카드·계좌 표에 끝자리 ${n}자리를 남긴다`);
  }
  if (what === 'restore') {
    const way = one(`mask restore ${WAYS.join('|')}`);
    if (!WAYS.includes(way)) throw new UsageError(`mask restore ${WAYS.join('|')}`);
    change(home, (mask) => ({ ...mask, restore: way }));
    if (way === 'overwrite') say('주의: overwrite에서는 실제 값이 Antigravity의 대화 기록(conversations의 DB)에 남는다. 나중에 그 대화를 이으면 모델에 갈 수 있다');
    return status(home, say);
  }
  if (what === 'folder') {
    const [act, path] = rest;
    if (!['add', 'remove'].includes(act) || !path || rest.length !== 2) throw new UsageError('mask folder add|remove <폴더>');
    const dir = folder(/^(?:~|\/|[A-Za-z]:|\\\\)/.test(path) ? path : join(process.cwd(), path));
    if (act === 'add' && !statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new UsageError(`폴더가 없다: ${path}`);
    change(home, (mask) => { const others = (mask.folders ?? []).filter((old) => folder(old) !== dir); return { ...mask, folders: act === 'add' ? [...others, dir] : others }; });
    return status(home, say);
  }
  if (what === 'forget' && !rest.length) return say(`가린 값 ${forget(home)}개를 지웠다. 열린 대화에 남은 표는 이제 실제 값으로 되돌릴 수 없다`);
  if (what === 'reveal') {
    // The conversation used last: a token means another value in each.
    const [latest] = holdings(home);
    if (!latest) throw new UsageError('이 PC에 남은 값이 없다');
    const vault = new Vault(home, 'reveal', latest.data);
    if (rest.length === 1 && rest[0] === '-') return say(restoreText(stdin(), vault).text);
    if (!rest.length) throw new UsageError('mask reveal <표>... | mask reveal - (표가 든 글을 표준 입력으로)');
    say(`마지막으로 쓴 대화(${latest.used.toLocaleString('ko-KR')})의 값`);
    for (const token of rest) { const name = token.replace(/^\[|(?::\w+)?\]?$/g, ''); say(`${name} = ${vault.value(name) ?? '없음'}`); }
    return 0;
  }
  throw new UsageError('mask [status] | mode off|mask|strict | folder add|remove <폴더> | digits <0-4> | restore disk|overwrite | reveal <표>... | forget | probe');
}
