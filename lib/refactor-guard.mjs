import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import {canTrackRefactorTarget,listTree} from './run.mjs';
import { sha256 } from './util.mjs';
import {readEvidenceFile} from './guards/csv-parity.mjs';
import {mentionsPath} from './match.mjs';

const deny = reason => ({decision:'deny', reason:`Lazyel refactor radius: ${reason}`});

// Compare whole lines, never nearby identifiers or fuzzy text. A location is only a preview.
export function previewStalePatch(current, descriptor) {
  const before = descriptor?.before ?? descriptor?.preimage;
  if (typeof current !== 'string' || typeof before !== 'string' || !before) return {status:'stale'};
  const text = `\n${current}\n`, needle = `\n${before}\n`;
  const first = text.indexOf(needle);
  if (first < 0) return {status:'stale'};
  if (text.indexOf(needle, first + 1) >= 0) return {status:'ambiguous'};
  let startLine = 1;
  for (let i = 0; i < first; i++) if (text[i] === '\n') startLine++;
  return {status:descriptor.startLine == null || startLine === descriptor.startLine ? 'unchanged' : 'shifted', startLine};
}

export function previewRefactorFile(ctx,open,file,descriptor) {
  if (!open?.run.refactor||open.workspace!==ctx.workspace||open.run.classification.protected.is||!['working','verified'].includes(open.run.state))return {status:'unavailable'};
  const protectedPaths=[...ctx.config.routing.protected.paths,...ctx.registry.addons.flatMap(a=>a.protected.paths)];
  if(isAbsolute(file)||protectedPaths.some(p=>mentionsPath(file,p)))return {status:'unavailable'};
  const input=readEvidenceFile(ctx.workspace,file);
  return input.ok?previewStalePatch(input.text,descriptor):{status:'unavailable'};
}

function observable(root, key, current) {
  let path = root;
  for (const part of key.split('/')) {
    path = join(path, part);
    const st = lstatSync(path, {throwIfNoEntry:false});
    if (st && (st.isSymbolicLink() || (st.isFile() && st.nlink !== 1))) return false;
    if (path === join(root,key) && st && !st.isFile()) return false;
  }
  if (Object.hasOwn(current,key)) return true;
  // Ignored new files would vanish from the next projection.
  return canTrackRefactorTarget(root,key);
}

export function refactorWrite(open, targets) {
  const {run, workspace} = open;
  try {
    const green = run.refactor.greenHash != null;
    const text = readFileSync(join(open.dir, green ? 'refactor-green.json' : 'tree-open.json'),'utf8');
    if (sha256(text).slice(0,16) !== (green ? run.refactor.greenHash : run.openTree)) throw Error();
    const base = JSON.parse(text), current = JSON.parse(listTree(workspace).text);
    if ([base,current].some(tree => !tree || typeof tree !== 'object' || Array.isArray(tree) || Object.values(tree).includes('unreadable'))) throw Error();
    const changed = new Set([...Object.keys(base), ...Object.keys(current)].filter(key => base[key] !== current[key] || Object.hasOwn(base,key) !== Object.hasOwn(current,key)));
    const count = changed.size, radius = run.refactor.radius ?? 2;
    if (!Number.isSafeInteger(radius) || radius < 1 || !targets.length) throw Error();
    for (const target of targets) {
      if (target.split(/[\\/]/).includes('..') || target.includes('\0')) return deny('target cannot be measured');
      const key = relative(workspace,resolve(workspace,target)).split(sep).join('/');
      if (!key || isAbsolute(key) || /(?:^|\/)(?:\.\.|\.git|\.lazyel)(?:\/|$)/i.test(key) || !observable(workspace,key,current)) return deny('target cannot be measured');
      changed.add(key);
    }
    return changed.size > radius && changed.size > count ? deny(`projected ${changed.size} files exceeds ${radius}; verify before extending the change`) : null;
  } catch { return deny('authenticated baseline or current tree unavailable'); }
}

// Raw syntax is restricted before considering argv: parser normalization must not turn a
// wrapper, substitution, redirection or chained edit into an apparently harmless reader.
export function refactorShell(line, commands, cli) {
  if (commands.length !== 1 || !/^[\w./ "':=,@+\-\u0080-\uFFFF]+$/u.test(line) || commands[0].redirs.length) return deny('use a direct file tool for edits');
  const words = commands[0].argv;
  if (cli && ['check','verify','finish','report','status','cancel','answer','resolve','brief','refactor','commit'].includes(cli)) return null;
  const first = line.trim().split(/\s/,1)[0];
  const readFlags = words.slice(1).every(word => !word.startsWith('-') || /^(?:--|-[A-Za-z0-9]+|--(?:hidden|files|line-number|fixed-strings|color=never|no-heading|count|recursive))$/.test(word));
  if (first === words[0] && readFlags && ['cat','wc','pwd','ls','head','tail','grep','stat','cmp','echo','rg'].includes(first)) return null;
  if (first === 'diff' && words[0] === first && words.slice(1).every(w => !w.startsWith('-') || /^-[uqr]+$/.test(w))) return null;
  if (first === 'git' && words[0] === first && /^(?:status|diff|log|show|ls-files)$/.test(words[1]) && words.slice(2).every(w => !w.startsWith('-') || /^(?:--(?:short|stat|cached|staged|oneline|name-only|name-status)|-s)$/.test(w))) return null;
  if (first === 'git' && words[0] === first && words[1] === 'commit' && (words.length === 2 || (words.length === 4 && words[2] === '-m'))) return null;
  return deny('opaque shell writes cannot be measured; use direct file tools');
}
