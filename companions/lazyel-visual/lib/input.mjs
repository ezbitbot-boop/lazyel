import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export function inputs(dir, hashes) {
  const root = realpathSync(dir);
  return (name, ext) => {
    if (typeof name !== 'string' || !/^[\w-][\w.-]{0,126}$/.test(name) || !name.endsWith(ext)) throw Error('Expected a local sibling artifact');
    const path = join(root, name), st = lstatSync(path);
    if (!st.isFile() || st.nlink !== 1 || st.size > 16 * 1024 * 1024 || realpathSync(path) !== resolve(path)) throw Error('Unsafe or oversized artifact');
    const bytes = readFileSync(path), sha = digest(bytes);
    if (hashes[name] && hashes[name] !== sha) throw Error('Artifact changed during observation');
    hashes[name] = sha;
    return bytes;
  };
}
