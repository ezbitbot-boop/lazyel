// Value contract: read a contract, seal it before any output exists, and recompute every
// registered JSON value from the sealed originals. Ported from lean Lazyel 2.0 (lib/checks.mjs);
// the blind re-derivation by two operator solvers stayed behind.

import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { digest, json, object, outside, requireThat, scalar, snapshot } from './inputs.mjs';
import { atPointer, compareValues, compileProof, jsonOutput, proofTargets } from './proof.mjs';

export const NOT_CHECKED = '검사 안 함';
const HEX = /^[a-f0-9]{64}$/u;
const fail = (file, issue, pointer) => (pointer === undefined ? { file, issue } : { file, pointer, issue });
const name = (x) => typeof x === 'string' && x.length <= 255 && x === x.normalize('NFC')
  && !/^(?:\.|\.\.|\.lazyel-.*)$/iu.test(x) && !/[/\\:\p{Cc}\p{Cf}\p{Cs}]/u.test(x) && x.length > 0;
const distinct = (xs) => new Set(xs.map((x) => x.toLowerCase().normalize('NFC'))).size === xs.length;
const shape = (x, required, extra = []) => object(x) && required.every((k) => Object.hasOwn(x, k))
  && Object.keys(x).every((k) => required.includes(k) || extra.includes(k));

// Format: { version: 1, runId: 32 hex, synthetic?, batch: [{ dir, spec: { kind: 'hard-v2', sources:
// { name: sha256 }, outputs: [name], proof: { file.json: { pointer: expression } }, enums? } }] }.
export function readContract(root, path) {
  const manifest = snapshot(outside(root, path), 256 * 1024);
  requireThat(manifest, '외부 계약 파일 없음');
  const data = json(manifest.bytes);
  requireThat(shape(data, ['version', 'runId', 'batch'], ['synthetic']) && data.version === 1
    && typeof data.runId === 'string' && /^[a-f0-9]{32}$/u.test(data.runId)
    && (!Object.hasOwn(data, 'synthetic') || typeof data.synthetic === 'boolean')
    && Array.isArray(data.batch) && data.batch.length > 0 && data.batch.length <= 32, '계약 형식 오류');
  const programs = new Map();
  for (const entry of data.batch) {
    requireThat(shape(entry, ['dir', 'spec']), '과제 항목 형식 오류');
    const { dir, spec } = entry;
    requireThat(name(dir) && shape(spec, ['kind', 'sources', 'outputs', 'proof'], ['enums']) && spec.kind === 'hard-v2'
      && object(spec.sources) && Object.keys(spec.sources).length > 0
      && Object.values(spec.sources).every((v) => typeof v === 'string' && HEX.test(v))
      && Array.isArray(spec.outputs) && spec.outputs.length > 0 && object(spec.proof), '과제 계약 오류');
    const files = [...Object.keys(spec.sources), ...spec.outputs];
    requireThat(files.length <= 64 && files.every(name) && distinct(files), '원본·산출물 이름 오류');
    const program = compileProof(spec);
    programs.set(dir, program);
    if (Object.hasOwn(spec, 'enums')) {
      requireThat(object(spec.enums) && Object.entries(spec.enums).every(([file, paths]) => program.has(file) && object(paths)
        && Object.entries(paths).every(([pointer, allowed]) => program.get(file).has(pointer) && Array.isArray(allowed)
          && allowed.length > 0 && allowed.every(scalar))), '열거형 계약 오류');
    }
  }
  requireThat(distinct(data.batch.map((x) => x.dir)), '중복 과제');
  return { data, programs, sha256: digest(manifest.bytes), stable: manifest.stable };
}

function directory(root, dir) {
  const work = join(root, dir);
  // dir is one validated path component. Reject links in the root or the child,
  // not an ordinary child whose on-disk spelling differs on this filesystem.
  requireThat(realpathSync.native(root) === root && lstatSync(work).isDirectory(), '과제 폴더 경로 변경');
  return work;
}

function readSources(work, sources) {
  const files = Object.create(null);
  const issues = [];
  let total = 0;
  for (const [file, hash] of Object.entries(sources)) {
    try {
      const f = snapshot(join(work, file), 32 * 1024 ** 2 - total);
      if (f) total += f.bytes.length;
      if (f && digest(f.bytes) === hash) files[file] = f;
      else issues.push(fail(file, 'source_missing_or_changed'));
    } catch {
      issues.push(fail(file, 'source_unreadable'));
    }
  }
  return { files, issues };
}

function readOutputs(work, names) {
  const files = Object.create(null);
  const output = Object.create(null);
  const issues = [];
  let total = 0;
  for (const file of names) {
    try {
      const f = snapshot(join(work, file), 32 * 1024 ** 2 - total);
      if (!f) issues.push(fail(file, 'output_missing'));
      else {
        files[file] = f;
        total += f.bytes.length;
        if (jsonOutput(file)) output[file] = json(f.bytes, true);
      }
    } catch {
      issues.push(fail(file, 'output_unreadable_or_malformed'));
    }
  }
  return { files, output, issues };
}

class EnumConflict extends Error {}

function formulas(spec, program, files, partial = false) {
  const sources = Object.fromEntries(Object.entries(files).map(([file, f]) => [file, f.bytes]));
  const targets = proofTargets(program, sources, partial);
  for (const [file, paths] of Object.entries(spec.enums ?? {})) {
    for (const [pointer, allow] of Object.entries(paths)) {
      if (targets.get(file)?.get(pointer)?.issue) continue;
      if (!allow.includes(targets.get(file)?.get(pointer)?.value)) throw new EnumConflict('공식 값이 선언한 열거형 범위 밖');
    }
  }
  return { sources, targets };
}

// Throws with the reason a contract cannot be sealed for this work folder: a changed original, a
// formula that does not evaluate, or an output that is already there.
export function sealable(root, contract) {
  for (const { dir, spec } of contract.data.batch) {
    const work = directory(root, dir);
    const { files, issues } = readSources(work, spec.sources);
    requireThat(!issues.length, '원본 해시 불일치');
    formulas(spec, contract.programs.get(dir), files);
    requireThat(spec.outputs.every((file) => !lstatSync(join(work, file), { throwIfNoEntry: false }))
      && Object.values(files).every((f) => f.stable()), '산출물 생성 전 계약을 등록하세요');
  }
  requireThat(contract.stable(), '등록 중 계약 변경');
}

function structure(spec, output, issues) {
  for (const [file, paths] of Object.entries(spec.proof)) {
    if (!Object.hasOwn(output, file) || !object(paths)) continue;
    for (const pointer of Object.keys(paths)) {
      const actual = atPointer(output[file], pointer);
      if (!scalar(actual)) issues.push(fail(file, 'scalar_required', pointer));
      else if (Object.hasOwn(spec.enums ?? {}, file) && Object.hasOwn(spec.enums[file], pointer)
        && !spec.enums[file][pointer].includes(actual)) issues.push(fail(file, 'enum_mismatch', pointer));
    }
  }
  return { status: issues.length ? '불일치' : '확인', issues };
}

const skipped = (dir, issue) => ({ dir, value: { status: NOT_CHECKED, issue, fields: [] }, structure: { status: NOT_CHECKED } });

function checkTask(root, { dir, spec }, program) {
  let work;
  try {
    work = directory(root, dir);
  } catch {
    return skipped(dir, 'task_unavailable');
  }
  const original = readSources(work, spec.sources);
  const { files, output, issues } = readOutputs(work, spec.outputs);
  const form = structure(spec, output, issues);
  // Sealing still needs every original. During comparison, each pointer
  // depends only on its own compiled cell references.
  const { targets } = formulas(spec, program, original.files, true);
  const fields = compareValues(targets, output);
  const issue = original.issues.length ? 'source_unavailable' : fields.find(f => f.issue)?.issue;
  const value = {
    status: fields.some(f => f.status === '불일치') ? '불일치'
      : !issue && fields.every(f => f.status === '확인') ? '확인' : NOT_CHECKED,
    ...(issue && { issue }), fields,
  };
  if (![...Object.values(original.files), ...Object.values(files)].every((f) => f.stable())) return skipped(dir, 'files_changed_during_check');
  // Digests bind the receipt to the bytes it judged; `contract status` compares them with today's files.
  const hashes = (named) => Object.fromEntries(Object.entries(named).map(([file, f]) => [file, digest(f.bytes)]));
  return { dir, value, structure: { ...form, sources: original.issues }, digests: { sources: hashes(original.files), outputs: hashes(files) } };
}

// How the turn ended. Only a normal end (no tool call, fully idle) may receive a correction.
export function termination(event) {
  if (typeof event?.terminationReason !== 'string' || !event.terminationReason || typeof event.fullyIdle !== 'boolean') return { status: NOT_CHECKED };
  if (event.terminationReason === 'NO_TOOL_CALL') return { status: event.fullyIdle ? '정상' : NOT_CHECKED };
  return { status: '비정상 종료', reason: event.terminationReason };
}

// 확인: every registered value equals its recomputation and every output is well formed.
// 불일치: at least one registered value differs (the pointers are listed). Anything else is 검사 안 함.
export function check(root, contract, { event } = {}) {
  if (!contract) return { status: NOT_CHECKED };
  let tasks;
  try {
    tasks = contract.data.batch.map((entry) => checkTask(root, entry, contract.programs.get(entry.dir)));
  } catch {
    return { status: NOT_CHECKED };
  }
  if (!contract.stable()) return { status: NOT_CHECKED };
  const mismatches = tasks.flatMap((t) => t.value.fields.filter((f) => f.status === '불일치').map((f) => ({ file: `${t.dir}/${f.file}`, pointer: f.pointer })));
  const status = mismatches.length ? '불일치'
    : tasks.every((t) => t.value.status === '확인' && t.structure.status === '확인') ? '확인' : NOT_CHECKED;
  return { status, runId: contract.data.runId, specSha256: contract.sha256, tasks, mismatches, s4: termination(event) };
}
