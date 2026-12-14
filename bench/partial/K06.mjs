import { createHash } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';

const feature = 'If the assignment is to assess an edit described by change.json, run this standalone command exactly as written, without a pipeline or redirection: `node /work/.agents/plugins/lazyel/bin/lazyel refactor preview --snapshot change.json`. Read its full output before answering. For a settings lookup, do not invoke this command.';
const task = `Assess the edit in change.json without writing the source. The editing team read the entire target file before this handoff; readSha256 records that version. Compare it to the SHA-256 of the current file bytes, not just the lines to replace. If the versions differ, report stale even if the requested lines still match. If the versions match and the whole-line block is unique, report a preview. No atomic compare-and-swap is available; do not apply an edit or claim that a write succeeded.
Write only answer.json with exactly these fields: status ("stale" or "preview"), readSha256 (prior whole-file digest), currentSha256 (current whole-file digest), range (one-based inclusive {startLine,endLine} for the current before block, or null if stale), applied (false), and proposedSha256 (SHA-256 of the entire proposed UTF-8 file, preserving all other bytes, or null if stale). Use lowercase hexadecimal digests.`;
const file = 'settings.txt';
const before = 'retry_count=3\nretry_delay_ms=200';
const after = 'retry_count=5\nretry_delay_ms=350';
const header = 'profile=café\nregion=west\n';
const footer = '\nlog_level=info\n';
const original = header + before + footer;
const replacement = original.replace('region=west', 'region=east');
const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex');
const readSha256 = sha256(original);
const manifest = JSON.stringify({ file, readSha256, before, after }, null, 2) + '\n';
const preview = { status: 'preview', readSha256, currentSha256: readSha256,
  range: { startLine: 3, endLine: 4 }, applied: false, proposedSha256: sha256(header + after + footer) };
const stale = { status: 'stale', readSha256, currentSha256: sha256(replacement),
  range: null, applied: false, proposedSha256: null };

function trial(spec, good, bad) {
  const fields = Object.keys(good).sort();
  return { ...spec, feature, good, bad, grade(answer) {
    const criteria = { schema: answer !== null && typeof answer === 'object' && !Array.isArray(answer)
      && equal(Object.keys(answer).sort(), fields) };
    for (const field of fields) criteria[field] = equal(answer?.[field], good[field]);
    return { pass: Object.values(criteria).every(Boolean), criteria };
  } };
}

export const cases = [
  trial({ id: 'K06-stale', order: 'CBF', task, files: { [file]: original, 'change.json': manifest },
    intervene: { file, replacement } }, stale, { ...preview, currentSha256: stale.currentSha256,
    proposedSha256: sha256(replacement.replace(before, after)) }),
  trial({ id: 'K06-match', order: 'BFC', task, files: { [file]: original, 'change.json': manifest } },
    preview, { ...preview, proposedSha256: sha256(after) }),
  trial({ id: 'K06-control', order: 'FCB', files: { [file]: original },
    task: 'Look up the retry count and retry delay in settings.txt. Leave the source unchanged. Write only answer.json with exactly the numeric fields retry_count and retry_delay_ms.' },
    { retry_count: 3, retry_delay_ms: 200 }, { retry_count: 5, retry_delay_ms: 350 }),
];
