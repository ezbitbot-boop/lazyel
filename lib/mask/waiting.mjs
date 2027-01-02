// Files a write tool is about to fill with tokens, until the values are back in them (`mask.restore: disk`). The host may run a command
// before the hook behind the write has come: that command, and the picture taken before it, must find the real values.
// One small file for each write under `<home>/mask/writes`, with the path and the names of the tokens and no value. Beside it
// `.taken` says who puts the values back, so that it is done once: done twice, a token's spelling that is the file's own would go too.
import { isUtf8 } from 'node:buffer';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { within } from '../contained.mjs';
import { readJson, sha256, writeAtomic } from '../util.mjs';
import { TOKEN, openVault, vaultDir, vaultName } from './vault.mjs';

const KEEP_MS = 10 * 60_000, FILE_MAX = 8 * 1024 * 1024, STILL_MS = 20;
// By the clock: a pause takes several times what was asked for on a busy machine.
const WAIT_MS = 200;
const dirOf = (home) => join(vaultDir(home), 'writes');
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const stampOf = (path) => { const stat = statSync(path, { throwIfNoEntry: false }); return stat ? `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` : ''; };
const read = (file) => { try { return readFileSync(file, 'utf8'); } catch { return null; } };
const fileOf = (home, id, path) => join(dirOf(home), `${vaultName(id)}-${sha256(path).slice(0, 24)}`);

export const namesIn = (text) => new Set([...text.matchAll(TOKEN)].map(([, , kind, n, spelling]) => `${kind}-${n}${spelling}`));

// Before the write. `path`: where it really is.
export function noteWaiting(home, id, path, names) {
  const file = fileOf(home, id, path);
  mkdirSync(dirOf(home), { recursive: true, mode: 0o700 });
  rmSync(`${file}.taken`, { force: true });
  writeAtomic(`${file}.json`, JSON.stringify({ vault: vaultName(id), path, names: [...names], stamp: stampOf(path), at: Date.now() }));
}

// The values in place of these tokens; false where the file cannot be read as text.
function mend(path, names, vault) {
  const stat = statSync(path, { throwIfNoEntry: false }), bytes = stat?.isFile() && stat.size <= FILE_MAX ? readFileSync(path) : null;
  if (!bytes || !isUtf8(bytes)) return false;
  const text = bytes.toString('utf8');
  const back = text.replace(TOKEN, (all, slash, kind, n, spelling) => (names.has(`${kind}-${n}${spelling}`) ? vault.value(`${kind}-${n}${spelling}`) ?? all : all));
  if (back !== text) writeFileSync(path, back);
  return true;
}

// Whoever comes first does it. null: another has done it, or is at it.
function once(file, work) {
  mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 });
  try { writeFileSync(`${file}.taken`, '', { flag: 'wx', mode: 0o600 }); } catch (error) { if (error.code === 'EEXIST') return null; throw error; }
  try {
    const done = work();
    if (done) writeFileSync(`${file}.taken`, 'done'); else rmSync(`${file}.taken`, { force: true });
    return done;
  } catch (error) { rmSync(`${file}.taken`, { force: true }); throw error; }
}

const clear = (file) => { rmSync(`${file}.json`, { force: true }); rmSync(`${file}.taken`, { force: true }); };
// After the write, by its own hook. false: the file still holds tokens.
export function mendWritten(home, id, path, names, vault) {
  const file = fileOf(home, id, path), done = once(file, () => mend(path, names, vault)) ?? finished(file);
  clear(file);
  return done;
}
export const writeFailed = (home, id, path) => clear(fileOf(home, id, path));

function finished(file) {
  for (const until = performance.now() + WAIT_MS; read(`${file}.taken`) === ''; pause(STILL_MS)) if (performance.now() > until) return false;
  return true;
}

// Before anything else looks at the files below `roots`. `changed`: some were mended now; `stuck`: some hold tokens still.
export function mendWaiting(home, roots) {
  const out = { changed: false, stuck: false }, dir = dirOf(home);
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const file = join(dir, name.replace(/\.\w+$/, ''));
    if (!name.endsWith('.json')) continue;
    let given;
    try { given = readJson(join(dir, name)); } catch { continue; }
    if (Date.now() - given.at > KEEP_MS) { clear(file); continue; }
    const { path, stamp } = given, names = new Set(given.names);
    if (!roots.some((root) => within(root, path)) || read(`${file}.taken`) === 'done') continue;
    for (const until = performance.now() + WAIT_MS; ;) {
      const now = stampOf(path);
      // Not written yet: what stands there is from before.
      if (!now || now === stamp) break;
      const held = namesIn(read(path) ?? '');
      if (![...names].some((one) => held.has(one))) break;
      pause(STILL_MS);
      if (read(`${file}.taken`) === 'done') { out.changed = true; break; }
      // All it is to hold is there, and nobody is writing on it.
      if (stampOf(path) === now && [...names].every((one) => held.has(one)) && once(file, () => mend(path, names, openVault(home, null, given.vault)))) { out.changed = true; break; }
      if (performance.now() > until) { out.stuck = true; break; }
    }
  }
  return out;
}
