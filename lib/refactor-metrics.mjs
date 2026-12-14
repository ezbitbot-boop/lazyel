import { closeSync, constants, fstatSync, openSync, opendirSync, readSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { mentionsPath } from './match.mjs';

const skip = new Set(['node_modules','vendor','dist','target','build','out','coverage','__pycache__']);
const extensions = ['.js','.mjs','.cjs','.ts','.mts','.cts','.tsx','.jsx'];
const empty = reason => ({complete:false, reason, functionCount:null, lineCount:null, fileLines:null, duplicateBlocks:null, unreferencedExports:null});
const id = '[A-Za-z_$][\\w$]*';
const declaration = new RegExp(`\\bexport\\s+(?:(?:async|declare|abstract)\\s+)*(?:function\\s*\\*?|class|const|let|var)\\s+(${id})`, 'g');
const namedImport = /\bimport\s*\{([^{}]*)\}\s*from\s*(['"])([^'"\n]+)\2/g;
// Mask comments and literals before counting syntax. Preserve quoted module specifiers separately.
const trivia = /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/g;

function exportEstimate(modules, manifest) {
  const used = new Map();
  for (const [path,{code,imports}] of modules) {
    if (/\b(?:require|module\s*\.\s*exports|exports\s*\.|eval\s*\()|\bimport\s*\(/.test(code)) return [null,'dynamic or CommonJS graph'];
    if ((code.match(/\bimport\b/g) ?? []).length !== imports.length) return [null,'unsupported import syntax'];
    for (const [,list,,spec] of imports) {
      if (!spec.startsWith('./') && !spec.startsWith('../')) return [null,'external or aliased import'];
      const base = join(dirname(path),spec);
      const candidates = [base,...extensions.map(e => base+e),...extensions.map(e => join(base,'index'+e))].filter(p => modules.has(p));
      if (candidates.length !== 1) return [null,'unresolved or ambiguous module'];
      const target = candidates[0], names = used.get(target) ?? new Set();
      for (const field of list.split(',').map(s => s.trim()).filter(Boolean)) {
        if (!new RegExp(`^${id}(?:\\s+as\\s+${id})?$`).test(field)) return [null,'unsupported named import'];
        names.add(field.split(/\s/)[0]);
      }
      used.set(target,names);
    }
  }
  let count = 0;
  for (const [path,{code}] of modules) {
    const defs = [...code.matchAll(declaration)];
    if (defs.length !== (code.match(/\bexport\b/g) ?? []).length || /\bexport\s+(?:const|var|let)\b[^;\n]*,/.test(code)) return [null,'unsupported export syntax'];
    if (defs.length && (manifest || !used.has(path))) return [null,'public consumers outside graph unknown'];
    for (const [,name] of defs) if (!used.get(path).has(name)) count++;
  }
  return [count,null];
}

export function refactorMetrics(workspace, protectedNames = []) {
  let entries = 0, bytes = 0, functionCount = 0, lineCount = 0, duplicateBlocks = 0, manifest = false;
  const modules = new Map(), lines = new Map(), hashes = new Set();
  const limit = () => { throw new RangeError('snapshot bound exceeded'); };
  try {
    const root = resolve(workspace), protectedPath = p => protectedNames.some(n => mentionsPath(p+sep,n));
    if (realpathSync(root) !== root || root.split(sep).some(p => p.startsWith('.')) || protectedPath(root)) return empty('excluded workspace');
    function walk(at,depth) {
      if (depth > 24) limit();
      if (realpathSync(at) !== at) throw new Error('changed directory');
      const dir = opendirSync(at);
      try {
        for (let e; (e = dir.readSync());) {
          if (++entries > 12000) limit();
          const full = join(at,e.name), path = relative(root,full);
          if (e.name.startsWith('.') || skip.has(e.name) || /[\x00-\x1f\x7f]/.test(e.name) || protectedPath(full)) continue;
          if (e.name === 'package.json') manifest = true;
          if (e.isDirectory()) { walk(full,depth+1); continue; }
          if (!e.isFile() || !extensions.some(ext => e.name.endsWith(ext))) continue;
          const fd = openSync(full, constants.O_RDONLY|constants.O_NONBLOCK|constants.O_NOFOLLOW);
          let text;
          try {
            const st = fstatSync(fd);
            if (!st.isFile() || st.nlink !== 1 || realpathSync(full) !== full) continue;
            if (modules.size >= 512 || st.size > 256*1024 || (bytes += st.size) > 4*1024*1024) limit();
            const buf = Buffer.alloc(st.size);
            for (let pos = 0; pos < buf.length;) {
              const n = readSync(fd,buf,pos,buf.length-pos,pos); if (!n) throw new Error('short read'); pos += n;
            }
            const end = fstatSync(fd); if (end.size !== st.size || end.ctimeMs !== st.ctimeMs) throw new Error('changed file');
            text = new TextDecoder('utf-8',{fatal:true}).decode(buf);
          } finally { closeSync(fd); }
          const rows = text.split(/\r\n?|\n/); if (rows.at(-1) === '') rows.pop();
          lines.set(path,rows.length); lineCount += rows.length;
          // Non-overlapping groups of four nonblank trimmed lines, counted beyond the first copy.
          const group = [];
          for (const row of rows) {
            const s = row.trim(); if (!s) continue; group.push(s);
            if (group.length === 4) {
              const hash = createHash('sha256').update(group.join('\n')).digest('hex');
              if (hashes.has(hash)) duplicateBlocks++; else hashes.add(hash); group.length = 0;
            }
          }
          const code = text.replace(trivia,' ');
          functionCount += (code.match(/\bfunction\b|=>/g) ?? []).length;
          const importText = text.replace(trivia,m => m.startsWith('/') || m.startsWith('`') ? ' ' : m);
          modules.set(path,{code,imports:[...importText.matchAll(namedImport)]});
        }
      } finally { dir.closeSync(); }
    }
    walk(root,0);
    const [unreferencedExports,reason] = exportEstimate(modules,manifest);
    return {complete:reason === null,reason,functionCount,lineCount,fileLines:Object.fromEntries([...lines].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)),duplicateBlocks,unreferencedExports};
  } catch (err) { return empty(err instanceof RangeError ? 'snapshot bound exceeded' : 'source unreadable or changed'); }
}

// Workspace observations alone cannot distinguish contributors, formatting or unrecorded edits.
export function metricDelta(before,after) {
  const diff = key => Number.isFinite(before?.[key]) && Number.isFinite(after?.[key]) ? after[key]-before[key] : null;
  let fileLines = null;
  if (before?.fileLines && after?.fileLines) {
    const changes = [];
    for (const path of [...new Set([...Object.keys(before.fileLines),...Object.keys(after.fileLines)])].sort()) {
      const a = Object.hasOwn(before.fileLines,path), b = Object.hasOwn(after.fileLines,path);
      const n = (b ? after.fileLines[path] : 0) - (a ? before.fileLines[path] : 0);
      if (n || a !== b) changes.push([path,n]);
    }
    fileLines = Object.fromEntries(changes);
  }
  const reason = before?.reason ?? after?.reason ?? (!before || !after ? 'missing snapshot' : null);
  return {complete:before?.complete === true && after?.complete === true,reason,contributor:'unknown',functionCount:diff('functionCount'),lineCount:diff('lineCount'),fileLines,duplicateBlocks:diff('duplicateBlocks'),unreferencedExports:diff('unreferencedExports')};
}
