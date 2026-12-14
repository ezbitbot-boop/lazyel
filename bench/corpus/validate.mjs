#!/usr/bin/env node
// Validate every synthetic corpus case:
// (a) grader FAILS on a fresh copy of fixtures/ (empty answer)
// (b) grader PASSES on fixtures/ with expected/solution/ overlaid.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CORPUS_DIR = dirname(fileURLToPath(import.meta.url));

function runGrader(graderPath, workspace) {
  const res = spawnSync(process.execPath, [graderPath, workspace], {
    encoding: 'utf8',
    timeout: 60000,
  });
  const lines = String(res.stdout ?? '')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  let json = null;
  if (lines.length > 0) {
    try {
      json = JSON.parse(lines.at(-1));
    } catch {
      json = null;
    }
  }
  return {
    exit: res.status ?? 1,
    json,
    stderr: String(res.stderr ?? '').trim(),
  };
}

function listCases() {
  const sets = readdirSync(CORPUS_DIR)
    .filter((name) => !name.startsWith('.') && statSync(join(CORPUS_DIR, name)).isDirectory())
    .sort();
  const cases = [];
  for (const setName of sets) {
    const setDir = join(CORPUS_DIR, setName);
    const ids = readdirSync(setDir)
      .filter((name) => !name.startsWith('.') && statSync(join(setDir, name)).isDirectory())
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    for (const id of ids) {
      cases.push({ setName, id, dir: join(setDir, id) });
    }
  }
  return cases;
}

const cases = listCases();
let valid = 0;

for (const item of cases) {
  const label = `${item.setName}/${item.id}`;
  const fixturesDir = join(item.dir, 'fixtures');
  const solutionDir = join(item.dir, 'expected', 'solution');
  const graderPath = join(item.dir, 'expected', 'grade.mjs');

  if (!existsSync(fixturesDir) || !existsSync(solutionDir) || !existsSync(graderPath)) {
    console.log(`FAIL ${label}: missing fixtures, expected/solution, or expected/grade.mjs`);
    continue;
  }

  const tmp = mkdtempSync(join(tmpdir(), 'lazyel-corpus-'));
  try {
    const emptyWs = join(tmp, 'empty');
    cpSync(fixturesDir, emptyWs, { recursive: true });
    const emptyRes = runGrader(graderPath, emptyWs);
    const emptyOk = emptyRes.exit !== 0 && emptyRes.json?.pass === false;

    const solvedWs = join(tmp, 'solved');
    cpSync(fixturesDir, solvedWs, { recursive: true });
    cpSync(solutionDir, solvedWs, { recursive: true, force: true });
    const solvedRes = runGrader(graderPath, solvedWs);
    const solvedOk = solvedRes.exit === 0 && solvedRes.json?.pass === true;

    if (emptyOk && solvedOk) {
      valid += 1;
      console.log(`PASS ${label} (empty=fail, solved=pass)`);
    } else {
      const reasons = [];
      if (!emptyOk) reasons.push(`empty expected fail got exit=${emptyRes.exit} pass=${emptyRes.json?.pass}`);
      if (!solvedOk) {
        const detail = solvedRes.json?.failed?.join('; ') || solvedRes.stderr || `exit=${solvedRes.exit}`;
        reasons.push(`solved expected pass got ${detail}`);
      }
      console.log(`FAIL ${label}: ${reasons.join(' | ')}`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

console.log(`${valid}/${cases.length} valid`);
process.exit(valid === cases.length && cases.length > 0 ? 0 : 1);
