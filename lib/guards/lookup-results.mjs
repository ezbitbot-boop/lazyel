import { basename } from 'node:path';
import { commandName } from './destructive.mjs';
import { numericText } from './display-values.mjs';
import { searchTerms } from './query-topic.mjs';
import { messageRecords } from './message-records.mjs';

const COUNT = /(?<![\d.,-])(\d{1,3}(?:,\d{3})+|\d+)(?![\d.,]\d)\s*(건|회|줄|명|차례|matches?\b|lines?\b|times?\b|messages?\b)/gi;
const scalar = s => /^\d{1,15}$/.test(s) ? Number(s) : undefined;
const countFlag = args => args.some(s => /^-[a-zA-Z]*c|^--count(?:-matches)?$/.test(s));
function argumentsOf(args) {
  const terms = [], files = [];
  let pattern = true, options = true;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (options && arg === '--') { options = false; continue; }
    if (options && arg.startsWith('-')) {
      if (/^(?:-e|--regexp)$/.test(arg) && args[i + 1]) { terms.push(args[++i]); pattern = false; }
      else if (/^(?:-[mABCgt]|--(?:max-count|glob|type|include|exclude|context))$/.test(arg)) i++;
      continue;
    }
    if (pattern) terms.push(arg);
    else files.push(arg);
    pattern = false;
  }
  return { terms, files };
}

// A result is local to one invocation. Never pool integers across commands.
function lookup({ parsed, stdout, exit }) {
  if (!parsed?.length) return;
  const [first, pipe] = parsed;
  const [path, ...args] = first.argv;
  if (!path || !args.length) return;
  const tool = commandName(path);
  const lines = stdout.trim() ? stdout.trim().split(/\r?\n/) : [];
  if (/^(?:[ef]?grep|rg)$/.test(tool)) {
    const { terms, files } = argumentsOf(args);
    if (!terms.length) return;
    const counter = countFlag(args) || (pipe?.argv[0] === 'wc' && pipe.argv.includes('-l'));
    const count = exit === 1 && !lines.length ? 0 : counter && lines.length === 1 ? scalar(lines[0].replace(/^.*:/, '')) : undefined;
    return { terms, files, count, ok: exit === 0 || (exit === 1 && (!lines.length || count === 0)), lines, counter };
  }
  if (tool === 'wc' && args.some(a => /^(?:-l|--lines)$/.test(a)) && lines.length === 1) {
    const parts = /^(\d+)\s*(.*)$/.exec(lines[0]);
    const file = parts?.[2] || args.find(a => !a.startsWith('-')) || first.redirs.find(r => r.op === '<')?.target;
    return { files: file ? [file] : [], terms: [], count: scalar(parts?.[1]), ok: exit === 0, lines, counter: true };
  }
  if (!/^(?:sqlite3|psql|mysql)$/.test(tool)) return;
  const sql = args.find(a => /\bselect\b/i.test(a));
  const table = sql && /\bfrom\s+[`"]?([\w.]+)/i.exec(sql)?.[1];
  if (!table) return;
  const terms = searchTerms(sql);
  const counter = /^\s*select\s+count\s*\([^)]*\)(?:\s+(?:as\s+)?\w+)?\s+from\b/i.test(sql) && !/\bgroup\s+by\b/i.test(sql);
  const values = lines.map(l => scalar(l.trim())).filter(v => v !== undefined);
  return { files: [table], terms, count: counter && values.length === 1 ? values[0] : undefined,
    ok: exit === 0, lines, counter, sql };
}

function relevant(results, text) {
  const matches = results.filter(r => r.terms.some(t => text.includes(t)));
  const pool = matches.length ? matches : results;
  const scoped = pool.filter(r => r.files.some(f => text.includes(f) || text.includes(basename(f))));
  if (scoped.length) return scoped;
  if (matches.length || pool.length === 1) return pool;
  return [];
}

function searchWords(text) {
  const words = new Set();
  for (const m of text.matchAll(/[“‘"'「`]([^”’"'」`\n]{1,100})[”’"'」`]|([\p{L}\d_-]{2,60}?)(?:이|가|을|를|의|와|과)?\s*(?:들어간|포함|검색|언급|찾아)/gu)) {
    const word = m[1] || m[2];
    if (word && !/^(?:메시지|대화|문서|관련|모든|전체|내용|키워드|검색어|다시|모두)$/.test(word)) words.add(word);
    if (words.size >= 16) break;
  }
  return [...words];
}

function indexHits(result, deadline) {
  const files = new Map(), speakers = new Map(), distinct = new Set();
  for (const line of result.lines) {
    if (Date.now() > deadline) return;
    if (!line.trim()) continue;
    const hit = /^([^:\n]{1,512}):(\d+):\s?(.*)$/.exec(line);
    const file = hit?.[1] ?? result.files[0];
    const key = hit ? `${file}:${hit[2]}` : line;
    if (distinct.has(key)) continue;
    distinct.add(key);
    if (!files.has(file)) files.set(file, []);
    files.get(file).push(hit?.[3] ?? line.replace(/^\d+:/, ''));
  }
  for (const [file, hits] of files) {
    const bySpeaker = new Map();
    for (const row of messageRecords(hits.join('\n'), deadline)) if (row) {
      bySpeaker.set(row.speaker, (bySpeaker.get(row.speaker) ?? 0) + 1);
      speakers.set(row.speaker, (speakers.get(row.speaker) ?? 0) + 1);
    }
    files.set(file, { count: hits.length, speakers: bySpeaker });
  }
  return { files, speakers, count: distinct.size };
}

function derived(result, clause, deadline) {
  if (!result.ok || result.sql || result.counter) return result.ok ? result.count : undefined;
  const hits = result.hits ??= indexHits(result, deadline);
  if (!hits) return;
  let group = hits;
  for (const [path, part] of hits.files) {
    if (path && (clause.includes(path) || clause.includes(basename(path)))) group = part;
  }
  const label = clause.replace(/\s/g, '').toLowerCase();
  for (const [name, count] of group.speakers) if (label.includes(name)) return count;
  if (/보낸|보냈|작성한|발신|발화자|sent by/i.test(clause)) return;
  return group.count;
}

function fromFiles(sources, term, deadline) {
  const results = [];
  for (const { name, text } of sources) {
    if (Date.now() > deadline) break;
    const lines = [];
    for (const [i, row] of text.split(/\r?\n/).entries()) {
      if (row.includes(term)) lines.push(`${name}:${i + 1}:${row.replace(/^\d+: /, '')}`);
    }
    results.push({ files: [name], terms: [term], lines, ok: true });
  }
  return results;
}

export function lookupFindings({ lines, commands, request, sources, verified, deadline }) {
  const results = [], findings = [];
  for (const c of commands) {
    if (Date.now() > deadline) return findings;
    const r = lookup(c);
    if (r) results.push(r);
  }
  const cache = new Map();
  const prompts = searchWords(request);
  let context = [];
  for (const [i, raw] of lines.entries()) {
    if (Date.now() > deadline || findings.length >= 100) break;
    if (!raw || /[?？]$|미확인|확인 불가|가정|계획|목표|예시/.test(raw)) continue;
    const text = numericText(raw.replace(/`[^`]*`/g, s => s.slice(1, -1)));
    const counts = [...text.matchAll(COUNT)];
    if (!counts.length || counts.length > 64) continue;
    let start = 0, proved = 0;
    for (const match of counts) {
      const clause = text.slice(start, match.index);
      start = match.index + match[0].length;
      const total = /합계|총합|모두|전체|total/i.test(clause);
      const mentioned = results.some(r => r.terms.some(t => clause.includes(t)) || r.files.some(f => clause.includes(basename(f))));
      let candidates = mentioned ? relevant(results, clause) : total ? results : context;
      if (!candidates.length) candidates = relevant(results, request);
      if (!candidates.length && sources.length && /검색|포함|들어간|언급|일치|찾아|matches|contain/i.test(`${request} ${text}`)) {
        const words = searchWords(clause);
        const term = words.length === 1 ? words[0] : prompts.length === 1 ? prompts[0] : null;
        if (term && cache.size < 16) {
          if (!cache.has(term)) cache.set(term, fromFiles(sources, term, deadline));
          candidates = cache.get(term);
        }
      }
      if (!candidates.length) continue;
      context = candidates;
      const values = candidates.map(r => derived(r, clause, deadline));
      if (values.includes(undefined)) continue;
      const files = new Set(candidates.flatMap(r => r.files));
      const sum = total && files.size === candidates.length && candidates.every(r => r.files.length === 1);
      if (!sum && values.some(n => n !== values[0])) continue;
      const expected = sum ? values.reduce((a, b) => a + b, 0) : values[0];
      if (expected !== Number(match[1].replaceAll(',', ''))) {
        findings.push({ line: i + 1, rule: 'lookup-count' });
        break;
      }
      proved++;
    }
    if (proved === counts.length && !/\d|\[source:/.test(text.replace(COUNT, ''))) verified?.add(i + 1);
  }
  return findings;
}
