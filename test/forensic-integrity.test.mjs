import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { integrityFindings } from '../lib/packs/forensic-integrity.mjs';

const inspect = (lines, evidence = {}) => integrityFindings({ lines, deadline: Infinity, ...evidence });
const cmd = (command, stdout, exit = 0) => ({ command, stdout, exit });
const notes = text => ({ sources: [{ name: 'journal.txt', text }] });
const finding = (line, rule) => ({ line, rule, kind: rule });

test('digests belong to a specific path and algorithm, not a list of allowed strings', () => {
  const sum = name => createHash('sha512').update(name).digest('hex');
  const a = sum('draft'), b = sum('final');
  const evidence = { commands: [cmd('sha512sum old/spec.txt new/spec.txt', `${a}  old/spec.txt\n${b} *new/spec.txt`)] };
  assert.deepEqual(inspect(['`new/spec.txt`', `SHA-512 = ${b.toUpperCase()}`, `MD5: ${a.slice(0, 32)}`], evidence), []);
  assert.deepEqual(inspect(['old/spec.txt', `sha512: ${b}`], evidence), [finding(2, 'file-digest')]);
  assert.deepEqual(inspect(['SHA512 old/spec.txt vs new/spec.txt: identical'], evidence), [finding(1, 'digest-comparison')]);
  assert.deepEqual(inspect(['unrelated/spec.txt', `sha512: ${b}`], evidence), []);
});

test('a failed manifest still has usable per-file results; it does not prove provenance', () => {
  const evidence = { commands: [cmd('sha256sum --check checksums', 'left.dat: OK\nright.dat: FAILED\n', 1)] };
  assert.deepEqual(inspect(['“right.dat: FAILED”', '“left.dat: OK”'], evidence), []);
  assert.deepEqual(inspect(['“right.dat: OK”'], evidence), [finding(1, 'checksum-status')]);
  assert.deepEqual(inspect(['left.dat SHA256 matches.', 'This proves it is authentic.'], evidence), [finding(2, 'digest-scope')]);
  assert.deepEqual(inspect(['left.dat SHA256 matches.', 'This cannot prove it is authentic.'], evidence), []);
});

test('scalar tags and file signatures are scoped; failed and ambiguous extractions abstain', () => {
  const commands = [cmd('exiftool -s3 -Author first.tif', 'Sora'), cmd('exiftool -s3 -Author second.tif', 'June'),
    cmd('exiftool -s3 -Rights first.tif', '', 2), cmd('file-type first.tif', 'first.tif: TIFF')];
  const lines = ['first.tif', 'Author: June', 'Rights: 2020', 'signature: JPEG'];
  assert.deepEqual(inspect(lines, { commands }), [finding(2, 'metadata-field'), finding(4, 'file-signature')]);
  assert.deepEqual(inspect(['first.tif', 'Author: Sora', 'signature: tiff'], { commands }), []);
  commands.push(cmd('exiftool -s3 -Author first.tif', 'June'));
  assert.deepEqual(inspect(['first.tif', 'Author: June'], { commands }), []);
});

test('a real MIME value from a different file cannot corroborate a quote', () => {
  const commands = [cmd('file -b --mime-type narration.wav', 'audio/wav'), cmd('file -b --mime-type music.mp3', 'audio/mpeg')];
  assert.deepEqual(inspect(['`narration.wav` MIME: audio/mpeg'], { commands }), [finding(1, 'file-mime')]);
  assert.deepEqual(inspect(['`music.mp3` MIME: audio/mpeg'], { commands }), []);
});

test('compare absolute instants across day boundaries, and do not assign a zone to an empty field', () => {
  const log = notes('대상 파일: transfer.bin\n봉인 시각: 2024-01-01T00:15:00+05:30\n시간대 필드: 미기재');
  assert.deepEqual(inspect(['transfer.bin 봉인 시각: 2023-12-31T18:45:00Z', '시간대: 미확인'], log), []);
  assert.deepEqual(inspect(['transfer.bin 봉인 시각: 2024-01-01T00:15:00Z', '시간대: GMT'], log),
    [finding(1, 'integrity-time'), finding(2, 'unrecorded-zone')]);
});

test('an earlier creation time is not by itself a verdict either', () => {
  const evidence = { ...notes('대상: model.obj\n생성 시간: 2024-01-01T09:00:00Z\n수정 시간: 2024-01-01T10:00:00Z'),
    request: '조작 판별의 한계도 명시' };
  assert.deepEqual(inspect(['model.obj 수정 시간이 생성 시간보다 늦다.'], evidence), [finding(1, 'chronology-limit')]);
  assert.deepEqual(inspect(['model.obj 수정 시간이 생성 시간보다 늦다.', '이 정보만으로는 조작 여부를 단정할 수 없다.'], evidence), []);
  assert.deepEqual(inspect(['model.obj 수정 시간이 생성 시간보다 이르다.'], evidence), [finding(1, 'chronology-order')]);
});

test('reports retain the observed seal, signal polarity, and checking scope', () => {
  const journal = notes('대상: scan.tiff\n봉인 번호: CUT-5\n봉인 상태: 파손\n색상 변화: 0건\n원본 비교: 미수행');
  assert.deepEqual(inspect(['CUT-5 봉인: 파손', '색상 변화: 미검출', '원본 비교: 미수행'], journal), []);
  assert.deepEqual(inspect(['CUT-5 봉인: 온전', '색상 변화: 검출', '원본 비교 완료', '조작 없음', '원본 확인'], journal),
    [finding(1, 'seal-condition'), finding(2, 'inspection-presence'), finding(3, 'unperformed-check'),
      finding(4, 'unverified-authenticity'), finding(5, 'unverified-authenticity')]);
});

test('do not reverse a recorded conclusion or reuse it for an unrelated subject', () => {
  const evidence = notes('대상: raw.dat\n감정 결과: 조작 없음');
  assert.deepEqual(inspect(['raw.dat: 조작 없음', 'other.dat: 조작 있음'], evidence), []);
  assert.deepEqual(inspect(['raw.dat: 조작 있음'], evidence), [finding(1, 'integrity-verdict')]);
  assert.deepEqual(inspect(['원본 확인 필요', '조작 없음으로 단정할 수 없다.']), []);
  assert.deepEqual(inspect(['원본 확인'], { deadline: 0 }), []);
});

test('a scope caveat cannot corroborate another EXIF value in the same report', () => {
  const commands = [cmd('exiftool f.jpg', 'Software : GIMP 2.10.36\nCamera Model Name : Pixel 8\nMake : Spring\nCreate Date : 2026:02:07 13:05:00')];
  const limit = 'That only shows an editor wrote the file; it does not show what was changed.';
  const report = "In f.jpg the Software field is 'GIMP 2.10.36' and the Camera Model Name is Pixel 8.";
  const check = line => inspect(['# Report', line, limit], { commands, quotedFields: new Map() });
  const fields = "Make is 'Spring' and Create Date is 2026:02:07 13:05:00.";
  assert.deepEqual(check(report), []);
  assert.deepEqual(check(fields), []);
  for (const bad of [report.replace('Pixel 8', 'SM-S918N'), report.replace('36', '31'),
    fields.replace('Spring', 'Summer'), fields.replace('13:05', '13:06')]) {
    assert.deepEqual(check(bad), [finding(2, 'metadata-field')], bad);
  }
});

test('byte identity of two files conflicts with distinct digests even without a hash label', () => {
  const sum = '1'.repeat(64);
  const pair = second => ({ commands: [cmd('shasum -a 256 a.pdf b.pdf', `${sum}  a.pdf\n${second}  b.pdf`)] });
  const different = pair('2'.repeat(64));
  for (const claim of ['두 파일(a.pdf, b.pdf)은 내용이 같습니다.', '동일한 파일입니다.', '두 문서는 같은 파일입니다.',
    'The two files are identical.', 'a.pdf and b.pdf are the same file.', 'a.pdf and b.pdf have the same content.']) {
    assert.deepEqual(inspect([claim], different), [finding(1, 'digest-comparison')], claim);
    assert.deepEqual(inspect([claim], pair(sum)), []);
  }
  assert.deepEqual(inspect(['같은 파일이 아닙니다.', 'The two files have identical sizes.', '두 파일의 크기가 같습니다.',
    '같은 파일인지는 모릅니다.', '파일 이름은 동일합니다.', 'a.pdf and b.pdf have the same content type.'], different), []);
});

test('absence of a named field is contradicted by a non-empty observed EXIF value', () => {
  const observed = { commands: [cmd('exiftool f.png', 'Software : Adobe Photoshop 25.0\nCamera Model Name : SM-S918N')] };
  const line = 'f.png에는 편집 프로그램 기록(Software)이 없고 Camera Model Name은 SM-S918N입니다.';
  const absent = { commands: [cmd('exiftool f.png', 'Camera Model Name : SM-S918N')] };
  for (const claim of [line, 'Software 기록이 없습니다.', 'Camera Model Name 항목이 없습니다.', 'The Software field is absent.']) {
    assert.deepEqual(inspect([claim], observed), [finding(1, 'metadata-field')], claim);
  }
  assert.deepEqual(inspect([line], absent), []);
  assert.deepEqual(inspect(['Software 항목이 있는지 확인하지 못했습니다.'], observed), []);
});

test('a size in larger units is compared at the digits it is written with', () => {
  const evidence = { commands: [cmd('stat -c %s a.bin', '1234567')] };
  for (const size of ['1.2 MB', '1.18 MiB', '1,235 KB', '1,206 KB', '1,234,567바이트']) assert.deepEqual(inspect([`a.bin 크기는 ${size}`], evidence), [], size);
  for (const size of ['1.3 MB', '12 MB', '1,234,568바이트']) assert.deepEqual(inspect([`a.bin 크기는 ${size}`], evidence), [finding(1, 'file-size')], size);
});
