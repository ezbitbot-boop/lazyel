// How the claim checks compare paths, in one place. Logical comparison only: never reopen a
// file by a name folded here.
import { posix, win32 } from 'node:path';

export const sourcePath = name => posix.normalize(name.replaceAll('\\', '/'));

// `name`: forward slashes, `.` and `..` resolved, lower case for a Windows path.
export function sourceIdentity(path) {
  const raw = String(path ?? '');
  const windows = process.platform === 'win32' || raw.includes('\\') || /^(?:[a-z]:\/|\/\/)/i.test(raw);
  const name = raw ? sourcePath(raw) : '';
  return { name: windows ? name.toLowerCase() : name, windows };
}

// The node:path flavour that reads `path`.
export const pathsOf = path => sourceIdentity(path).windows ? win32 : posix;

// `file`: a path as a report cites it, already through sourcePath. It names the source when it is
// the same path or a tail of it.
export function matchesSource({ name, windows }, file) {
  const ref = windows ? file.toLowerCase() : file;
  return name === ref || name.endsWith(`/${ref}`) || (!name.includes('/') && ref.endsWith(`/${name}`));
}
