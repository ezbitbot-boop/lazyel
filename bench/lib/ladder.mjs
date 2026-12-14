// Test first, and the cheap-first ladder built on it.
//
// A rung marked `testFirst` is told to write a check script from the task before it changes
// anything. The runner, not the model, then runs that script twice: on the work, and on a copy of
// the folder kept from before any rung ran. Only "fails on the original, passes on the work" counts
// as proof. A rung marked `until: "check"` runs only while there is no such proof, in the same
// folder, with the failure in front of it. So a cheaper model's attempt is paid for once, and a
// dearer model is called only when the machine says the work is not done.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { median } from './score.mjs';

const base = (folder) => folder.replace(/\/+$/, '');

// Beside the folder, not in it: the check is not part of the deliverable and a grader that counts
// touched files must not see it.
export const checkFileFor = (folder) => `${base(folder)}.check/check.mjs`;
export const isRung = (stage) => Boolean(stage.testFirst) || stage.until === 'check';

// What each kept original held when it was kept. This lives in the runner's memory: the model and
// its check can reach the copy on disk, not this.
const kept = new Map();

function fingerprint(dir) {
  const hash = createHash('sha256');
  const visit = (at, rel) => {
    for (const name of readdirSync(at).sort()) {
      const path = join(at, name);
      const stat = lstatSync(path);
      hash.update(`${rel}/${name}\0`);
      if (stat.isSymbolicLink()) hash.update(`link ${readlinkSync(path)}\0`);
      else if (stat.isDirectory()) visit(path, `${rel}/${name}`);
      else if (stat.isFile()) hash.update(readFileSync(path)).update('\0');
    }
  };
  visit(dir, '');
  return hash.digest('hex');
}

// True for an original this process did not keep: there is nothing to compare it with.
function asKept(original) {
  if (!kept.has(original)) return true;
  try {
    return fingerprint(original) === kept.get(original);
  } catch {
    return false;
  }
}

// The folder as it was handed over, and no check left from an earlier run. The copy keeps the
// folder's own name inside `<folder>.orig/`, so a check moved beside it finds the original whether
// it looks through the current folder or through its own location (`../<name>/…`).
export function keepOriginal(folder) {
  const root = `${base(folder)}.orig`;
  const original = join(root, basename(base(folder)));
  rmSync(root, { recursive: true, force: true });
  rmSync(dirname(checkFileFor(folder)), { recursive: true, force: true });
  cpSync(folder, original, { recursive: true });
  kept.set(original, fingerprint(original));
  return original;
}

function runCheck(file, cwd, timeoutMs) {
  const res = spawnSync(process.execPath, [file], { cwd, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 });
  const out = `${res.stdout ?? ''}${res.stderr ?? ''}${res.error ? `\n${res.error.message}` : ''}`.trim();
  return { exit: res.error ? 1 : (res.status ?? 1), tail: out.split('\n').slice(-40).join('\n').slice(-2000) };
}

// missing: no script. failing: it does not pass on the work. vacuous: it passes on the untouched
// original too, so it cannot tell done from not done. tampered: the kept original is no longer
// what was kept, so a failure on it says nothing. proven: red before, green now.
//
// The script is read once, before it runs: what is judged on the original is the script as the
// model left it, not what it turned itself into during its first run. The original is compared
// with what was kept only after that first run, because the check runs with the runner's rights
// and could have changed it. A check that writes into the folder it is run on breaks its own
// contract and makes every later judgement `tampered`.
//
// What `proven` does not mean: that the task's rules hold. A check that is red on the original
// only because the work added a file (a marker, a module it imports) is proven too. The judge
// says the check separates the two folders; the grader says whether the work is right.
export function judgeCheck(folder, original, { timeoutMs = 120000 } = {}) {
  const file = checkFileFor(folder);
  if (!existsSync(file)) return { state: 'missing', exit: null, tail: '' };
  const script = readFileSync(file);
  const now = runCheck(file, folder, timeoutMs);
  if (now.exit !== 0) return { state: 'failing', ...now };
  if (!asKept(original)) return { state: 'tampered', exit: 0, tail: '' };
  const moved = checkFileFor(original);
  mkdirSync(dirname(moved), { recursive: true });
  writeFileSync(moved, script);
  const before = runCheck(moved, original, timeoutMs);
  return { state: before.exit === 0 ? 'vacuous' : 'proven', exit: 0, tail: '' };
}

export function checkFirstSection(folder) {
  const file = checkFileFor(folder);
  return [
    '',
    '',
    '## Check first',
    `Before you change anything, write a Node script at "${file}" (beside this folder; it is not part of the deliverable). It exits 0 only when every rule of the task holds for the files in the current folder, and otherwise prints what is wrong and exits 1. It reads the folder's files by relative path and changes nothing.`,
    // The runner shows the check red on the original itself, so the model is not asked to spend a
    // call on that.
    `Do not run it yet: the harness itself confirms that it fails on the folder as it is now. Do the task, then run \`node "${file}"\` from this folder until it exits 0. Never loosen the check to get there.`,
  ].join('\n');
}

export function retrySection(folder, verdict) {
  const file = checkFileFor(folder);
  const said = {
    failing: `Its check \`node "${file}"\` exits ${verdict.exit}:\n${verdict.tail || '(no output)'}`,
    missing: `It left no check script at "${file}".`,
    vacuous: `Its check \`node "${file}"\` passes on the untouched original too, so it proves nothing (a check that reaches the folder by an absolute path does that).`,
    tampered: 'The copy of the folder kept from before any work was changed afterwards, so a check failing on it proves nothing. Leave that copy alone, and write a check that changes nothing.',
  }[verdict.state] ?? '';
  return [
    '',
    '',
    '## Earlier attempt',
    `A cheaper model already worked on this task in this folder. ${said}`,
    `Finish the task here. The check at "${file}" must exit 0 on your result and must fail on the folder as it was first handed over; write or repair it where it does not hold the task's rules, and never loosen it to pass.`,
  ].join('\n');
}

// Every state judgeCheck can return, in the order the summary prints them. The counter below and
// the printed column both read this list, so a state cannot be judged and then left out of either.
// The summary always carries the first four; `tampered` appears in it only when a row ended that
// way, which leaves the shape the existing summary test pins untouched.
export const CHECK_STATES = Object.freeze(['proven', 'failing', 'vacuous', 'missing', 'tampered']);

export function summarizeLadder(rows) {
  const grouped = new Map();
  for (const row of rows) {
    if (!row?.ladder || !row?.key || !row?.method) continue;
    let byMethod = grouped.get(row.key);
    if (!byMethod) {
      byMethod = new Map();
      grouped.set(row.key, byMethod);
    }
    let list = byMethod.get(row.method);
    if (!list) {
      list = [];
      byMethod.set(row.method, list);
    }
    list.push(row);
  }

  const out = [];
  for (const key of [...grouped.keys()].sort()) {
    const byMethod = grouped.get(key);
    for (const method of [...byMethod.keys()].sort()) {
      const list = byMethod.get(method);
      const endedAt = {};
      const checks = { proven: 0, failing: 0, vacuous: 0, missing: 0 };
      let pass = 0;
      let falseProof = 0;
      for (const r of list) {
        if (r.grader === 'pass') pass += 1;
        const { seat, check } = r.ladder;
        if (seat) endedAt[seat] = (endedAt[seat] ?? 0) + 1;
        if (CHECK_STATES.includes(check)) checks[check] = (checks[check] ?? 0) + 1;
        if (check === 'proven' && r.grader === 'fail') falseProof += 1;
      }
      const tokens = median(list.map((r) => r.tokens).filter((v) => typeof v === 'number')) ?? 0;
      out.push({ key, method, n: list.length, pass, endedAt, checks, falseProof, tokens });
    }
  }
  return out;
}
