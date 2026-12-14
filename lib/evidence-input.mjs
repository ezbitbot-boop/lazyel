import {resolve, sep} from 'node:path';
import {readEvidenceFile} from './guards/csv-parity.mjs';
import {mentionsPath} from './match.mjs';

// Read named workspace evidence only: built-in and add-on protections precede the
// bounded no-follow reader. Never consult a protected file to decide if it is safe.
// `prefix` also returns the readable head of an over-limit file, marked `ok:false`.
export function evidenceReader(ctx, {prefix = false} = {}) {
  const protectedPaths = [...ctx.config.routing.protected.paths, ...ctx.registry.addons.flatMap(a=>a.protected.paths)];
  const home = resolve(ctx.home);
  return file => {
    if (typeof file !== 'string' || file.split('/').some(s => !s || s==='.' || s==='..') || file.includes('\\')) return null;
    const path = resolve(ctx.workspace,file);
    if (path===home || path.startsWith(home+sep) || protectedPaths.some(p=>mentionsPath(path,p))) return null;
    const input = readEvidenceFile(ctx.workspace,file);
    return input.ok || prefix && input.readBytes > 0 && input.omittedBytes > 0 ? input : null;
  };
}
