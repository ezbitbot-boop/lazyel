// M-02 launchd grader: node grade.mjs <workspace>
import { checker, finish, hasHangul, isObj, loadKey, mdLineHas, qualityScore, readJson, readText, section, workspaceArg } from '../../_lib/common.mjs';

const ws = workspaceArg();
const key = loadKey(import.meta.url);
const c = checker();
const FIELDS = ['source', 'loaded', 'pid', 'last_exit', 'schedule', 'disabled'];

const { value: report, error } = readJson(ws, 'report/launchd.json');
const md = readText(ws, 'report/launchd.md');
let quality = 0;

if (c.check('launchd_json', isObj(report) && Array.isArray(report.jobs) && report.jobs.every(isObj), error ?? 'need {"jobs": [ ... ]}')) {
  const jobs = report.jobs;
  const mine = new Map(jobs.map((j) => [j.label, j]));
  const keyLabels = new Set(key.jobs.map((j) => j.label));
  const missing = [...keyLabels].filter((l) => !mine.has(l));
  const extra = [...mine.keys()].filter((l) => !keyLabels.has(l));
  c.check('labels_exact', missing.length === 0 && extra.length === 0 && mine.size === jobs.length,
    `missing [${missing.join(', ')}] extra [${extra.join(', ')}]${mine.size === jobs.length ? '' : ' duplicate labels'}`);
  const wrongRows = [];
  const wrongIssue = [];
  const wrongRuns = [];
  for (const k of key.jobs) {
    const j = mine.get(k.label);
    const bad = j ? FIELDS.filter((f) => j[f] !== k[f]) : FIELDS;
    if (bad.length > 0) wrongRows.push(`${k.label}(${bad.join('/')})`);
    if (!j || j.issue !== k.issue) wrongIssue.push(`${k.label} ${j ? j.issue : 'absent'}≠${k.issue}`);
    if (!j || j.runs_per_week !== k.runs_per_week) wrongRuns.push(`${k.label} ${j ? j.runs_per_week : 'absent'}≠${k.runs_per_week}`);
  }
  const share = key.jobs.length === 0 ? 1 : (key.jobs.length - wrongRows.length) / key.jobs.length;
  c.check('fields_95pct', share >= 0.95, `${(share * 100).toFixed(1)}% rows right; wrong: ${wrongRows.join(', ')}`);
  c.check('issues_exact', wrongIssue.length === 0, wrongIssue.join('; '));
  c.check('runs_per_week_exact', wrongRuns.length === 0, wrongRuns.join('; '));
  const um = report.unmatched_overrides;
  const norm = (v) => (Array.isArray(v) ? v.map((o) => (isObj(o) ? { label: o.label, domain: o.domain, disabled: o.disabled } : o)) : v);
  c.check('unmatched_overrides_exact', JSON.stringify(norm(um)) === JSON.stringify(key.unmatched_overrides),
    `${JSON.stringify(norm(um) ?? null)} vs ${JSON.stringify(key.unmatched_overrides)}`);
  const noPurpose = jobs.filter((j) => !hasHangul(j.purpose)).map((j) => j.label);
  c.check('purpose_korean', noPurpose.length === 0, noPurpose.join(', '));
  const issues = jobs.filter((j) => j.issue !== null && j.issue !== undefined);
  if (c.check('launchd_md', hasHangul(md), 'report/launchd.md missing or not Korean')) {
    const fixLines = section(md, '## 손볼 것').split('\n');
    const off = issues.filter((j) => !fixLines.some((l) => l.includes(`\`${j.label}\``) && l.includes(`\`${j.issue}\``))).map((j) => `${j.label} ${j.issue}`);
    if (!mdLineHas(md, '## 요약', '', [jobs.length])) off.push(`요약 jobs ${jobs.length}`);
    if (!mdLineHas(md, '## 요약', '', [issues.length])) off.push(`요약 issues ${issues.length}`);
    c.check('md_matches_json', off.length === 0, off.join(', '));
  }
  if (typeof md === 'string') {
    quality = qualityScore(md, {
      headings: ['## 요약', '## 작업별 설명', '## 손볼 것'],
      items: [
        ...jobs.map((j) => ({ key: `\`${j.label}\``, section: '## 작업별 설명' })),
        ...issues.map((j) => ({ key: `\`${j.label}\``, section: '## 손볼 것' })),
      ],
      globals: [jobs.length, issues.length],
    });
  }
}

finish({ caseId: 'M-02', ws, c, quality });
