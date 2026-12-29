import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { redactSecrets } from './guards/redact.mjs';
import { sha256, UsageError } from './util.mjs';

const heading = '# Vaccine draft (advisory only)\n\n    ';
const hex = /^[a-f0-9]{64}$/;
const invalid = () => { throw new UsageError('vaccine: 안전하지 않거나 오래됐거나 충돌하는 근거다'); };
const bounded = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max && Buffer.byteLength(v) <= max && v.trim() === v && !/[\p{C}\u2028\u2029]/u.test(v) && !redactSecrets(v).count;
const validRun = v => bounded(v, 100) && /^[\w.-]+$/.test(v);

function metadata({ id, name, category, testPath, testDigest, inputs }) {
  if (typeof id !== 'string' || id.length !== 64 || !hex.test(id) || typeof testDigest !== 'string' || testDigest.length !== 64 || !hex.test(testDigest) ||
      !bounded(name, 256) || !bounded(category, 64) || !/^[a-z][a-z0-9-]*$/.test(category) ||
      !bounded(testPath, 512) || /[\\:]/.test(testPath) || testPath.split('/').some(p => !p || p.startsWith('.'))) invalid();
  if (inputs !== undefined && (typeof inputs !== 'string' || !hex.test(inputs))) invalid();
  return { id, name, category, testPath, testDigest, ...(inputs && {inputs}) };
}

// No reads from a linked path, special file, or unbounded stream. Hash raw bytes, not decoded text.
function bytes(file, max) {
  if (realpathSync(file) !== file || !lstatSync(file).isFile()) invalid();
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > max) invalid();
    const buf = Buffer.alloc(stat.size);
    for (let pos = 0; pos < buf.length;) {
      const n = readSync(fd, buf, pos, buf.length - pos, pos);
      if (!n) invalid();
      pos += n;
    }
    const current = lstatSync(file);
    if (realpathSync(file) !== file || current.dev !== stat.dev || current.ino !== stat.ino || current.nlink !== 1 || current.size !== stat.size || current.ctimeMs !== stat.ctimeMs) invalid();
    return buf;
  } finally { closeSync(fd); }
}

function evidence(ctx, rule) {
  const fields = metadata(rule), workspace = realpathSync(ctx.workspace);
  if (sha256(bytes(join(workspace, fields.testPath), 4 * 1024 * 1024)) !== fields.testDigest) invalid();
  // Preserve existing pinned paths. Only a valid draft for a different
  // test may redirect this signal to a path-specific slot.
  let path = `.lazyel/rules/v-${fields.id}.md`;
  try {
    const draft = bytes(join(workspace,path),4096).toString('utf8');
    const prior = JSON.parse(draft.slice(heading.length));
    // A draft a person approved before fixture reads were recorded keeps its approval.
    if (prior.id === fields.id && prior.testPath === fields.testPath && prior.testDigest === fields.testDigest && !prior.inputs) delete fields.inputs;
    if (prior.id === fields.id && prior.testPath !== fields.testPath && draft === render(metadata(prior),prior.runId)) {
      path = `.lazyel/rules/v-${sha256(JSON.stringify([fields.id,fields.testPath]))}.md`;
    }
  } catch (error) { if (error.code !== 'ENOENT') invalid(); }
  return { fields, workspace, path, file: join(workspace, path) };
}

function render(fields, runId) {
  if (!validRun(runId)) invalid();
  return `${heading}${JSON.stringify({ ...fields, runId })}\n`;
}

function receipt({ fields, workspace, path, file }) {
  const draft = bytes(file, 4096);
  const { runId } = JSON.parse(draft.toString('utf8').slice(heading.length));
  if (!draft.equals(Buffer.from(render(fields, runId)))) invalid();
  const digest = sha256(draft);
  return { path, digest, approval: { workspace, id: fields.id, digest, testDigest: fields.testDigest } };
}

// Human pin example: after independent review, put {"approvals":[<the returned approval object>]}
// in the trusted home/vaccine-approvals.json. This module never writes it or schedules a check.
function pinned(ctx, approval) {
  try {
    const home = realpathSync(ctx.home), rel = relative(ctx.workspace, ctx.home);
    if ((!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)) ||
        resolve(approval.workspace, rel) !== home || !lstatSync(ctx.home).isDirectory()) return false;
    const pins = JSON.parse(bytes(join(home, 'vaccine-approvals.json'), 256 * 1024));
    return Array.isArray(pins?.approvals) && pins.approvals.some(pin => pin && Object.keys(approval).every(k => pin[k] === approval[k]));
  } catch { return false; }
}

export function approvedVaccine(ctx, rule) {
  try { return pinned(ctx, receipt(evidence(ctx, rule)).approval); } catch { return false; }
}

export function saveVaccineDraft(ctx, rule) {
  const proof = evidence(ctx, rule), text = render(proof.fields, rule.runId);
  for (const dir of [join(proof.workspace, '.lazyel'), dirname(proof.file)]) {
    try { mkdirSync(dir, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    if (!lstatSync(dir).isDirectory() || realpathSync(dir) !== dir) invalid();
  }
  // Exclusive creation leaves the original run ID and exact pinned bytes untouched on recurrence.
  try { writeFileSync(proof.file, text, { flag: 'wx', mode: 0o600 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  const result = receipt(proof);
  return { ...result, active: pinned(ctx, result.approval) };
}
