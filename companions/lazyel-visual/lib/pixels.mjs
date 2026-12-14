import { runtime } from './browser.mjs';
import { digest } from './input.mjs';

const fields = ['engine','scene','font','theme','scale','viewport'];
function capture(input, meta) {
  const record = JSON.parse(input(meta, '.json')), bytes = input(record.file, '.png');
  if (digest(bytes) !== record.sha256) throw Error('Capture digest mismatch');
  if (!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) || bytes.toString('ascii',12,16) !== 'IHDR') throw Error('Missing PNG header');
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!width || !height || width*height > 8_000_000 || bytes[24] !== 8 || ![2,6].includes(bytes[25])) throw Error('Requires a bounded 8-bit RGB/RGBA screenshot');
  return { record, bytes, width, height };
}
export function pixels({ input }, row) {
  const a = capture(input,row.reference), b = capture(input,row.actual);
  const state = (c,k) => c.record.state?.[k];
  const bad = fields.filter(k => {
    const v = state(a,k);
    if (v !== state(b,k)) return true;
    if (k === 'theme') return !['light','dark'].includes(v);
    if (k === 'scale') return !(Number.isFinite(v) && v > 0);
    return typeof v !== 'string' || !v.trim() || /^(unknown|unset|unfixed|auto|system|default)$/i.test(v.trim());
  });
  if (bad.length) return { status: 'incomparable', unfixed: bad };
  const PNG = runtime().png();
  const x = PNG.sync.read(a.bytes), y = PNG.sync.read(b.bytes);
  const sizes = [[x.width,x.height],[y.width,y.height]];
  if (x.width !== y.width || x.height !== y.height) return { status: 'size-differs', sizes };
  let changed = 0, first = null;
  for (let i=0; i<x.data.length; i+=4) {
    if (x.data.readUInt32BE(i) === y.data.readUInt32BE(i)) continue;
    if (!changed) first = [(i/4)%x.width, Math.floor(i/4/x.width)];
    changed++;
  }
  return { status: changed ? 'pixels-differ' : 'identical', sizes, changed, first };
}
