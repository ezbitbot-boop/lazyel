import test from 'node:test';
import assert from 'node:assert/strict';
import { judgeEntries } from '../lib/evidence/judge.mjs';

const command = (text, operands = []) => ({ text, operands, grade: 'primary', tool: 'command' });
function receipt(items, text, verdict = 'review') {
  const entry = { line: 1, reason: 'date', verdict };
  judgeEntries({ text, entries: [entry], store: { items } });
  return entry;
}

test('separator listings join by file and physical line, including ranged reads and zero seconds', () => {
  const items = [
    { tool: 'read', grade: 'primary', path: 'chat/A.txt', first: 84, partial: true, text: '[민] [오후 11:58] LK-730' },
    command('chat/B.txt:84:[서] [오전 12:09] LK-731'),
    command('chat/A.txt:50:--- 2034년 3월 7일 ---\nchat/A.txt:85:--- 2034년 3월 8일 ---\nchat/B.txt:80:--- 2034년 3월 6일 ---'),
  ];
  const text = '`A.txt` `84`행 `2034-03-07 23:58:00` (`민`, `오후 11:58`, 날짜 구분선 `50`행)';
  assert.equal(receipt(items, text).check, 'row');
  assert.equal(receipt(items, text.replace('`84`', '`50`')).check, undefined);
  assert.equal(receipt(items, text.replace('`50`', '`84`')).check, undefined);
  assert.deepEqual(receipt(items, text, 'block').unseen, []);
  assert.equal(receipt(items, '`chat/B.txt:84` 2034년 3월 6일 오전 12:09 LK-731').check, 'row');
  for (const wrong of ['2034-03-07 23:58:01', '2034-03-07 11:58:00', '2034-03-08 23:58', '2034-03-06 23:58']) {
    assert.deepEqual(receipt(items, wrong).unseen, [wrong]);
  }
});

test('a file name, code or line number cannot borrow another row’s time', () => {
  const items = [
    command('5:--- 2032년 10월 21일 ---\n6:[민] [오후 12:10] LK-730 465000\n7:[서] [오후 2:14] LK-731 178000', ['chat/A.txt']),
  ];
  const text = '`chat/A.txt:6` 2032-10-21 12:10:00 LK-730 465000';
  assert.equal(receipt(items, text).check, 'row');
  assert.deepEqual(receipt(items, `${text} [fact src=E1 row=6 field=line has="[tag] hidden 987654"]`, 'block').unseen, []);
  assert.deepEqual(receipt(items, text.replace('chat/', 'other/')).unseen, ['other/A.txt:6']);
  for (const wrong of [text.replace(':6', ':7'), text.replace('12:10', '14:14'), text.replace('730', '731'), text.replace('465000', '178000')]) {
    const entry = receipt(items, wrong);
    assert.equal(entry.check, undefined);
    assert.deepEqual(entry.unseen, []);
  }
});

test('invalid, missing and unrelated calendar evidence never supplies the day', () => {
  const items = [
    command('a/log.txt:2:--- 2034년 2월 28일 ---\nb/log.txt:3:[민] [오후 11:58]'),
    command('a/log.txt:4:--- 2034년 2월 29일 ---\na/log.txt:5:[서] [오후 11:58]'),
    { tool: 'read', grade: 'primary', path: 'b/log.txt', text: '--- 2034년 2월 28일 ---', partial: true },
    { ...command('b/log.txt:1:--- 2034년 2월 28일 ---'), grade: 'processed' },
  ];
  for (const wrong of ['2034-02-28 23:58', '2034-02-29 23:58', '2034-03-01 23:58']) {
    assert.deepEqual(receipt(items, wrong).unseen, [wrong]);
  }
});

test('zoned evidence supports the same instant and KST rollover, not a different offset or second', () => {
  const items = [command('log.jsonl:110:CY-108 2034-02-20T15:06:17Z\nCY-109 2034-02-20T11:06:18-0400')];
  for (const stamp of ['2034-02-21 00:06:17', '2034-02-21 00:06 KST', '2034-02-21T00:06:17+09:00', '2034-02-20T15:06:17Z']) {
    assert.equal(receipt(items, `\`log.jsonl:110\` CY-108 \`${stamp}\``).check, 'row', stamp);
  }
  assert.equal(receipt(items, 'CY-109 2034-02-21 00:06:18').check, 'row');
  assert.equal(receipt(items, 'CY-108 2034-02-21 00:06:18').check, undefined);
  for (const stamp of ['2034-02-21T00:06:17+08:00', '2034-02-21 00:06:00', '2034-02-20 00:06:17', '04:00']) {
    assert.deepEqual(receipt(items, stamp).unseen, [stamp]);
  }
  assert.deepEqual(receipt([command('2034-02-20 15:06:17')], '2034-02-21 00:06:17').unseen, ['2034-02-21 00:06:17']);
});

test('a quoted EXIF stamp is one literal, not a second clock taken from its month and day', () => {
  const items = [command('Modify Date : 2026:10:14 09:12:33')];
  assert.equal(receipt(items, '수정 시각 "2026:10:14 09:12:33"').check, 'quiet');
  assert.equal(receipt(items, '수정 시각 "2026:10:14 09:12:34"').check, undefined);
});
