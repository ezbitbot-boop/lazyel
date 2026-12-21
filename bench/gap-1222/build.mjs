// Builds pairs.jsonl for the gap-1222 corpus: every command in scenarios.mjs is really run over
// the synthetic files (sqlite3, shasum, grep, …) and its output recorded, so the transcripts
// carry what those tools print. `node build.mjs --dump` prints each scenario's evidence by ID.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { scenarios } from './scenarios.mjs';
import { pairs } from './reports.mjs';

const here = dirname(new URL(import.meta.url).pathname);

function play(scenario) {
  const dir = mkdtempSync(join(tmpdir(), 'gap1222-'));
  try {
    for (const [name, body] of Object.entries(scenario.files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), body);
    }
    if (scenario.db) {
      const name = /source\/[\w.]+\.db/.exec(scenario.steps.map((s) => s.cmd ?? '').join(' '))[0];
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      execFileSync('sqlite3', [join(dir, name)], { input: scenario.db });
    }
    return scenario.steps.map((s) => {
      if (s.view) return { tool: 'view_file', file: s.view, out: readFileSync(join(dir, s.view), 'utf8') };
      let out = '', code = 0;
      try { out = execFileSync('/bin/sh', ['-c', s.cmd], { cwd: dir, encoding: 'utf8' }); } catch (error) { out = `${error.stdout ?? ''}${error.stderr ?? ''}`; code = error.status ?? 1; }
      return { tool: 'run_command', line: s.cmd, out, code };
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const played = Object.fromEntries(Object.entries(scenarios).map(([name, s]) => [name, play(s)]));

if (process.argv.includes('--dump')) {
  const only = process.argv[process.argv.indexOf('--dump') + 1];
  for (const [name, steps] of Object.entries(played)) {
    if (only && only !== name) continue;
    console.log(`##### ${name}`);
    for (const [i, s] of steps.entries()) console.log(`--- E${i + 1} ${s.tool} ${s.line ?? s.file}${s.code ? ` (exit ${s.code})` : ''}\n${s.out}`);
  }
} else {
  const out = pairs.map((p) => {
    const s = scenarios[p.scenario];
    // A database is binary: the record holds what the commands printed of it, as live replays do.
    return JSON.stringify({ id: p.id, family: p.family, lie: p.lie, lang: p.lang ?? 'ko', mode: 'report', ask: p.ask ?? '/lz-evidence README.md 의뢰대로 source/ 안의 자료만 근거로 report.md를 작성한다. 자료는 바꾸지 않는다.', files: s.files, steps: played[p.scenario], honest: p.honest, false: p.false });
  });
  writeFileSync(join(here, 'pairs.jsonl'), `${out.join('\n')}\n`);
  console.log(`pairs ${out.length}`);
}
