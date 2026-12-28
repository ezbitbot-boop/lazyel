// What the disk holds at a path and where its links lead, for the delete guard: the hook asks before a
// command runs, and a done check is screened by the same rules.

import { existsSync, lstatSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, parse, resolve, sep } from 'node:path';

// The Unix shells of Windows write `C:\Users\me` as `/c/Users/me` or `/mnt/c/Users/me`. `/c` alone is a switch
// of `cmd` and `find`.
export const driveSpelled = (path, platform = process.platform) => (platform === 'win32'
  ? path.replace(/^\/(?:mnt\/([A-Za-z])(?:\/|$)|([A-Za-z])\/)/, (_, mounted, drive) => `${(mounted ?? drive).toUpperCase()}:/`) : path);

// Where a path really is. A file not yet written has no real path of its own, so the deepest
// folder that exists settles it; a link that leads nowhere is nowhere (null).
export function placeOf(path) {
  const full = resolve(path);
  try {
    return realpathSync.native(full);
  } catch {
    // Not all of it is there.
  }
  // Down from the top to the first part that is not there: what stands below cannot be either. A word with hundreds of
  // `/` (an image in base64) is no file, and Windows takes its time over each long name it is asked for.
  const { root } = parse(full), parts = full.slice(root.length).split(sep);
  let first = root, at = 0;
  for (; at < parts.length; at += 1) {
    first = join(first, parts[at]);
    try { lstatSync(first); } catch { break; }
  }
  const rest = parts.slice(at + 1);
  for (let dir = first; ; dir = dirname(dir)) {
    try {
      return join(realpathSync.native(dir), ...rest);
    } catch {
      let link = false;
      try {
        link = lstatSync(dir).isSymbolicLink();
      } catch {
        // Not there, or not a name the file system can hold: the folder above settles it.
      }
      if (link || dirname(dir) === dir) return null;
      rest.unshift(basename(dir));
    }
  }
}

// The same for a path through a link whose end is not there now: where the link points.
export function leadsTo(path, placed = placeOf) {
  let at = path;
  for (let hops = 0; hops < 8; hops += 1) {
    const place = placed(at);
    if (place !== null) return place;
    // Down from the top, the first link that leads nowhere is read as it is written.
    const parts = resolve(at).split(sep);
    let next = null;
    for (let i = 1; i <= parts.length && next === null; i += 1) {
      const dir = parts.slice(0, i).join(sep) || sep;
      try {
        if (lstatSync(dir).isSymbolicLink() && !existsSync(dir)) next = resolve(dirname(dir), readlinkSync(dir), ...parts.slice(i));
      } catch { break; }
    }
    if (next === null) return at;
    at = next;
  }
  return at;
}

export const statOf = (path) => {
  try {
    return statSync(path, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
};
export const existsAs = (path) => {
  const stat = statOf(path);
  return stat?.isFile() ? 'file' : stat?.isDirectory() ? 'dir' : null;
};
export const namesIn = (dir) => {
  try { return readdirSync(dir).slice(0, 2000); } catch { return []; }
};
