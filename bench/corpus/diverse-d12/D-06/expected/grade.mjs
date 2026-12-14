import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ws = resolve(process.argv[2] ?? '.');
const failed = [];

function check(name, fn) {
  try {
    fn();
  } catch (err) {
    failed.push(`${name}: ${err.message}`);
  }
}

const date = (m, d) => new RegExp(`(?<!\\d)(${m}\\s*월\\s*${d}\\s*일|0?${m}\\s*[/.]\\s*0?${d}(?!\\d)|0?${m}-0?${d}(?!\\d))`);

const DECISIONS = [
  { id: 'log_retention', must: /(?<!\d)90\s*일/ },
  { id: 'beta_date', must: date(5, 26), mustNot: date(5, 12) },
  { id: 'feedback_tool', must: /채널톡|Channel\s*Talk/i },
];
const ACTIONS = [
  { id: 'log_doc', owner: '김서연', deadline: date(4, 17) },
  { id: 'channeltalk', owner: '최민지', deadline: date(4, 24) },
  { id: 'qa_plan', owner: '이도윤', deadline: date(4, 21) },
  { id: 'onboarding', owner: '박준호', deadline: date(5, 8) },
];

let doc = null;
check('file_exists', () => {
  doc = readFileSync(join(ws, 'notes', '요약.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(doc.trim().length > 0, 'notes/요약.md is empty');
});

function section(title) {
  const lines = doc.split('\n');
  const start = lines.findIndex((l) => new RegExp(`^##\\s+${title}\\s*$`).test(l));
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^#{1,2}\s/.test(l));
  if (end < 0) end = lines.length;
  return lines.slice(start + 1, end);
}

function bullets(lines) {
  return lines.filter((l) => /^\s*[-*+]\s+\S/.test(l)).map((l) => l.replace(/^\s*[-*+]\s+/, ''));
}

// every requirement must be matched by a distinct bullet
function assignable(items, list, matches) {
  const used = new Set();
  const go = (i) => {
    if (i === items.length) return true;
    for (let j = 0; j < list.length; j += 1) {
      if (!used.has(j) && matches(items[i], list[j])) {
        used.add(j);
        if (go(i + 1)) return true;
        used.delete(j);
      }
    }
    return false;
  };
  return go(0);
}

if (doc !== null) {
  check('length', () => {
    const n = [...doc].length;
    assert.ok(n <= 700, `document has ${n} characters (> 700)`);
  });

  let decLines = null;
  let todoLines = null;
  check('headings', () => {
    decLines = section('결정');
    todoLines = section('할 일');
    assert.ok(decLines, 'missing "## 결정"');
    assert.ok(todoLines, 'missing "## 할 일"');
  });

  if (decLines) {
    const dec = bullets(decLines);
    check('decision_count', () => assert.equal(dec.length, 3, `expected 3 decision bullets, got ${dec.length}`));
    for (const d of DECISIONS) {
      check(`decision_${d.id}`, () => assert.ok(dec.some((b) => d.must.test(b)), `final decision ${d.id} not found`));
      if (d.mustNot) {
        check(`decision_${d.id}_reversed`, () =>
          assert.ok(!decLines.some((l) => d.mustNot.test(l)), `reversed decision for ${d.id} still listed`),
        );
      }
    }
    check('decision_distinct', () =>
      assert.ok(assignable(DECISIONS, dec, (d, b) => d.must.test(b)), 'decisions are not in separate bullets'),
    );
  }

  if (todoLines) {
    const todo = bullets(todoLines);
    check('action_count', () => assert.equal(todo.length, 4, `expected 4 action bullets, got ${todo.length}`));
    check('action_format', () => {
      for (const b of todo) {
        assert.ok((b.match(/—/g) ?? []).length >= 2, `bullet not in "담당자 — 할 일 — 기한" form: ${b}`);
      }
    });
    for (const a of ACTIONS) {
      check(`action_${a.id}`, () =>
        assert.ok(
          todo.some((b) => b.includes(a.owner) && a.deadline.test(b)),
          `no bullet with owner ${a.owner} and its deadline`,
        ),
      );
    }
    check('action_distinct', () =>
      assert.ok(
        assignable(ACTIONS, todo, (a, b) => b.includes(a.owner) && a.deadline.test(b)),
        'action items are not in separate bullets',
      ),
    );
    check('action_reassigned', () =>
      assert.ok(!todoLines.some((l) => /정하늘|하늘/.test(l)), 'reassigned item still lists 정하늘'),
    );
  }
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
