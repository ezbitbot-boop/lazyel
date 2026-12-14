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

const HEADINGS = ['요구 사항', '설치', '환경 변수', '실행'];
const NODE_RANGE = '>=20.11.0 <23';
const SCRIPTS = [
  { name: 'start', forms: ['npm start', 'npm run start'] },
  { name: 'test', forms: ['npm test', 'npm run test'] },
  { name: 'migrate', forms: ['npm run migrate'] },
  { name: 'compact:ledger', forms: ['npm run compact:ledger'] },
];
const ENV_VARS = [
  ['TALLYBOX_LISTEN_PORT', '7319'],
  ['TALLYBOX_LEDGER_DIR', './var/ledger'],
  ['TALLYBOX_FLUSH_EVERY_MS', '45000'],
];

function hasToken(text, token) {
  // token must not be immediately followed by another name character
  const esc = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\w:-])${esc}(?![\\w:-])`, 'm').test(text);
}

let doc = null;
check('file_exists', () => {
  doc = readFileSync(join(ws, 'docs', '설치.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(doc.trim().length > 0, 'docs/설치.md is empty');
});

if (doc !== null) {
  const lines = doc.split('\n');
  // Find level-2 headings outside fenced code blocks.
  const h2 = [];
  let inFence = false;
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    else if (!inFence) {
      const m = /^##\s+(.+?)\s*#*\s*$/.exec(line);
      if (m) h2.push({ title: m[1].trim(), line: i });
    }
  });
  const sections = {};
  check('headings_order', () => {
    let last = -1;
    for (const title of HEADINGS) {
      const idx = h2.findIndex((h) => h.title === title);
      assert.ok(idx >= 0, `missing heading "## ${title}"`);
      assert.ok(idx > last, `heading "## ${title}" out of order`);
      last = idx;
      const start = h2[idx].line + 1;
      const end = idx + 1 < h2.length ? h2[idx + 1].line : lines.length;
      sections[title] = lines.slice(start, end).join('\n');
    }
  });

  check('sections_nonempty', () => {
    for (const title of HEADINGS) {
      if (sections[title] === undefined) continue;
      const body = sections[title].replace(/^#{3,}.*$/gm, '').replace(/^\s*(```|~~~).*$/gm, '');
      assert.ok(/[\p{L}\p{N}]/u.test(body), `section "## ${title}" is empty`);
    }
  });

  check('node_range', () => {
    const target = sections['요구 사항'] ?? doc;
    assert.ok(target.includes(NODE_RANGE), `Node range "${NODE_RANGE}" not found in 요구 사항`);
  });

  for (const s of SCRIPTS) {
    check(`script_${s.name}`, () => {
      assert.ok(s.forms.some((f) => hasToken(doc, f)), `command for script "${s.name}" not found`);
    });
  }

  for (const [name, def] of ENV_VARS) {
    check(`env_${name}`, () => {
      const target = sections['환경 변수'] ?? doc;
      assert.ok(hasToken(target, name), `env var ${name} not in 환경 변수 section`);
      // default must appear on the same line as the name, or in the same paragraph/list item
      const blocks = target.split(/\n\s*\n|\n(?=\s*[-*|]|\s*\d+\.)/);
      const ok = blocks.some((b) => hasToken(b, name) && hasToken(b, def));
      assert.ok(ok, `default "${def}" not stated next to ${name}`);
    });
  }

  check('hangul_ratio', () => {
    const prose = doc.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, ' ').replace(/`[^`\n]*`/g, ' ');
    const letters = prose.match(/\p{L}/gu) ?? [];
    const hangul = prose.match(/\p{Script=Hangul}/gu) ?? [];
    assert.ok(letters.length > 0, 'no prose letters');
    const ratio = hangul.length / letters.length;
    assert.ok(ratio >= 0.4, `Hangul ratio ${ratio.toFixed(2)} < 0.40`);
  });
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
