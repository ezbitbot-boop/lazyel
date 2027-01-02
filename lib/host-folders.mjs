import { isAbsolute, parse as parsePath, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonical } from './util.mjs';

// A relative path, or a Windows path such as \work with no drive, would be resolved against the plugin.
export const fullyQualified = path => isAbsolute(path) && (sep !== '\\' || parsePath(path).root.length > 1);

const fileURL = value => typeof value === 'string' && /^file:\/\//i.test(value);
function hostFolder(value) {
  if (typeof value !== 'string') return null;
  if (fileURL(value)) {
    try { value = fileURLToPath(value); } catch { return null; }
  }
  return fullyQualified(value) && !value.includes('\0') ? value : null;
}

// A valid file URL is an ordinary path. Only missing or malformed entries put a recovered
// folder in doubt. Decode at the boundary, never again on a literal '%' in a local name.
export const recoveredFolder = Symbol();
export function hostInput(input) {
  if (!input || typeof input !== 'object') return input;
  const { cwd, workspacePaths: paths, toolCall } = input;
  const folder = hostFolder(cwd);
  const given = paths == null ? [] : Array.isArray(paths) ? paths : [paths];
  const folders = given.map(hostFolder).filter(Boolean);
  const arg = toolCall?.args?.Cwd;
  const dir = fileURL(arg) ? hostFolder(arg) : arg;
  const incomplete = (cwd != null && cwd !== '' && !folder) || (paths != null && !Array.isArray(paths))
    || given.length !== folders.length || (fileURL(arg) && !dir);
  const unique = folders.length > 1 ? [...new Set(folders.map(canonical))] : folders;
  if (!incomplete && !fileURL(cwd) && !fileURL(arg) && !given.some(fileURL) && given.length === unique.length) return input;
  const normalized = { ...input, cwd: folder, workspacePaths: unique };
  if (incomplete) normalized[recoveredFolder] = true;
  if (dir && dir !== arg) normalized.toolCall = { ...toolCall, args: { ...toolCall.args, Cwd: dir } };
  return normalized;
}
