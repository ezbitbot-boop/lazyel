// README.md and docs/guide.md (Korean) are the sources; the English, Japanese and Chinese copies are translations.
// This keeps them in step by structure only, never by wording: the same section headings and the
// same `lazyel` command lines inside code blocks.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import test from 'node:test';
import { ROOT } from '../fixtures/kit.mjs';

const FILES = ['README.md', 'README.en.md', 'README.ja.md', 'README.zh-CN.md'];
const GUIDES = ['docs/guide.md', 'docs/guide.en.md', 'docs/guide.ja.md', 'docs/guide.zh-CN.md'];
const read = (file) => readFileSync(join(ROOT, file), 'utf8');
const headings = (text, level) => text.split('\n').filter((line) => line.startsWith(`${'#'.repeat(level)} `)).length;
function commands(text) {
  const out = [];
  let fenced = false;
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    else if (fenced && /\blazyel\b/.test(line)) out.push(line);
  }
  return out;
}

test('every language of the README and the guide links to the others at the top', () => {
  for (const files of [FILES, GUIDES]) for (const file of files) {
    const top = read(file).split('\n').slice(0, 6).join('\n');
    for (const other of files.filter((name) => name !== file)) assert.ok(top.includes(`](${basename(other)})`), `${file} → ${other}`);
  }
});

test('translations name the version and README commit they follow', () => {
  for (const file of FILES.slice(1)) {
    const top = read(file).split('\n').slice(0, 8).join('\n');
    assert.match(top, /0\.\d+\.\d+/, file);
    assert.match(top, /\b[0-9a-f]{7,40}\b/, file);
  }
});

test('translations keep the Korean structure: headings and lazyel command lines', () => {
  for (const [original, ...translations] of [FILES, GUIDES]) for (const file of translations) {
    const source = read(original), text = read(file);
    assert.equal(headings(text, 2), headings(source, 2), `${file}: ## headings`);
    assert.equal(headings(text, 3), headings(source, 3), `${file}: ### headings`);
    assert.deepEqual(commands(text), commands(source), `${file}: lazyel lines in code blocks`);
  }
});

test('a link a translation marks as Korean leads to a document written in Korean', () => {
  const marked = /\]\(([^)\s#]+)(?:#[^)]*)?\)[)）]?\s*[,，、（(]\s*(?:Korean|韓国語|韩语)/g;
  for (const file of [...FILES, ...GUIDES].filter((name) => !['README.md', 'docs/guide.md'].includes(name))) {
    for (const [, target] of read(file).matchAll(marked)) {
      const title = read(join(file, '..', target)).split('\n').find((line) => line.startsWith('# ')) ?? '';
      assert.match(title, /[가-힣]/, `${file} → ${target}`);
    }
  }
});
