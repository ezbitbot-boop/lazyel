// Adversarial review 1219: A12 (filekind sniffing) and A13 (blank trailing CSV records).

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { classifyFile } from '../lib/filekind.mjs';
import { compileProof, proofTargets } from '../lib/value-contract/proof.mjs';

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'lz-a12-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return (name, bytes) => {
    writeFileSync(join(dir, name), bytes);
    return classifyFile(join(dir, name));
  };
}

const utf16le = (text) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
const utf16be = (text) => Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, 'utf16le').swap16()]);

test('A12: UTF-16 text with a BOM is text, not MP3 and not disguised (F4)', (t) => {
  const put = folder(t);
  const events = put('events.csv', utf16le('time,user,action\r\n2026-12-01 10:00,kim,login\r\n2026-12-01 10:05,lee,logout\r\n'));
  assert.deepEqual([events.magic, events.fileKind, events.disguised], ['text', 'data', false]);
  const notes = put('notes.txt', utf16le('회의 메모\r\n'));
  assert.deepEqual([notes.magic, notes.fileKind, notes.disguised], ['text', 'document', false]);
  assert.equal(put('be.txt', utf16be('hello there\n')).magic, 'text');
  // A real MPEG frame header still reads as MP3.
  assert.equal(put('a.mp3', Buffer.from([0xff, 0xfb, 0x90, 0x64, 0, 0, 0, 0])).fileKind, 'audio');
});

test('A12: ASF, MPEG-PS/TS and FLV are media; unknown headers fall back to the extension; CP949 is text (F5)', (t) => {
  const put = folder(t);
  const asf = Buffer.from('3026b2758e66cf11a6d900aa0062ce6c', 'hex');
  assert.deepEqual([put('call.wma', asf).fileKind, put('call.wma', asf).disguised], ['audio', false]);
  assert.equal(put('cctv.wmv', asf).fileKind, 'video');
  assert.equal(put('cam.mpg', Buffer.from('000001ba4400040004010189c3f80909', 'hex')).fileKind, 'video');
  assert.equal(put('clip.flv', Buffer.from('464c5601050000000903030303030303', 'hex')).fileKind, 'video');
  const ts = Buffer.alloc(564, 0xff);
  for (const at of [0, 188, 376]) ts[at] = 0x47;
  const rec = put('rec.ts', ts);
  assert.deepEqual([rec.fileKind, rec.disguised], ['video', false]);
  // Nothing sniffed, not text: the extension decides.
  assert.equal(put('odd.m4b', Buffer.from([0x00, 0x13, 0x37, 0x00, 0x99])).fileKind, 'audio');
  const cp949 = (text) => new Uint8Array([...text].flatMap((ch) => [...new TextEncoder().encode(ch)].length === 1 ? [ch.charCodeAt(0)] : cp949Table[ch]));
  const cp949Table = { 접: [0xc1, 0xa2], 속: [0xbc, 0xd3], 기: [0xb1, 0xe2], 록: [0xb7, 0xcf], 회: [0xc8, 0xb8], 의: [0xc0, 0xc7] };
  assert.equal(new TextDecoder('euc-kr').decode(cp949('접속기록')), '접속기록', 'table sanity');
  const csv = put('접속기록.csv', cp949('접속,기록,회의\r\n1,2,3\r\n4,5,6\r\n'));
  assert.deepEqual([csv.magic, csv.fileKind], ['text', 'data']);
  assert.deepEqual([put('회의록.txt', cp949('회의 기록\r\n')).fileKind], ['document']);
});

const run = (csv, expr) => {
  const spec = { proof: { 'o.json': { '/v': expr } }, outputs: ['o.json'], sources: { 's.csv': 'x' } };
  return proofTargets(compileProof(spec), { 's.csv': Buffer.from(csv) }).get('o.json').get('/v').value;
};

test('A13: blank trailing CSV records are skipped; a short row names its line (F6)', () => {
  assert.equal(run('a,b\n1,2\n\n', ['cell', 's.csv', 2, 'a']), '1');
  assert.equal(run('a,b\r\n1,2\r\n\r\n\r\n', ['cell', 's.csv', 2, 'b']), '2');
  assert.throws(() => run('a,b\n1,2\n3\n', ['cell', 's.csv', 2, 'a']), /원본 CSV 행 폭 오류 \(s\.csv 줄 3\)/);
  assert.throws(() => run('a,b\n1,2\n\n3,4\n', ['cell', 's.csv', 2, 'a']), /원본 CSV 행 폭 오류 \(s\.csv 줄 3\)/);
});
