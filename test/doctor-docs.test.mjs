import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkDocs } from '../lib/doctor-docs.mjs';

function copy(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'lazyel-docs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

const levels = (root) => {
  const out = {};
  checkDocs(root, (level, id, message) => { out[id] = [level, message]; });
  return out;
};

test('broken links, missing skill paths, an unquoted colon description and a stray version are caught', (t) => {
  const root = copy(t, {
    'package.json': '{"version": "0.2.0"}',
    'README.md': '# Lazyel 0.1.0\n\n[계약](contract/README.md), [없는 글](docs/gone.md), [웹](https://example.com), [앞](#top)\n\n```\n[코드 속](nowhere.md)\n```\n',
    'contract/README.md': '# c\n',
    'CHANGELOG.md': '## Unreleased\n\n## 0.2.0 — 2026-12-10\n',
    'skills/lz/SKILL.md': '---\nname: lz\ndescription: Runs a task: one worker\n---\n\nSee `lib/run.mjs` and `.lazyel/verify.md`.\n',
  });
  const got = levels(root);
  assert.deepEqual(got['docs.links'][0], 'WARN');
  assert.match(got['docs.links'][1], /README\.md → docs\/gone\.md$/);
  assert.deepEqual(got['skills.refs'], ['FAIL', '스킬·규칙이 적은 저장소 경로가 없다: skills/lz/SKILL.md: lib/run.mjs']);
  assert.equal(got['skills.description'][0], 'FAIL');
  assert.deepEqual(got['version.places'], ['FAIL', 'package.json 0.2.0과 다른 버전 표기: README.md: Lazyel 0.1.0']);
});

test('a CRLF skill with an unquoted colon in its description fails doctor', (t) => {
  const root = copy(t, {
    'skills/sample/SKILL.md': '---\r\nname: sample\r\ndescription: Sample: one task\r\n---\r\n',
  });
  assert.equal(levels(root)['skills.description'][0], 'FAIL');
});

test('a colon in a YAML comment does not invalidate a skill description', (t) => {
  const root = copy(t, {
    'skills/good/SKILL.md': '---\ndescription: Summarize notes # owner: docs team\n---\n',
    'skills/bad/SKILL.md': '---\ndescription: Summarize: notes # owner: docs team\n---\n',
  });
  const [level, message] = levels(root)['skills.description'];
  assert.equal(level, 'FAIL');
  assert.match(message, /skills\/bad\/SKILL\.md/);
  assert.doesNotMatch(message, /skills\/good\/SKILL\.md/);
});

test('a description YAML reads as a comment, whole or in part, fails doctor', (t) => {
  for (const description of ['#ops: triage', '# ops triage', 'Fix issue #12: triage the queue', 'Fix issue #12']) {
    const root = copy(t, { 'skills/s/SKILL.md': `---\nname: s\ndescription: ${description}\nmodel: any\n---\n` });
    assert.equal(levels(root)['skills.description'][0], 'FAIL', description);
  }
  for (const description of ['Works on C# and F#', '"Fix issue #12: triage"', 'Summarize notes # owner: docs', '# owner: docs\n  Summarize notes', '# owner: docs\r\n  Summarize notes', '>-\n  Fix issue #12: triage']) {
    const root = copy(t, { 'skills/s/SKILL.md': `---\nname: s\ndescription: ${description}\n---\n` });
    assert.equal(levels(root)['skills.description'][0], 'PASS', description);
  }
});

test('doctor resolves a local link as a URL before looking for its file', (t) => {
  const root = copy(t, {
    'README.md': '[guide](docs/C%23.md?view=plain#intro) [missing](docs/missing.md?view=plain)',
    'docs/C#.md': '# Intro',
  });
  assert.deepEqual(levels(root)['docs.links'], [
    'WARN', '가리키는 파일이 없는 상대 링크: README.md → docs/missing.md?view=plain',
  ]);
});

test('doctor checks angle-bracket link destinations including spaces', (t) => {
  const root = copy(t, {
    'README.md': '[guide](<docs/guide.md>) [notes](<docs/my notes.md#intro> "Notes") [missing](<docs/no notes.md>)',
    'docs/guide.md': '# Guide',
    'docs/my notes.md': '# Intro',
  });
  assert.deepEqual(levels(root)['docs.links'], ['WARN', '가리키는 파일이 없는 상대 링크: README.md → docs/no notes.md']);
});

test('a link written with a backslash is broken even where the slashed file exists', (t) => {
  const root = copy(t, { 'README.md': '[a](docs\\a.md) [b](docs/a.md)', 'docs/a.md': 'x' });
  assert.deepEqual(levels(root)['docs.links'], ['WARN', '가리키는 파일이 없는 상대 링크: README.md → docs\\a.md']);
});

test('a clean copy passes all four', (t) => {
  const root = copy(t, {
    'package.json': '{"version": "0.1.0"}',
    'README.md': '# Lazyel 0.1.0\n\n[계약](contract/README.md#top)\n',
    'contract/README.md': '# c\n',
    'CHANGELOG.md': '## 0.2.0 (unreleased)\n\n## 0.1.0 — 2026-12-06\n',
    'lib/run.mjs': '',
    'skills/lz/SKILL.md': '---\nname: lz\ndescription: >-\n  Runs a task: one worker\n---\n\nSee `lib/run.mjs`.\n',
  });
  assert.deepEqual(Object.values(levels(root)).map(([level]) => level), ['PASS', 'PASS', 'PASS', 'PASS']);
});

// A link with a percent sign that is not an escape (`gu%zzide.md`) cannot be decoded. The first cut
// let that error out of the doctor, so one typo in a document stopped every other check.
test('a link that cannot be decoded is reported as a broken link, and the doctor goes on', (t) => {
  const root = copy(t, {
    'package.json': '{"version":"0.1.0"}',
    'README.md': 'See [guide](docs/gu%zzide.md), [half](a%2.md) and [fine](package.json).\n',
  });
  const got = levels(root);
  assert.equal(got['docs.links'][0], 'WARN');
  assert.match(got['docs.links'][1], /gu%zzide\.md/);
  assert.match(got['docs.links'][1], /a%2\.md/);
  assert.doesNotMatch(got['docs.links'][1], /package\.json/);
  assert.ok(got['version.places'], 'the checks after the links still ran');
});

test('a version of another tool in the README is not a stale copy of ours', (t) => {
  const root = copy(t, {
    'package.json': '{"version": "0.1.0"}',
    'README.md': [
      '# Lazyel 0.1.0',
      '',
      'Node v22.3.0에서 확인했다.',
      'npm 10.2.0으로 설치한다.',
      '`v9.9.9`는 예시일 뿐이다.',
      '지금 판은 0.1.0 버전이다.',
      '',
    ].join('\n'),
  });
  assert.equal(levels(root)['version.places'][0], 'PASS');
});

test('a version written as ours is still caught, bare or behind a v', (t) => {
  const root = copy(t, {
    'package.json': '{"version": "0.2.0"}',
    'README.md': '# Lazyel 0.1.0\n\n새 판 v0.3.0\n',
  });
  const message = levels(root)['version.places'][1];
  assert.match(message, /README\.md: v0\.3\.0/);
  assert.match(message, /README\.md: Lazyel 0\.1\.0/);
});

test('whitespace and Markdown titles do not hide angle-bracket destinations', t => {
  for (const title of ['', ' "Notes"', " 'Notes'", ' (Notes)', '\t"Notes"']) {
    for (const pad of ['', '  ']) {
      const root = copy(t, {
        'README.md': `[ok](${pad}<docs/my file.md#top>${title}${pad}) [missing](${pad}<docs/lost file.md>${title}${pad})`,
        'docs/my file.md': '# Top',
      });
      assert.deepEqual(levels(root)['docs.links'], ['WARN', '가리키는 파일이 없는 상대 링크: README.md → docs/lost file.md']);
    }
  }
});
