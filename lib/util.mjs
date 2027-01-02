import { isUtf8 } from 'node:buffer';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, linkSync, realpathSync, readFileSync, readdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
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

// Does a listed id name this content? An older listing names a file with CRLF line ends by the
// id git stores where the repository keeps LF, so its bytes or its LF form may match.
export function blobIs(id, raw) {
  const named = (content) => createHash(id.length === 40 ? 'sha1' : 'sha256').update(`blob ${content.length}\0`).update(content).digest('hex') === id;
  return named(raw) || (raw.includes('\r\n') && named(Buffer.from(raw.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')));
}

// A byte-order mark is what Notepad puts in front of a saved file; it is not part of the text.
// Its "Unicode" choices are UTF-16, which the mark names. Without a mark the bytes are UTF-8.
// `cp949`: also what older Korean Windows tools save, for a reader that takes any person's file. Such
// bytes are no UTF-8; what is neither stays UTF-8 with U+FFFD where a byte could not be read.
export function readText(path, { cp949 = false } = {}) {
  const raw = readFileSync(path);
  if (raw[0] === 0xff && raw[1] === 0xfe) return raw.subarray(2).toString('utf16le');
  // swap16 needs whole pairs; a cut last byte is no character either way.
  if (raw[0] === 0xfe && raw[1] === 0xff) return Buffer.from(raw.subarray(2, raw.length & ~1)).swap16().toString('utf16le');
  if (cp949 && !isUtf8(raw)) {
    try { return new TextDecoder('euc-kr', { fatal: true }).decode(raw); } catch { /* neither: read as UTF-8 below */ }
  }
  return raw.toString('utf8').replace(/^\uFEFF/, '');
}

export const readJson = (path) => JSON.parse(readText(path));

export function writeAtomic(file, text, assertCurrent) {
  // A guarded replacement holds the same exclusive name from the last comparison through rename.
  const temp = assertCurrent ? `${file}.lock` : `${file}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(temp, text, {flag:'wx', mode:0o600});
  try {
    for (let attempt = 0; ; attempt++) {
      assertCurrent?.();
      try { renameSync(temp, file); return; }
      catch (error) {
        if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (attempt + 1));
      }
    }
  } catch (error) { rmSync(temp, {force:true}); throw error; }
}

export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };

// Takes over the lock whose exact text `seen` was judged stale. The rename is atomic: of two takers
// that judged the same stale lock, one moves it aside, the other finds nothing (or a new lock) and
// does not proceed. A taker that moved a lock other than the one it judged (a newer holder's) puts it back.
export function takeOverLock(path, seen) {
  const aside = `${path}.stale-${process.pid}-${randomBytes(4).toString('hex')}`;
  try { renameSync(path, aside); } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  let moved = null;
  try { moved = readFileSync(aside, 'utf8'); } catch { /* unreadable: not the one judged */ }
  if (moved !== seen) {
    try { linkSync(aside, path); } catch { /* a third holder already took the slot */ }
    rmSync(aside, { force: true });
    return false;
  }
  rmSync(aside, { force: true });
  return true;
}

// Symlinked spellings of one folder (/var vs /private/var) must name the same workspace.
export function canonical(path) {
  const full = resolve(path);
  try {
    // The native call also settles letter case (/PRIVATE/TMP, c:\ vs C:\) on file systems that ignore it.
    return realpathSync.native(full);
  } catch {
    return full;
  }
}

export function lazyelHome(env = process.env) {
  return env.LAZYEL_HOME ? resolve(env.LAZYEL_HOME) : join(homedir(), '.lazyel');
}

// One line for a Lazyel home the process may not use (a sandboxed shell, a closed folder).
export const homeClosed = (code) => `라젤 홈에 쓸 수 없다 (${code ?? '권한'}). /lz 실행은 홈에 잠금과 기록을 둔다: 샌드박스 밖에서 실행하거나 쓸 수 있는 폴더를 LAZYEL_HOME으로 준다`;

export function coreVersion(root = ROOT) {
  return readJson(join(root, 'plugin.json')).version;
}

// "0.10.0" > "0.9.3"; a pre-release tail ("1.0.0-rc.1") sorts before its release.
export function compareVersions(a, b) {
  const parse = (text) => { const [core, pre = ''] = String(text).split('-'); return { parts: core.split('.').map(Number), pre }; };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if ((x.parts[i] ?? 0) !== (y.parts[i] ?? 0)) return (x.parts[i] ?? 0) - (y.parts[i] ?? 0);
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

export function oneLine(text, maxBytes) {
  let out = String(text ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (maxBytes && bytes(out) > maxBytes) {
    // `stream` leaves out a character that is cut in the middle.
    out = `${new TextDecoder('utf-8', { ignoreBOM: true }).decode(Buffer.from(out).subarray(0, Math.max(0, maxBytes - 3)), { stream: true })}...`;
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

// Plugins with hooks of the same kind in the folder `root` is in, in words with the command that takes them away, or null.
export function oldPlugins(root) {
  let old = [];
  try {
    // lazyel-2v is the lean Lazyel 2.0 whose value contract this core now carries.
    old = readdirSync(dirname(root)).filter((name) => /^(?:lazyneon|lazyargon|lazyantigravity|lazyel-2v)[\w.-]*$/i.test(name) && existsSync(join(dirname(root), name, 'hooks.json')));
  } catch { /* An unreadable parent folder leaves the list empty. */ }
  return old.length ? `옛 플러그인이 옆에 있다: ${old.join(', ')}. 둘 다 켜면 훅이 겹쳐 돈다. 지우려면 터미널에서: ${old.map((name) => `agy plugin uninstall ${name}`).join('; ')}` : null;
}
