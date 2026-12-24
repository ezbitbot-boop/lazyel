import {evidenceReader} from './evidence-input.mjs';
import {previewStalePatch} from './refactor-guard.mjs';
import {sha256,UsageError} from './util.mjs';

// No writable file handle, rename or advisory lock: none implements portable CAS
// against another writer. A preview never authorizes a subsequent host edit.
export function editSnapshot(ctx, manifest) {
  const read = evidenceReader(ctx), source = read(manifest);
  if (!source) throw new UsageError('refactor preview: 스냅숏을 읽을 수 없다');
  let patch;
  try { patch = JSON.parse(source.text); } catch { throw new UsageError('refactor preview: JSON이어야 한다'); }
  const {file,readSha256,before,after} = patch ?? {};
  if (typeof file!=='string' || typeof readSha256!=='string' || !/^[0-9a-f]{64}$/.test(readSha256) ||
      typeof before!=='string' || !before || typeof after!=='string' || before.includes('\0') || after.includes('\0')) throw new UsageError('refactor preview: 잘못된 스냅숏이다');
  const current = read(file), currentSha256 = current ? sha256(current.text) : null;
  const receipt = {feature:'K06',fingerprint:sha256(source.text),file,readSha256,currentSha256,status:'unavailable',range:null,applied:false,proposedSha256:null};
  if (!current) return receipt;
  if (currentSha256 !== readSha256) return {...receipt,status:'stale'};
  // The read version is current here, so a missing whole-line block was never in it: not stale.
  // A block given with its last line's ending is the same whole lines; the match is on line text.
  const ending = before.length > 1 && before.endsWith('\n') ? 1 : 0;
  const lines = before.slice(0, before.length - ending);
  const match = previewStalePatch(current.text,{before:lines});
  if (match.status !== 'unchanged') return {...receipt,status:match.status==='stale' ? 'absent' : match.status};
  let start = 0;
  for (let n=1; n<match.startLine; n++) start = current.text.indexOf('\n',start)+1;
  // The file may end, or go on with \r, where the block says the line ends.
  if (!current.text.startsWith(before,start)) return {...receipt,status:'absent'};
  const range = {startLine:match.startLine,endLine:match.startLine+lines.split('\n').length-1};
  const proposedSha256 = sha256(current.text.slice(0,start)+after+current.text.slice(start+before.length));
  return {...receipt,status:'preview',range,proposedSha256};
}
