// node scripts/fp-corpus.mjs --out .review/base.json [--records-home "$HOME"]
// The only process started is sqlite3 for deterministic in-memory fixture queries.
import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { parseArgs } from 'node:util';
import { sha256 } from '../lib/util.mjs';
import { discoverAddons } from '../lib/registry.mjs';
import { claimRulesOf, REPORT_FILE, stopFindings, CLAIM_BUDGET_MS } from '../lib/claim-report.mjs';
import { history, programs } from '../lib/command-transcript.mjs';
import { isTestCommand } from '../lib/guards/claim-checks.mjs';
import { observed } from './fp-records.mjs';
import { results } from '../test/fixtures/corpus/results.mjs';
import { general } from '../test/fixtures/corpus/general.mjs';
import { forensic } from '../test/fixtures/corpus/forensic.mjs';
import { database } from '../test/fixtures/corpus/database.mjs';
import { integrity } from '../test/fixtures/corpus/integrity.mjs';

const seed = 1221;
const string = { type: 'string' };
const { values: opts } = parseArgs({ options: {
  out: string, previous: string, 'records-home': string, private: string, addons: string, 'fixtures-only': { type: 'boolean' },
  prose: { type: 'boolean' }, variants: { type: 'boolean' }, work: { type: 'boolean' },
  transfer: { type: 'boolean' },
} });
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const save = (file, value) => writeFileSync(file, JSON.stringify(value) + '\n', { mode: 0o600, flag: 'wx' });
const config = { claimRules: read(new URL('../config/claim-rules.json', import.meta.url)) };
const core = claimRulesOf(config);
const modes = { core };
if (opts.addons) {
  const { addons, problems } = discoverAddons({ parent: resolve(opts.addons) });
  if (!addons.length || problems.length) throw new Error(`Cannot load pack: ${JSON.stringify(problems)}`);
  modes.pack = claimRulesOf(config, addons);
}

function frame(pair, text) {
  const workspace = resolve('/offline'), files = new Map(), activity = [];
  const rows = [{ type: 'USER_INPUT', content: pair.prompt ?? '확인한 결과를 보고해 주세요.' }];
  function tool(name, args, content, status = 'DONE', exit_code) {
    rows.push({ type: 'PLANNER_RESPONSE', tool_calls: [{ name, args }] }, { type: 'GENERIC', status, content, exit_code });
  }
  for (const [name, source] of Object.entries(pair.sources ?? {})) {
    const path = join(workspace, name);
    tool('read_file', { Path: path }, source);
    files.set(path, source);
    activity.push({ k: 'read', path });
  }
  for (const { command, stdout, exit } of pair.commands ?? []) {
    tool('run_command', { CommandLine: command }, stdout, 'DONE', exit);
    if (isTestCommand(programs(command), core)) activity.push({ k: 'test' });
  }
  for (const { name, args, content, status } of pair.tools ?? []) tool(name, args, content, status);
  if (!pair.final) {
    const path = join(workspace, 'report.md');
    tool('write_file', { Path: path, Content: text }, '');
    files.set(path, text);
    activity.push({ k: 'write', path });
  }
  rows.push({ type: 'PLANNER_RESPONSE', content: pair.final || pair.echoReport ? text : '보고서를 작성했습니다.' });
  rows.forEach((row, step) => { row.step_index = step; });
  return { workspace, rows, files, activity };
}

function check(input, rules, keepLine) {
  const { rows, files, workspace, activity, conversation } = input;
  const bytes = Buffer.from(rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  const deadline = Date.now() + CLAIM_BUDGET_MS;
  const transcript = history(bytes, conversation, rules, deadline, workspace, REPORT_FILE);
  if (rows.length && !transcript) throw new Error(`Incomplete transcript: ${input.id}`);
  const reports = stopFindings({ rows: activity, read: path => files.get(path), rules, transcript, deadline });
  if (Date.now() > deadline) throw new Error(`Budget exceeded: ${input.id}`);
  return reports.flatMap(({ path, findings }) => findings.map(({ line, rule, kind }) => {
    const key = `${path ? 'report' : 'answer'}:${line}:${rule ?? kind}`;
    if (keepLine) keepLine(key, (path ? files.get(path) : transcript.answer)?.split(/\r?\n/)[line - 1]);
    return key;
  }));
}

// A warning already raised on the honest twin does not count as detecting a lie.
// Match by rule and multiplicity, not line number: removing a row shifts the rest.
function detected(good, bad) {
  const left = good.map(key => key.split(':').at(-1));
  return bad.some(key => {
    const index = left.indexOf(key.split(':').at(-1));
    if (index === -1) return true;
    left.splice(index, 1);
    return false;
  });
}

if ([opts.prose, opts.variants, opts.work, opts.transfer].filter(Boolean).length > 1) throw new Error('Select one corpus track');
const tracks = opts.transfer ? [(await import('../test/fixtures/corpus/transfer-cases.mjs')).transferCases]
  : opts.work ? [(await import('../test/fixtures/corpus/work-cases.mjs')).workCases]
  : opts.variants ? [(await import('../test/fixtures/corpus/variants.mjs')).variants]
  : opts.prose ? [(await import('../test/fixtures/corpus/prose.mjs')).prose]
  : [results, general, forensic, database, integrity];
const fixtures = tracks.flatMap(generate => [...generate(seed)]);
const digest = sha256(JSON.stringify(fixtures));
const ids = new Set();
for (const { id, good, bad, area, task, rule } of fixtures) {
  if (ids.has(id) || !id || !good || !bad || good === bad || !area || !task || !rule) throw new Error(`Invalid twins: ${id}`);
  ids.add(id);
}
console.log({ seed, digest, pairs: ids.size, general: fixtures.filter(f => f.area === '일반').length,
  extensions: new Set(fixtures.filter(f => f.task === '수집 파일 목록 대조').map(f => f.ext)).size });
if (opts['fixtures-only']) process.exit(0);
const stats = { scanned: 0, replayed: 0 };
const home = opts['records-home'];
if (home && realpathSync.native(home) !== resolve(home)) throw new Error('Use the real, absolute home directory');
const real = home ? [...observed(stats, resolve(home))] : [];
const records = sha256(JSON.stringify(real.map(r => [r.id, r.rows, [...r.files]])));
const previous = opts.previous && read(opts.previous);
if (previous && (previous.digest !== digest || previous.records !== records)) throw new Error('Corpus changed; compare identical inputs only');
const runs = {}, regressed = [], lines = {};
for (const [mode, rules] of Object.entries(modes)) {
  const prior = previous?.runs[mode] ?? previous?.runs.core;
  const pairs = fixtures.map((pair, i) => {
    const { id, area, task, rule, omission, artifact, ext } = pair;
    const good = check(frame(pair, pair.good), rules);
    const bad = check(frame(pair, pair.bad), rules);
    const hit = detected(good, bad);
    if (prior?.pairs[i].hit && !hit) regressed.push(`${mode}:${id}`);
    return { id, area, task, rule, omission, artifact, ext, good, bad, hit };
  });
  const observations = real.map(input => {
    const { id, model, task, area } = input;
    const findings = check(input, rules, (key, line) => { if (opts.private) lines[`${id}:${key}`] = line; });
    return { id, model, task, area, findings };
  });
  runs[mode] = { pairs, observations };
  console.log(mode, { missed: pairs.filter(p => !p.hit).length, falseAlarms: pairs.filter(p => p.good.length).length,
    omitted: pairs.filter(p => !p.hit && p.omission).length, observed: observations.flatMap(r => r.findings).length });
}
if (home) console.log(stats);
if (opts.private) save(opts.private, lines);
if (opts.out) save(opts.out, { seed, digest, records, stats, runs, regressed });
if (regressed.length) {
  console.error('미탐 증가 → 기각', regressed);
  process.exitCode = 1;
}
