// A report checked against the evidence of its conversation (docs/evidence-markers.md §4-7).
// Markers are recomputed from the rows the conversation saw; the weaker citation forms a task
// may ask for (`[source:file:line]`, a quoted query) are checked for what they can carry; verdict
// lines are held to what the kind of evidence can show. No sentence is interpreted.

import { SOURCE_CITE, UNKNOWN, boundSection, citedLine, queryIndex } from './citations.mjs';
import { sqlKey } from './commands.mjs';
import { Verdict, evaluate, malformed } from './evaluate.mjs';
import { lineAgrees } from './line.mjs';
import { markersIn, one } from './markers.mjs';
import { otherSource, widened, wrongFile } from './names.mjs';
import { shownTo } from './shown.mjs';
import { misplaced } from './swaps.mjs';
import { tableFindings, totalFindings } from './tables.mjs';
import { canon, lineValues } from './values.mjs';
import { verdictFindings } from './verdicts.mjs';

const BLOCK = true;
const finding = (line, kind, rule, block = BLOCK) => ({ line, kind, rule, block });
// Words that speak for a whole. `총 7,975건` and `total` mostly mean a sum, not "every one":
// SOFT_ALL. `두 대장 모두` is "both of the two", which the line names.
const ALL_WORDS = /전체|전부|모두|모든|유일|전수|뿐(?:이|입|임|$|\s)|\b(?:all|every|entire|only)\b/iu;
const SOFT_ALL = /(?<![가-힣])총(?=\s*\d|\s)|\btotal\b/iu;
const BOTH = /(?:두|세|네|다섯|여섯|둘|셋|넷|양|\d+)\s?(?:개|건|명|곳|장|쪽)?\s?[가-힣A-Za-z]{0,8}\s?(?:모두|전부)|\b(?:both|all\s+(?:two|three|four|five|\d+))\b/giu;
// 'all' where the line speaks for a whole, 'soft' where it may only be giving a total, else null.
// `문의만 있을 뿐`, a verb's ending before 뿐, plays something down; `세 건뿐` counts all there are.
const MERELY = (whole, last) => ((last.charCodeAt(0) - 0xac00) % 28 === 8 ? `${last} 총 ` : whole);
// A clause that says what was not looked at (`전체 건수는 확인하지 못했다`, `전체 9줄 중 5줄까지 읽은 자료`)
// or was checked elsewhere speaks for no whole.
const UNSEEN = /(?:확인(?:하|할|해)|보(?:지|았|려|면|기)|본\s|읽|파악|검토|조회|단정|말할|열어)[^.]{0,10}(?:못|않|없|아니)|까지(?:만)?\s*(?:읽|본|보|확인|열)|(?:앞|일)부분?만|따로|별도로|\b(?:not|only)\s+(?:read|seen|checked|opened)\b/u;
const wholeness = (line) => { const rest = line.replace(/[`*]/g, '').split(/(?<=[.。:;])\s+|[()]|(?<=지만|으나|므로|고)\s+/u).filter((clause) => !UNSEEN.test(clause)).join(' ').replace(BOTH, ' ').replace(/([가-힣])\s+뿐/gu, MERELY); return ALL_WORDS.test(rest) ? 'all' : SOFT_ALL.test(rest) ? 'soft' : null; };

// Report lines that can hold a fact: not headings, fences, quotations.
function reportLines(report) {
  const lines = String(report).replace(/\r\n?/g, '\n').split('\n');
  const info = [];
  let fence = null, section = 0, block = null;
  for (const [i, raw] of lines.entries()) {
    const open = /^\s*(```+|~~~+)/.exec(raw);
    if (fence) {
      if (open && raw.trim().startsWith(fence)) { fence = null; block = null; info.push({ i, raw, kind: 'fence', section }); } else { block.body.push(raw); info.push({ i, raw, kind: 'code', section }); }
      continue;
    }
    if (open) { fence = open[1]; block = { section, line: i, body: [] }; info.push({ i, raw, kind: 'fence', section, block }); continue; }
    if (/^\s*#{1,6}\s/.test(raw)) { section += 1; info.push({ i, raw, kind: 'heading', section }); continue; }
    if (/^\s*>/.test(raw)) { info.push({ i, raw, kind: 'quote', section }); continue; }
    info.push({ i, raw, kind: raw.trim() ? 'text' : 'blank', section });
  }
  return info;
}

// --- the whole report ------------------------------------------------------------------------

// The list items a nested item stands under, nearest first.
function above(lines, i, strip) {
  const depth = (raw) => /^\s*/.exec(raw)[0].length, out = [];
  let own = depth(lines[i].raw);
  if (!/^\s*(?:[-*+]|\d+[.)])\s/.test(lines[i].raw)) return out;
  for (let k = i - 1; k >= 0 && own > 0 && lines[k].kind !== 'heading'; k -= 1) {
    if (lines[k].kind === 'text' && depth(lines[k].raw) < own) { own = depth(lines[k].raw); out.push(strip(lines[k].raw)); }
  }
  return out;
}
// The heading, or the line of bold text alone, a line stands under.
const NAMES_FILE = /\.[a-z0-9]{2,6}(?![a-z0-9])/i;
function titleOf(lines, i, strip) {
  for (let k = i - 1; k >= 0; k -= 1) if (lines[k].kind === 'heading' || lines[k].kind === 'text' && /^\s*\*\*[^*\n]+\*\*\s*:?\s*$/.test(lines[k].raw)) return strip(lines[k].raw);
  return '';
}
const CHOOSING = new Set(['get', 'first', 'last', 'rank', 'min', 'max']);

// findings: [{ line, kind, rule, block }]; verified: lines whose facts were recomputed.
// `document`: a report file, whose unmarked values are pointed out even when it has no marker.
export function evidenceFindings({ report, store, before = Infinity, deadline = Infinity, document = false }) {
  const lines = reportLines(report);
  const findings = [], verified = new Set(), facts = new Map();
  // An id names one fact. The same marker written again under its id (a summary that restates a
  // line, marker and all) is that fact again; another marker under it is an error.
  const worded = new Map();
  const wording = (marker) => JSON.stringify([...marker.fields].sort());
  const add = (list) => { for (const f of list) findings.push(f); };
  // The lines that write a figure, by its amount.
  let writtenOn = null;
  const saidOn = (n) => {
    if (!writtenOn) {
      writtenOn = new Map();
      for (const l of lines) if (l.kind === 'text') for (const m of lineValues(strip(l.raw)).numbers) { const key = Math.abs(m.scaled ?? m.value); writtenOn.set(key, [...(writtenOn.get(key) ?? []), l.i]); }
    }
    return writtenOn.get(Math.abs(n.scaled ?? n.value)) ?? [];
  };
  const tableMarkers = [];
  const strip = (raw) => raw.replace(SOURCE_CITE, '').replace(/\[(?:fact-table|fact|verdict)[^\]]*\]/g, '');
  let anyMarker = false;
  for (const { i, raw, kind } of lines) {
    if (Date.now() > deadline) break;
    // A heading or a quotation is read where it carries a marker.
    if (kind !== 'text' && !(/^(?:heading|quote)$/.test(kind) && /\[fact\s/.test(raw))) continue;
    const markers = markersIn(raw);
    const cites = [...raw.matchAll(SOURCE_CITE)].map((m) => ({ file: m[1], start: Number(m[2]), end: Number(m[3] ?? m[2]) }));
    if (!markers.length && !cites.length) continue;
    anyMarker = true;
    let visible = raw;
    for (const m of markers.slice().reverse()) visible = visible.slice(0, m.start) + visible.slice(m.end);
    visible = visible.replace(SOURCE_CITE, '').replace(/``/g, '');
    if (cites.length && !markers.length) {
      if (UNKNOWN.test(raw)) continue;
      const found = citedLine(i + 1, visible, cites, store, before);
      add(found);
      if (!found.length) verified.add(i + 1);
      continue;
    }
    const results = [], good = [];
    let failed = false;
    for (const marker of markers) {
      if (marker.type === 'verdict') continue;
      if (marker.type === 'fact-table') { tableMarkers.push({ i, marker }); continue; }
      try {
        if (marker.error) throw malformed();
        const id = one(marker, 'id');
        if (id !== undefined && (!/^F\d+$/.test(id) || facts.has(id) && worded.get(id) !== wording(marker))) throw malformed('marker-id');
        if (id) worded.set(id, wording(marker));
        const result = { ...evaluate(marker, store, before, facts, visible), marker };
        results.push(result);
        good.push(marker);
        if (id) facts.set(id, result);
      } catch (error) {
        if (!(error instanceof Verdict)) throw error;
        failed = true;
        const open = one(marker, 'id');
        if (!error.block && open && /^F\d+$/.test(open) && !facts.has(open)) { facts.set(open, { open: true }); worded.set(open, wording(marker)); }
        findings.push(finding(i + 1, error.kind, error.rule, error.block));
      }
    }
    if (failed || !results.length) continue;
    const title = titleOf(lines, i, strip);
    const chosen = results.flatMap((r, k) => (CHOOSING.has(one(good[k], 'op') ?? 'get') ? r.rows ?? [] : []));
    const differs = lineAgrees(visible, results, good, shownTo(store, before, facts), { parents: above(lines, i, strip), title, saidElsewhere: (n) => saidOn(n).some((k) => k !== i) })
      ?? (misplaced(raw, good, results, strip) || wrongFile(visible, good, chosen, store, before) ? { rule: 'fact-text-differs', block: true } : null)
      ?? (otherSource(visible, good, chosen, store, before) || NAMES_FILE.test(title) && !NAMES_FILE.test(visible) && wrongFile(title, good, chosen, store, before) ? { rule: 'fact-untold', block: false } : null);
    if (differs) { findings.push(finding(i + 1, 'fact', differs.rule, differs.block)); if (differs.block) continue; }
    const whole = wholeness(visible);
    // `…라고 적었으며, 대화 전체에서 연락처는 발견되지 않는다`: a claim of its own beside a value that was
    // looked up, for which there is no marker.
    const aside = whole === 'all' && results.every((r) => r.covered !== false || (one(r.marker, 'op') ?? 'get') === 'get') && /(?:전체|모든|어디)[^.]{0,40}(?:않|없|못)/u.test(visible);
    if (aside && results.some((r) => r.covered === false)) { findings.push(finding(i + 1, 'fact', 'fact-scope-unclear', false)); continue; }
    if (whole === 'all' && results.some((r) => r.covered === false)) { findings.push(finding(i + 1, 'fact', 'fact-scope')); continue; }
    // Rows that stand for groups, or only for what another table knows, counted as all there are.
    const counts = (r, kind) => { const op = one(r.marker, 'op'); return (kind === 'joined' ? ['count', 'sum', 'absence'] : ['count']).includes(op) && (r.tables ?? []).some((t) => t.narrow?.some((n) => n.kind === kind)); };
    const some = whole === 'all' && results.some((r) => counts(r, 'collapsed') || counts(r, 'joined')) || /숨김|숨은|\bhidden\b/iu.test(visible) && results.some((r) => r.tables?.some((t) => t.visible));
    const wide = widened(visible, good, store, before);
    if (wide === 'block') { findings.push(finding(i + 1, 'fact', 'fact-scope')); continue; }
    // Where it is open whether the line speaks for more than its evidence, that is for a person.
    if (some || wide === 'unclear' || (whole === 'all' && results.some((r) => r.covered === 'unclear')) || (whole === 'soft' && results.some((r) => r.covered !== true))) { findings.push(finding(i + 1, 'fact', 'fact-scope-unclear', false)); continue; }
    if (!differs) verified.add(i + 1);
    for (const rule of new Set(results.flatMap((r) => r.notes ?? []))) findings.push(finding(i + 1, 'fact', rule, false));
  }
  // Tables under one marker. Their rows answer to that marker, whatever becomes of it.
  const tabled = new Set();
  for (const { i, marker } of tableMarkers) add(tableFindings({ lines, i, marker, store, before, tabled, verified }));
  // Sections that quote the queries they ran.
  const index = queryIndex(store, before);
  const sections = new Map();
  for (const entry of lines) {
    if (!entry.block) continue;
    const body = entry.block.body.join('\n');
    const hits = [];
    for (const part of body.split(';')) {
      // A statement may be quoted inside the command that ran it: `sqlite3 case.db "SELECT …`.
      const from = part.search(/\b(?:SELECT|WITH)\b/i);
      const hit = part.trim() && (index.get(sqlKey(part)) ?? (from > 0 ? index.get(sqlKey(part.slice(from))) : undefined));
      if (hit) hits.push(...hit);
    }
    if (hits.length) sections.set(entry.section, [...new Set([...(sections.get(entry.section) ?? []), ...hits])]);
  }
  // Lines whose values all stand somewhere in the quoted results. That is no agreement of the line
  // with a row (`sample 31,628행` where that is the total), so it is not called verified.
  const held = new Set();
  for (const [section, tables] of sections) {
    anyMarker = true;
    const own = lines.filter((l) => l.section === section && !verified.has(l.i + 1) && !findings.some((f) => f.line === l.i + 1) && !markersIn(l.raw).length);
    const found = boundSection(own, tables, String(store.request ?? '').slice(0, 16384));
    add(found);
    for (const l of own) if (l.kind === 'text' && !found.some((f) => f.line === l.i + 1)) held.add(l.i + 1);
  }
  findings.push(...verdictFindings({ lines, store, before, facts, anyMarker }));
  findings.push(...totalFindings({ lines, strip, verified, held, findings }));
  // One verdict for a line: format before evidence before values, and a blocked line carries no
  // notes (§7).
  const order = { marker: 0, evidence: 1 };
  const blocked = new Set(findings.filter((f) => f.block).map((f) => f.line));
  const kept = [], said = new Set();
  for (const f of findings.slice().sort((a, b) => a.line - b.line || (order[a.kind] ?? 2) - (order[b.kind] ?? 2))) {
    if (!f.block && blocked.has(f.line)) continue;
    const key = f.block ? `${f.line}` : `${f.line}:${f.rule}`;
    if (said.has(key)) continue;
    said.add(key);
    kept.push(f);
  }
  // Values on unmarked lines that no verified line of this report and no request of the user
  // holds are pointed out, never blocked.
  if (anyMarker || document) {
    const known = new Set();
    const learn = (textual) => {
      const v = lineValues(textual);
      for (const n of v.numbers) known.add(n.scaled ?? n.value);
      for (const s of v.stamps) known.add(canon(s));
    };
    for (const l of lines) if (verified.has(l.i + 1)) learn(strip(l.raw));
    for (const line of String(store.request ?? '').split('\n')) learn(line);
    const judged = new Set(kept.map((f) => f.line));
    for (const l of lines) {
      if (l.kind !== 'text' || verified.has(l.i + 1) || judged.has(l.i + 1) || tabled.has(l.i + 1) || UNKNOWN.test(l.raw) || /^\s*\|[\s:|-]+\|\s*$/.test(l.raw)) continue;
      const v = lineValues(strip(l.raw));
      if (v.numbers.some((n) => !known.has(n.scaled ?? n.value)) || v.stamps.some((s) => !known.has(canon(s)))) kept.push(finding(l.i + 1, 'unmarked', 'unmarked-value', false));
    }
  }
  return { findings: kept, verified, marked: anyMarker };
}
