// A pre-read hook can witness a document, not that the host displayed it. Keep only the
// path and fingerprints, and credit only the version that existed when this run opened.
import { appendFileSync, existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, resolve, sep } from 'node:path';
import { extractFigures } from './figures.mjs';
import { redactSecrets } from './redact.mjs';
import { sha256 } from '../util.mjs';

const MAX_BYTES = 200 * 1024;
const receiptFile = dir => join(dir, 'source-reads.jsonl');
const figureId = text => sha256(text.replace(/\s/g, ''));
export const sourceDocument = file => !file.split('/').some(part => part.startsWith('.'))
  && /\.(md|txt|rst|adoc|csv|tsv|json|ya?ml)$/i.test(file);

export function witnessSource(open, cwd, path, start = 1, end = Number.MAX_SAFE_INTEGER, byteOffset = 0) {
  if (typeof path !== 'string' || cwd !== open.workspace || !Number.isSafeInteger(start) || start < 1 || !Number.isSafeInteger(end) || end < start) return;
  const full = resolve(cwd, path);
  const file = relative(cwd, full).split(sep).join('/');
  if (!full.startsWith(cwd + sep) || !sourceDocument(file)) return;
  try {
    const st = lstatSync(full);
    if (!st.isFile() || st.size > MAX_BYTES || realpathSync.native(full) !== full) return;
    const receipt = receiptFile(open.dir);
    if (existsSync(receipt) && statSync(receipt).size >= MAX_BYTES) return;
    const cached = open.run.sourceTree;
    const listing = readFileSync(join(open.dir, cached ? 'source-tree.json' : 'tree-open.json'), 'utf8');
    if (sha256(listing).slice(0, 16) !== (cached ?? open.run.openTree)) return;
    const opening = JSON.parse(listing)[file];
    if (!opening || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(opening)) return;
    const raw = readFileSync(full);
    if (!Number.isSafeInteger(byteOffset) || byteOffset < 0 || byteOffset >= raw.length) return;
    if (byteOffset) {
      let line = 1;
      for (let i = 0; i < byteOffset; i++) if (raw[i] === 10) line++;
      // Do not credit a figure on a line only partly visible to the caller.
      start = Math.max(start, raw[byteOffset - 1] === 10 ? line : line + 1);
    }
    const hash = createHash(opening.length === 40 ? 'sha1' : 'sha256').update(`blob ${raw.length}\0`).update(raw).digest('hex');
    if (hash !== opening) return;
    const source = raw.toString('utf8');
    if (source.includes('PRIVATE KEY-----')) return;
    const text = redactSecrets(source.split(/\r?\n/).slice(start - 1, end).join('\n')).text;
    const figures = [...new Set(extractFigures(text).map(f => figureId(f.text)))];
    if (figures.length && figures.length <= 512) appendFileSync(receipt, JSON.stringify({ file, figures }) + '\n');
  } catch { /* Missing or unreadable evidence is not a match. */ }
}

export function sourceFigureIndex(dir) {
  const index = new Map();
  try {
    for (const line of readFileSync(receiptFile(dir), 'utf8').trimEnd().split('\n')) {
      const { file, figures } = JSON.parse(line);
      for (const id of figures) if (!index.has(id)) index.set(id, file);
    }
  } catch { /* Old runs have no source receipts. */ }
  return text => index.get(figureId(text));
}
