import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Limits with no setting behind them: there is no code path that loosens these.
export const HARD = Object.freeze({
  concurrentRuns: 1,
  parallelCap: 3,
  escalations: 2,
  stopNudges: 1,
  checkTimeoutSec: 600,
  briefBytes: 1400,
});

export const VERDICT_WORD = Object.freeze({
  verified: '확인됨',
  failed: '실패',
  inconclusive: '판정불가',
});

export const bytes = (text) => Buffer.byteLength(String(text), 'utf8');
export const sha256 = (text) => createHash('sha256').update(text).digest('hex');

// A byte-order mark is what Notepad puts in front of a saved file; it is not part of the JSON.
// Its "Unicode" choices are UTF-16, which the mark names. Without a mark the bytes are UTF-8.
export function readJson(path) {
  const raw = readFileSync(path);
  if (raw[0] === 0xff && raw[1] === 0xfe) return JSON.parse(raw.subarray(2).toString('utf16le'));
  if (raw[0] === 0xfe && raw[1] === 0xff) return JSON.parse(Buffer.from(raw.subarray(2)).swap16().toString('utf16le'));
  return JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, ''));
}

export function writeAtomic(file, text) {
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(temp, text, {flag:'wx', mode:0o600});
  try {
    for (let attempt = 0; ; attempt++) {
      try { renameSync(temp, file); return; }
      catch (error) {
        if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (attempt + 1));
      }
    }
  } catch (error) { rmSync(temp, {force:true}); throw error; }
}

export function lazyelHome(env = process.env) {
  return env.LAZYEL_HOME ? resolve(env.LAZYEL_HOME) : join(homedir(), '.lazyel');
}

export function coreVersion(root = ROOT) {
  return readJson(join(root, 'plugin.json')).version;
}

export function oneLine(text, maxBytes) {
  let out = String(text ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (maxBytes && bytes(out) > maxBytes) {
    while (bytes(out) > maxBytes - 3) out = out.slice(0, -1);
    out += '...';
  }
  return out;
}

// A core CLI path is embedded in a double-quoted command. Windows uses
// backslashes as separators, so they are safe there when the path is absolute
// and contains no shell expansion or quote characters. POSIX shells treat a
// backslash as an escape inside double quotes and therefore keep the stricter
// existing rule.
export function isSafeCliPath(path, platform = process.platform) {
  if (typeof path !== 'string' || !path) return false;
  if (platform === 'win32') {
    return /^[A-Za-z]:[\\/]/.test(path)
      && !/["`$%^!\r\n\0\u2013-\u2015\u2018-\u201F]/.test(path)
      && !/[\\/]{2}|[\\/]$/.test(path);
  }
  return !/["`$\\\r\n]/.test(path);
}

export class UsageError extends Error {
  constructor(message, code = 2) {
    super(message);
    this.exitCode = code;
  }
}
