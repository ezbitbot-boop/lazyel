import test from 'node:test';
import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { csvParity, readEvidenceFile } from '../lib/guards/csv-parity.mjs';

const columns = { id: 'key', amount: 'value' };
const header = 'key,value\n';
const source = header + 'private-a,9007199254740993.01\nprivate-b,-0.02';

test('compares named columns and exact decimal values independent of ordering, including quoted records', () => {
  const left = '\ufeffkey,value,note\r\n"a,\n""b",+001.200,"x\r\ny"\r\nlast,-0,';
  const right = 'value,key\n0.00,last\n1.2,"a,\n""b"\n';
  const result = csvParity(left, right, columns);
  assert.equal(result.ok, true);
  assert.equal(result.rows, 2);
  assert.deepEqual(csvParity(left, right, columns), result);
  assert.equal(csvParity(header, header, columns).rows, 0);
  assert.equal(csvParity(header, header, columns).ok, true);
  assert.equal(csvParity('', '', columns).ok, false);
});

for (const [name, changed] of [
  ['same total but swapped mapping', 'private-b,9007199254740993.01\nprivate-a,-0.02'],
  ['sub-float-resolution amount change', 'private-a,9007199254740993.02\nprivate-b,-0.02'],
  ['same total but replaced final ID', 'private-a,9007199254740993.01\nprivate-c,-0.02'],
  ['missing final row', 'private-a,9007199254740993.01'],
]) test(name, () => {
  const result = csvParity(source, header + changed, columns);
  assert.equal(result.ok, false);
  assert.ok(result.reason);
  assert.doesNotMatch(JSON.stringify(result), /private-|9007199254740993/);
});

test('equally malformed tables are not parity', () => {
  for (const bad of ['key,key,value\na,a,3', 'key,other\na,3', header + 'a,3\na,3',
    header + ' ,4', header + ',4', header + 'a,', header + 'a,1e3', header + 'a,3,extra',
    header + 'a,"3"bad', header + 'a,"3', header + 'a"b,3', header + 'a,3\n\n']) {
    const result = csvParity(bad, bad, columns);
    assert.equal(result.ok, false, bad);
    assert.ok(result.reason);
  }
  assert.equal(csvParity(source, source, { id: 'key', amount: 'key' }).ok, false);
});

function workspace(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'csv-evidence-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('full and empty evidence have exact byte counts; missing evidence has unknown bounds', t => {
  const root = workspace(t);
  for (const text of ['', 'key,value\n마지막,7']) {
    writeFileSync(join(root, 'rows.csv'), text);
    const result = readEvidenceFile(root, './rows.csv');
    assert.equal(result.ok, true);
    assert.equal(result.text, text);
    assert.equal(result.totalBytes, Buffer.byteLength(text));
    assert.equal(result.readBytes, result.totalBytes);
    assert.equal(result.omittedBytes, 0);
  }
  const missing = readEvidenceFile(root, 'missing.csv');
  assert.equal(missing.ok, false);
  assert.equal(missing.readBytes, 0);
  assert.equal(missing.totalBytes, null);
  assert.equal(missing.omittedBytes, null);
});

test('a capped multibyte prefix is never full evidence and contains only complete characters', t => {
  const root = workspace(t);
  const body = '가'.repeat(400000) + 'last,9';
  // Shift the character boundaries so at least one cap lands inside a code point.
  for (const lead of ['', 'a', 'ab']) {
    const text = lead + body;
    writeFileSync(join(root, 'large.csv'), text);
    const result = readEvidenceFile(root, 'large.csv');
    assert.equal(result.ok, false);
    assert.ok(result.reason && result.omittedBytes > 0 && result.readBytes > 0);
    assert.ok(text.startsWith(result.text));
    assert.equal(result.readBytes, Buffer.byteLength(result.text));
    assert.equal(result.totalBytes, result.readBytes + result.omittedBytes);
    assert.equal(result.totalBytes, Buffer.byteLength(text));
  }
});

test('evidence refuses aliases, escape, sensitive names, nonregular and malformed inputs', t => {
  const root = workspace(t), outside = workspace(t);
  writeFileSync(join(outside, 'outside.csv'), 'outside');
  mkdirSync(join(root, 'secrets'));
  for (const path of ['ok.csv', '.env', 'secrets/data.csv', 'credentials.json', 'server.pem']) writeFileSync(join(root, path), 'secret');
  symlinkSync(join(root, 'ok.csv'), join(root, 'alias.csv'));
  symlinkSync(outside, join(root, 'alias-dir'));
  linkSync(join(outside, 'outside.csv'), join(root, 'hard.csv'));
  writeFileSync(join(root, 'bad.csv'), Buffer.from([0x61, 0xc3]));
  for (const path of ['alias.csv', 'alias-dir/outside.csv', 'hard.csv', 'secrets', '.', '.env', 'secrets/data.csv', 'credentials.json', 'server.pem', '../outside.csv', join(outside, 'outside.csv'), 'bad.csv']) {
    const result = readEvidenceFile(root, path);
    assert.equal(result.ok, false, path);
    assert.equal(result.text, '', path);
    assert.ok(result.reason);
  }
});
