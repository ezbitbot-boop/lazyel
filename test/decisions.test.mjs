import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../fixtures/kit.mjs';

const DIR = join(ROOT, 'docs', 'decisions');
const LAYERS = ['아키텍처', '타입', '린트·CI', '행동 테스트', '문서'];
const FIELDS = ['실패 유형', '두 번', '대응 층', '대응', '잡는 시험'];

// A record that names a test which does not exist, or answers a repeat with prose alone, is not a
// structural answer. This keeps every record honest about what catches the failure now.
test('every two-strike record names its layer and a test that exists', () => {
  const files = readdirSync(DIR).filter((name) => name.endsWith('.md') && name !== 'README.md');
  assert.ok(files.length >= 1);
  for (const name of files) {
    const text = readFileSync(join(DIR, name), 'utf8');
    const field = (key) => new RegExp(`^${key}: (.+)$`, 'm').exec(text)?.[1]?.trim();
    for (const key of FIELDS) assert.ok(field(key), `${name}: ${key} 줄이 없다`);
    const layers = field('대응 층').split(', ');
    assert.ok(layers.every((layer) => LAYERS.includes(layer)), `${name}: 모르는 층 ${layers}`);
    assert.ok(layers.some((layer) => layer !== '문서'), `${name}: 문서만으로는 구조 대응이 아니다`);
    for (const ref of field('잡는 시험').split(';').map((part) => part.trim())) {
      const match = /^(test\/[\w.-]+\.test\.mjs) '(.+)'$/.exec(ref);
      assert.ok(match, `${name}: 잡는 시험의 꼴: ${ref}`);
      const source = readFileSync(join(ROOT, match[1]), 'utf8');
      assert.ok(source.includes(`test(\`${match[2]}\``) || source.includes(`test('${match[2].replace(/'/g, "\\'")}'`), `${name}: ${match[1]}에 '${match[2]}' 시험이 없다`);
    }
  }
});
