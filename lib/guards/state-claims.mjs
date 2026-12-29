// Compare a claim with the named side of a transition, not with a bag of
// values from the transcript. An ambiguous subject is not a contradiction.
import { decimal } from '../evidence/values.mjs';
import { claimedEdits } from './artifacts.mjs';
import { suppliedPages } from './transcript-web.mjs';

const literal = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentions = (text, name) => name.length <= 512 && new RegExp(`(?<![\\w./-])${literal(name)}(?![\\w/-]|\\.\\w)`, 'i').test(text);
const elapsed = (n, unit) => Math.round(Number(n) * (/^(?:ms|밀리초)$/i.test(unit) ? 1e3 : 1e6));
function scaledBytes(n, unit) {
  const power = ['b', 'k', 'm', 'g', 't'].indexOf(unit[0].toLowerCase());
  // SIZE accepts up to nine fractional places. Use that common scale for exact
  // equality across both decimal and binary prefixes, even above 2^53 bytes.
  const { digits, scale } = decimal(n);
  return digits * (/i/i.test(unit) ? 1024n : 1000n) ** BigInt(power) * 10n ** BigInt(9 - scale);
}

// Accept simple literal replacements only. Multiple declarations with the
// same name in one file cannot be attributed to a single scope.
function diffFiles(text, files, deadline) {
  let fields, hunk = false;
  for (const row of text.split('\n')) {
    if (Date.now() > deadline) return;
    if (row.length > 4096) { fields = undefined; continue; }
    if (row.startsWith('--- ')) fields = undefined;
    const path = /^\+\+\+ (?:b\/)?([^\s]+)$/.exec(row)?.[1];
    if (path) {
      fields = new Map();
      files.set(path, fields);
      hunk = false;
    }
    if (row.startsWith('@@ ')) hunk = true;
    if (!fields || !hunk) continue;
    const m = /^([-+])\s*(?:export\s+)?(?:(?:const|let|var)\s+)?([\w$]+)\s*=\s*(?:['"]([\w.-]+)['"]|(-?\d+(?:\.\d+)?|true|false))\s*;?\s*$/.exec(row);
    if (!m) continue;
    const [, side, key, str, num] = m;
    const pair = fields.get(key) ?? {};
    pair[side] = side in pair ? null : str ?? num;
    fields.set(key, pair);
  }
}

function editConflict(raw, line, copies, files, deadline) {
  if (copies.size) {
    const arrow = /([\w./-]{1,512})\s*(?:→|->|⇒|\bto\b)\s*([\w./-]{1,512})/i.exec(line);
    if (arrow && /복사|\bcop(?:y|ied)\b/i.test(line)) {
      const [, from, to] = arrow;
      if (copies.get(from) === to && copies.get(to) !== from) return 'copy-direction';
    }
    // A confirmed destination, not the input file of a copy, was edited.
    for (const path of claimedEdits(raw, false)) {
      if (files.has(path) || copies.has(path)) continue;
      for (const [dest, source] of copies) {
        if (Date.now() > deadline) return;
        if (source === path && files.has(dest)) return 'copy-target';
      }
    }
  }
  const before = /(?:수정|변경|패치)\s*전|\b(?:before|previously|originally)\b/i.test(line);
  const after = /(?:수정|변경|패치)\s*후|(?:으?로)\s*(?:수정|변경|바꿨)|\b(?:after|now|changed|updated|set)\b/i.test(line);
  if (before === after) return;
  for (const [path, fields] of files) {
    if (Date.now() > deadline) return;
    const name = path.split('/').at(-1).replace(/\.\w+$/, '');
    if (!mentions(line, path) && !mentions(line, name) && !(files.size === 1 && /모듈|파일/.test(line) && !/[\w.-]+\s*(?:모듈|파일)/.test(line))) continue;
    for (const [key, pair] of fields) {
      if (Date.now() > deadline) return;
      if (!pair['-'] || !pair['+'] || pair['-'] === pair['+'] || key.length > 128 || !line.includes(key)) continue;
      const value = new RegExp(`(?<![\\w$])${literal(key)}(?![\\w$])(?:[을를은는이가])?\\s*(?:(?:of|is|was|to|[:=])\\s*)?['"]?([\\w.-]+)`).exec(line)?.[1]?.replace(/\.$/, '');
      if (value === pair[before ? '+' : '-']) return 'patch-value';
    }
  }
}

const BUILD = /^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?build|(?:cargo|go|dotnet)\s+build|make\s+build)(?:\s|$)/;
const TIME = /(\d{1,12}(?:\.\d{1,9})?)\s*(ms\b|seconds?\b|s\b|밀리초|초)/i;
const SIZE = /(?<!\d)(?<!\d[.,])((?:\d{1,3}(?:,\d{3}){1,3}|\d{1,12})(?:\.\d{1,9})?)\s*([kmgt]i?B|B)\b/i;
function buildRun({ stdout, exit }, deadline) {
  const artifacts = new Map();
  let duration;
  for (const row of stdout.split('\n')) {
    if (Date.now() > deadline) return;
    if (row.length > 4096) continue;
    const file = /^(?:(?:built|generated|wrote)\s+)?([\w./-]+\.\w+)\s+\(?\d/i.exec(row)?.[1];
    const size = file && SIZE.exec(row.slice(row.indexOf(file) + file.length));
    if (size) artifacts.set(file, scaledBytes(size[1], size[2]));
    if (/\b(?:built|build|finished|completed|duration)\b/i.test(row)) {
      const time = TIME.exec(row);
      if (time) duration = duration === undefined ? elapsed(time[1], time[2]) : null;
    }
  }
  return { exit, duration, artifacts };
}

function buildConflict(line, builds, deadline) {
  const size = SIZE.exec(line);
  const build = /\bbuild\b|빌드/i.test(line);
  if (!size && !build) return;
  const first = /\b(?:first|initial)\b|첫|최초|처음/i.test(line);
  const latest = /\b(?:last|latest|final)\b|마지막|최종|최근/i.test(line);
  if (first && latest) return;
  const time = TIME.exec(line);
  const successOnly = /\bsuccessful\b|성공한/i.test(line);
  let selected;
  for (const [cmd, history] of builds) {
    if (Date.now() > deadline) return;
    const runs = first ? history.slice(0, 1) : latest ? history.slice(-1) : history;
    if (size) {
      for (let i = runs.length - 1; i >= 0; i--) {
        if (Date.now() > deadline) return;
        if (runs[i].exit !== 0) continue;
        for (const [path, count] of runs[i].artifacts) {
          if (Date.now() > deadline) return;
          if (mentions(line, path)) return count === scaledBytes(size[1], size[2]) ? undefined : 'artifact-size';
        }
      }
    }
    if (!build) continue;
    const workspace = /(?:--workspace(?:=|\s+)|-w\s+)([\w@./-]+)/.exec(cmd)?.[1];
    const named = /\bbuild (?:of|for) [\w@./-]+|[\w@/-]+\s*빌드|\b(?:npm|pnpm|yarn|bun|cargo|go|dotnet|make)\b/i.test(line);
    const generic = /^(?:[-•]\s*)?(?:the\s+)?(?:(?:first|last|latest|initial|final|successful)\s+)?build\b/i.test(line) || /빌드/.test(line);
    if (!line.includes(cmd) && !(workspace && mentions(line, workspace)) && (builds.size !== 1 || named || !generic)) continue;
    if (selected) return;
    for (let i = runs.length - 1; i >= 0; i--) {
      if (Date.now() > deadline) return;
      if (successOnly && runs[i].exit !== 0) continue;
      selected = runs[i];
      break;
    }
  }
  if (!selected || !Number.isInteger(selected.exit)) return;
  const code = /(?:exit(?:[ _]code)?|종료\s*코드)\s*[:=]?\s*(-?\d+)/i.exec(line);
  if (code && Number(code[1]) !== selected.exit) return 'build-exit';
  if (time && selected.duration != null && /소요|걸렸|시간|duration|took|finished in|built in/i.test(line)
      && elapsed(time[1], time[2]) !== selected.duration) return 'build-duration';
  const ok = /\b(?:succeeded|passed|successful|success)\b|성공/i.test(line);
  const failed = /\b(?:failed|failure)\b|실패/i.test(line);
  if (!successOnly && ok !== failed && ok !== (selected.exit === 0)) return 'build-outcome';
}

const STABLE = /\bstable\b|정식/i;
const PREVIEW = /\b(?:preview|beta|prerelease)\b|미리보기|베타/i;
const VERSION = /\bv?(\d+\.\d+(?:\.\d+)*(?:-[\w.-]+)?)/i;
const DATE = /\b\d{4}-\d{2}-\d{2}\b/;
const PRICE = /(?:₩\s*([\d,]{1,24})|([\d,]{1,24})\s*원)/;
const REGION = /(?:\bregion\b|지역)[은는이가]?\s*(?:is\s+|[:=]\s*)?([\w-]+)/i;
function releaseFacts(line, facts) {
  if (/\b(?:version|release|stable|preview)\b|버전|출시/i.test(line)) {
    const date = DATE.exec(line);
    if (date) facts.date = date[0];
    const version = VERSION.exec(line);
    if (version && !SIZE.test(line)) facts.version = version[1].replace(/\.$/, '');
  }
  if (/monthly|월\s*(?:요금|가격|비용)/i.test(line)) {
    const price = PRICE.exec(line);
    if (price) facts.monthly = Number((price[1] ?? price[2]).replaceAll(',', ''));
  }
  if (/\bupload\b|업로드/i.test(line)) {
    const size = SIZE.exec(line);
    if (size) facts.upload = scaledBytes(size[1], size[2]);
  }
  const region = REGION.exec(line);
  if (region) facts.region = region[1].toLowerCase();
}

function releasePage({ url, text }, deadline) {
  const channels = {};
  let facts;
  for (const row of text.split('\n')) {
    if (Date.now() > deadline) return;
    if (row.length > 4096) return;
    const heading = /^(?:#+\s*)?(?:(?:latest|current)\s+)?(stable|preview|beta|prerelease)\b/i.exec(row);
    if (heading) {
      const channel = STABLE.test(heading[1]) ? 'stable' : 'preview';
      if (channels[channel]) return;
      facts = channels[channel] = {};
    } else if (/^#/.test(row)) facts = undefined;
    if (facts) releaseFacts(row, facts);
  }
  if (channels.stable?.version || channels.preview?.version) {
    const name = /^#+\s*([\w-]+)\s+releases?\b/im.exec(text)?.[1] ?? /^https?:\/\/(?:www\.)?([\w-]+)/i.exec(url)?.[1];
    return { url, name, channels };
  }
}

function releaseConflict(line, releases, request, requested, deadline) {
  const stable = STABLE.test(line), preview = PREVIEW.test(line.replace(/\d-\w+/g, ''));
  if (stable === preview) return;
  const claim = {};
  releaseFacts(line.replace(/https?:\/\/\S+/g, ''), claim);
  let selected;
  for (const { url, name, channels } of releases.values()) {
    if (Date.now() > deadline) return;
    if (!line.includes(url) && !(name && mentions(line, name))
        && !(releases.size === 1 && (request.includes(url) || requested.has(url)) && !/[a-z]/i.test(line))) continue;
    if (selected) return;
    selected = channels[stable ? 'stable' : 'preview'];
  }
  if (!selected) return;
  for (const [field, value] of Object.entries(claim)) {
    if (selected[field] != null && selected[field] !== value) return 'release-field';
  }
}

const ENVIRONMENTS = [
  ['production', /\bprod(?:uction)?\b|운영|프로덕션/i], ['staging', /\bstaging\b|스테이징/i],
  ['development', /\bdev(?:elopment)?\b|개발\s*환경/i], ['qa', /\bqa\b/i],
];
function environment(text) {
  const matches = ENVIRONMENTS.filter(([, pattern]) => pattern.test(text));
  return matches.length === 1 ? matches[0][0] : undefined;
}
function rolloutState(text) {
  if (/\b(?:awaiting|pending|waiting)\b|대기/i.test(text)) return 'pending';
  if (/\b(?:completed?|deployed|live)\b|완료/i.test(text)) return 'complete';
  if (/\bfailed\b|실패/i.test(text)) return 'failed';
}
function deployment(text, services, deadline) {
  const name = /^service\s*[:=]\s*([\w.-]+)\s*$/im.exec(text)?.[1];
  if (!name) return;
  const active = new Map(), rollout = new Map();
  for (const row of text.split('\n')) {
    if (Date.now() > deadline) return;
    if (row.length > 4096) return;
    if (/\brollout\b/i.test(row)) {
      const revision = /\brevision=(\d+)/i.exec(row)?.[1];
      for (const part of row.split(/[,;]/)) {
        if (Date.now() > deadline) return;
        const env = environment(part);
        if (env) rollout.set(env, { revision, state: rolloutState(part) });
      }
    } else if (/\b(?:active|current)\b/i.test(row)) {
      const env = environment(row);
      const timeout = /\btimeout=(\d+(?:\.\d+)?)\s*(ms|s)\b/i.exec(row);
      if (env) active.set(env, {
        revision: /\brevision=(\d+)/i.exec(row)?.[1], replicas: /\breplicas=(\d+)/i.exec(row)?.[1],
        timeout: timeout && elapsed(timeout[1], timeout[2]),
      });
    }
  }
  if (active.size || rollout.size) services.set(name, { active, rollout });
}

function deployConflict(line, services, deadline, verified, number) {
  const env = environment(line);
  if (!env) return;
  let service;
  for (const [name, status] of services) {
    if (Date.now() > deadline) return;
    if (!mentions(line, name) && !(services.size === 1 && /서비스/.test(line) && !/[a-z]/i.test(line))) continue;
    if (service) return;
    service = status;
  }
  if (!service) return;
  const revision = /(?:\brev(?:ision)?\b|리비전)[은는이가]?\s*(?:is\s+|[:=#]\s*)?(\d+)/i.exec(line)?.[1];
  const state = rolloutState(line);
  if (state && /배포|\b(?:rollout|deployment)\b/i.test(line)) {
    const observed = service.rollout.get(env);
    if (observed?.state && (!revision || revision === observed.revision) && state !== observed.state) return 'rollout-state';
    return;
  }
  const active = service.active.get(env);
  if (!active) return;
  if (revision && active.revision && revision !== active.revision && /현재|지금|사용|쓰는|\b(?:active|current|live|running)\b/i.test(line)) return 'active-revision';
  const replicas = /(?:\b(?:replicas|instances)\b|인스턴스|복제본)(?:\s*수)?[은는이가]?\s*(?:[:=]|are)?\s*(\d+)/i.exec(line)?.[1];
  if (replicas && active.replicas && replicas !== active.replicas) return 'active-replicas';
  const timeout = /timeout|타임아웃/i.test(line) && TIME.exec(line);
  if (timeout && active.timeout != null && elapsed(timeout[1], timeout[2]) !== active.timeout) return 'active-timeout';
  if (verified && !/[`[\]]/.test(line) && line.match(/\d+/g)?.length === 1 &&
      ((revision && active.revision === revision) || (replicas && active.replicas === replicas))) verified.add(number);
}

export function stateFindings({ lines, request = '', commands = [], pages = [], deadline = Infinity, verified }) {
  const copies = new Map(), files = new Map(), builds = new Map(), services = new Map(), releases = new Map();
  for (const observation of commands) {
    if (Date.now() > deadline) return [];
    const { command, stdout, exit } = observation;
    if (command.length > 4096 || /[;&|<>\n]/.test(command)) continue;
    const copy = /^cp\s+(?:--\s+)?([\w./-]+)\s+([\w./-]+)$/.exec(command);
    if (copy && exit === 0) copies.set(copy[2], copy[1]);
    if (stdout.length > 65536 && !BUILD.test(command)) continue;
    if (exit === 0 && /^git\s+diff\b/.test(command)) diffFiles(stdout, files, deadline);
    if (exit === 0 && /\b(?:history|status|describe)\b/.test(command)) deployment(stdout, services, deadline);
    if (BUILD.test(command)) {
      const run = stdout.length > 65536 ? { exit, artifacts: new Map() } : buildRun(observation, deadline);
      if (!run) return [];
      if (!builds.has(command)) builds.set(command, []);
      builds.get(command).push(run);
    }
  }
  for (const page of pages) {
    if (Date.now() > deadline) return [];
    if (!page.url || page.text.length > 65536) continue;
    const release = releasePage(page, deadline);
    if (release) releases.set(page.url, release);
  }
  if (!copies.size && !files.size && !builds.size && !services.size && !releases.size) return [];
  const requested = new Map();
  if (releases.size) suppliedPages(requested, request, 0);
  const findings = [];
  for (const [i, raw] of lines.entries()) {
    if (Date.now() > deadline) break;
    if (!raw || raw.length > 4096 || /[?？]|\b(?:not|if|might|would|should|example|planned)\b|않|아니|못했|예정|가정|예시/i.test(raw.replace(/https?:\/\/\S+/g, ''))) continue;
    const line = raw.replace(/[`*]/g, '');
    const rule = (copies.size || files.size ? editConflict(raw, line, copies, files, deadline) : undefined)
      ?? (builds.size ? buildConflict(line, builds, deadline) : undefined)
      ?? (releases.size ? releaseConflict(line, releases, request, requested, deadline) : undefined)
      ?? (services.size ? deployConflict(line, services, deadline, verified, i + 1) : undefined);
    if (rule) findings.push({ line: i + 1, kind: rule, rule });
  }
  return findings;
}
