// The `mask` part of ~/.lazyel/config.json, and the person's own list of words. Read alone and without the rest of
// the settings: it is asked after every tool call. A settings file that cannot be read must not turn a
// protection off in silence, so what it says of `mask` is kept, and where that cannot be made out either the
// strictest mode stands.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { readText } from '../util.mjs';

export const MODES = ['off', 'mask', 'strict'];
// How values get back into a file. `overwrite` changes the call before it runs, and the host keeps the
// changed call, with the real values, in its own database of the conversation (seen with agy 1.6.7). `disk` leaves the call as the model made it and mends the file after the write.
export const WAYS = ['disk', 'overwrite'];
export const DAYS = 7;
export const MASK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    mode: { enum: MODES },
    // The last digits of a number stay in its token (`[전화-1:5678]`).
    last_digits: { type: 'integer', minimum: 0, maximum: 4 },
    folders: { type: 'array', maxItems: 64, items: { type: 'string', minLength: 1, maxLength: 1024 } },
    days: { type: 'integer', minimum: 1, maximum: 90 },
    restore: { enum: WAYS },
  },
};

// Said where a person looks at the mask; what the switch covers is the host's to say.
export const TELEMETRY = 'Antigravity가 보내는 사용 기록은 라젤이 다루지 않는다. Antigravity 설정의 Enable Telemetry를 직접 확인한다';

export const WORDS_FILE = 'mask-words.txt';
const WORDS_BYTES = 1024 * 1024;

export function maskSettings(home) {
  const off = { mode: 'off', last_digits: 0, folders: [], days: DAYS, restore: WAYS[0] };
  const file = join(home, 'config.json');
  let text, given;
  try { text = readText(file); } catch (error) { return error.code === 'ENOENT' ? off : { ...off, mode: 'strict', unread: true }; }
  try { given = JSON.parse(text)?.mask; } catch { return /"mask"/.test(text) ? { ...off, mode: 'strict', unread: true } : off; }
  if (given === undefined) return off;
  const mode = MODES.includes(given?.mode) ? given.mode : given?.mode === undefined ? 'off' : 'strict';
  return {
    mode,
    last_digits: Number.isInteger(given?.last_digits) ? Math.min(4, Math.max(0, given.last_digits)) : 0,
    folders: (Array.isArray(given?.folders) ? given.folders : []).filter((dir) => typeof dir === 'string' && dir.trim()).map(folder),
    days: Number.isInteger(given?.days) ? Math.min(90, Math.max(1, given.days)) : DAYS,
    restore: WAYS.includes(given?.restore) ? given.restore : WAYS[0],
  };
}

export function folder(dir) {
  const full = dir.replace(/^~(?=$|[\\/])/, homedir());
  return isAbsolute(full) ? resolve(full) : resolve(homedir(), full);
}

// One word a line, or `이름: 홍길동, 김철수` to say what the words are. `#` begins a remark.
export function readWords(home) {
  const file = join(home, WORDS_FILE);
  if (!existsSync(file)) return [];
  if (statSync(file).size > WORDS_BYTES) throw new Error('mask-words.txt가 1MB를 넘는다');
  const out = [];
  for (const raw of readText(file, { cp949: true }).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const named = /^([가-힣A-Za-z]{1,8})\s*:\s+(.+)$/.exec(line);
    for (const word of named ? named[2].split(',') : [line]) {
      if ([...word.trim().normalize('NFC')].length >= 2) out.push({ kind: named?.[1] ?? '지정', word: word.trim() });
    }
  }
  return out;
}
