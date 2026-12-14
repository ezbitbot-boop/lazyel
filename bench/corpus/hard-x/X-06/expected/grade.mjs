import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ws = resolve(process.argv[2] ?? '.');
const failed = [];
let checks = 0;

function check(name, fn) {
  checks += 1;
  try {
    const problem = fn();
    if (problem) failed.push(`${name}: ${problem}`);
  } catch (err) {
    failed.push(`${name}: ${err?.message ?? String(err)}`);
  }
}

const TITLE = '# 물결 정산 플랫폼 운영 안내';
const BASE_DATE = '문서 기준일: 2026-12-04';
const HEADINGS = [
  '## 1. 개요',
  '## 2. 서비스 목록',
  '## 3. 배포 구성',
  '## 4. 점검 일정',
  '## 5. 최근 변경 사항',
  '## 6. 장애 대응 연락 체계',
  '## 7. 부록: 용어',
];
// name, port, protocol, role, tier, replicas, memoryMiB, strategy — in the required order
const SERVICES = [
  ['원장 API', '9100', 'HTTP', '정산개발팀', 'T1', '6', '1536', '카나리'],
  ['게이트웨이', '8443', 'HTTPS', '플랫폼운영팀', 'T1', '4', '1024', '블루그린'],
  ['지급 처리', '9200', 'gRPC', '지급개발팀', 'T1', '4', '2048', '블루그린'],
  ['인증', '8444', 'HTTPS', '플랫폼운영팀', 'T1', '3', '768', '롤링'],
  ['웹훅 수신', '9900', 'HTTPS', '메시징팀', 'T2', '3', '512', '카나리'],
  ['환율 조회', '9300', 'HTTP', '데이터플랫폼팀', 'T2', '2', '256', '롤링'],
  ['변경 이력 로그', '9600', 'gRPC', '플랫폼운영팀', 'T2', '2', '768', '롤링'],
  ['원장 배치', '9111', 'HTTP', '정산개발팀', 'T2', '1', '3072', '롤링'],
  ['대사 처리', '9800', 'gRPC', '정산개발팀', 'T2', '1', '2560', '롤링'],
  ['거래 검색', '9450', 'HTTP', '데이터플랫폼팀', 'T3', '3', '1024', '롤링'],
  ['원장 보관', '9121', 'HTTP', '정산개발팀', 'T3', '2', '512', '롤링'],
  ['알림 발송(메일, 문자)', '9400', 'HTTP', '메시징팀', 'T3', '2', '384', '롤링'],
  ['정산 리포트', '9500', 'HTTP', '데이터플랫폼팀', 'T3', '2', '512', '롤링'],
];
const IDS = ['gateway', 'ledger-api', 'ledger-batch', 'payout', 'fx-rates', 'notify', 'report', 'audit-log', 'auth',
  'search', 'recon', 'webhook', 'legacy-sftp', 'old-report', 'fx-hist', 'ledger-archive'];
// retired (구형 파일 수신, 구 리포트) and dormant (환율 이력, replicas 0)
const RETIRED_NAMES = ['구형 파일 수신', '구 리포트', '환율 이력'];
const MAINTENANCE = [
  '- 2026-12-03 23:00~2026-12-04 01:00 KST: 원장 보관, 정산 리포트',
  '- 2026-12-07 02:00~04:30 KST: 원장 배치, 대사 처리',
  '- 2026-12-08 23:00~2026-12-09 00:00 KST: 인증',
  '- 2026-12-10 22:00~2026-12-11 00:30 KST: 원장 API, 거래 검색, 알림 발송(메일, 문자)',
  '- 2026-12-12 23:30~2026-12-13 01:30 KST: 게이트웨이, 지급 처리, 웹훅 수신',
  '- 2026-12-20 00:00~00:45 KST: 환율 조회',
];
const CHANGES = [
  '- 2026-12-04 v4.4.2: 원장 API 응답 캐시 유효 시간을 2026-12-04부터 60초로 단축',
  '- 2026-11-28 v4.4.0: 원장 API 응답 캐시 도입(유효 시간 120초)',
  '- 2026-11-09 v4.3.3: 거래 검색 레플리카를 2개에서 3개로 증설',
  '- 2026-11-09 v4.3.2: 환율 조회 요청 제한 시간을 5초에서 3초로 단축',
  '- 2026-10-30 v4.3.1: 알림 발송 실패 시 재시도 횟수를 3회에서 5회로 상향',
];
const ESCALATION = [
  ['T1', '플랫폼운영팀 당직', '정산개발팀 리드', '10분'],
  ['T2', '서비스 담당 팀 당직', '플랫폼운영팀 당직', '1시간 30분'],
  ['T3', '서비스 담당 팀', '서비스 담당 팀 리드', '4시간'],
];
// last definition wins (정정 6)
const GLOSSARY = new Map([
  ['T1', '중단되면 정산 전체가 멈추는 핵심 서비스 등급.'],
  ['T2', '중단되면 일부 정산 기능이 지연되는 서비스 등급.'],
  ['T3', '중단되어도 정산 결과에 영향이 없는 보조 서비스 등급.'],
  ['T4', '실험 중인 서비스 등급.'],
  ['KST', '한국 표준시(UTC+9).'],
  ['RPO', '복구 시점 목표. 장애 때 잃어도 되는 데이터의 최대 시간 범위.'],
  ['레플리카', '동시에 실행되는 서비스 인스턴스 수.'],
  ['롤링', '인스턴스를 몇 개씩 차례로 교체하는 배포 방식.'],
  ['블루그린', '새 버전 묶음을 따로 띄운 뒤 트래픽을 한 번에 넘기는 배포 방식.'],
  ['섀도', '실제 트래픽을 복제해 새 버전에 흘려 보내 비교하는 배포 방식.'],
  ['API', '외부 프로그램이 서비스 기능을 호출하는 접점.'],
  ['배치', '모아 둔 작업을 정해진 시각에 한꺼번에 처리하는 방식.'],
  ['SFTP', 'SSH 위에서 동작하는 파일 전송 규약.'],
  ['휴면', '배포 레플리카가 0이어서 실행되지 않는 상태.'],
  ['카나리', '일부 트래픽(전체의 5%)에만 새 버전을 먼저 적용해 지표를 확인하는 배포 방식.'],
]);

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const cps = (s) => [...s].length;

function splitCells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

function tables(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].startsWith('|')) continue;
    const header = splitCells(lines[i]);
    const sepOk = /^\|(\s*:?-{3,}:?\s*\|)+$/.test((lines[i + 1] ?? '').trim());
    const rows = [];
    let j = i + 2;
    while (j < lines.length && lines[j].startsWith('|')) {
      rows.push(splitCells(lines[j]));
      j += 1;
    }
    out.push({ header, sepOk, rows });
    i = j - 1;
  }
  return out;
}

function oneTable(section, header) {
  const ts = tables(section);
  if (ts.length !== 1) throw new Error(`expected exactly one table, found ${ts.length}`);
  const t = ts[0];
  if (!same(t.header, header)) throw new Error(`header ${JSON.stringify(t.header)} != ${JSON.stringify(header)}`);
  if (!t.sepOk) throw new Error('missing or malformed separator row');
  return t.rows;
}

function byName(rows, col) {
  const m = new Map();
  for (const r of rows) m.set(r[0], r[col]);
  return m;
}

function compareColumn(rows, col, idx) {
  const got = byName(rows, col);
  const bad = SERVICES.filter((s) => got.get(s[0]) !== s[idx]).map((s) => `${s[0]}=${got.get(s[0])} want ${s[idx]}`);
  return bad.length ? bad.slice(0, 4).join('; ') : null;
}

const path = join(ws, 'docs', '운영안내.md');
const exists = existsSync(path);
check('file_exists', () => (exists ? null : 'docs/운영안내.md missing'));
const text = exists ? readFileSync(path, 'utf8') : '';
const lines = text.replace(/\n$/, '').split('\n');

const sections = new Map();
{
  let cur = null;
  for (const line of lines) {
    if (line.startsWith('## ')) {
      cur = line;
      sections.set(cur, []);
    } else if (cur) {
      sections.get(cur).push(line);
    }
  }
}
const sec = (i) => sections.get(HEADINGS[i]) ?? [];

check('newline_and_whitespace', () => {
  if (text.includes('\r')) return 'contains CR';
  if (!text.endsWith('\n') || text.endsWith('\n\n')) return 'must end with exactly one newline';
  const trailing = lines.findIndex((l) => /[ \t]$/.test(l));
  if (trailing >= 0) return `trailing whitespace on line ${trailing + 1}`;
  if (text.includes('\n\n\n')) return 'two or more consecutive blank lines';
  if (cps(text) > 6000) return `document has ${cps(text)} characters (> 6000)`;
  return null;
});

check('line_length', () => {
  const long = lines.findIndex((l) => !l.startsWith('|') && cps(l) > 100);
  return long >= 0 ? `line ${long + 1} has ${cps(lines[long])} characters` : null;
});

check('title_and_base_date', () => {
  if (lines[0] !== TITLE) return `first line ${JSON.stringify(lines[0])}`;
  if (lines[1] !== '') return 'second line must be blank';
  if (lines[2] !== BASE_DATE) return `third line ${JSON.stringify(lines[2])}`;
  return null;
});

check('headings_exact', () => {
  const heads = lines.filter((l) => /^#/.test(l));
  return same(heads, [TITLE, ...HEADINGS]) ? null : `headings ${JSON.stringify(heads)}`;
});

check('date_format', () => {
  const bad = text.match(/\d{4}\s*년|\d{4}\.\s?\d{1,2}\.|\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2}월\s*\d{1,2}일/);
  return bad ? `non-ISO date ${JSON.stringify(bad[0])}` : null;
});

check('forbidden_phrases', () => {
  const hits = ['TBD', '추후', '등등', 'N/A', '확인 필요', '예정'].filter((w) => text.includes(w));
  if (/(^|[^가-힣])약\s/m.test(text)) hits.push('약');
  if (/\d,\d{3}/.test(sec(1).join('\n'))) hits.push('comma in port');
  return hits.length ? hits.join(', ') : null;
});

check('no_contacts_or_html', () => {
  if (text.includes('@')) return 'contains @';
  if (/<[A-Za-z/][^>]*>/.test(text)) return 'contains HTML tag';
  return null;
});

check('bold_only_in_appendix', () => {
  const outside = lines.slice(0, lines.indexOf(HEADINGS[6]) >>> 0).filter((l) => l.includes('**'));
  return outside.length ? `bold outside 7절: ${JSON.stringify(outside[0])}` : null;
});

check('no_ids_or_retired', () => {
  const hits = IDS.filter((id) => new RegExp(`(?<![A-Za-z0-9-])${id}(?![A-Za-z0-9-])`).test(text));
  hits.push(...RETIRED_NAMES.filter((n) => text.includes(n)));
  return hits.length ? hits.join(', ') : null;
});

check('overview_prose', () => {
  const body = sec(0).filter((l) => l.trim() !== '');
  if (body.length === 0) return 'empty';
  if (body.some((l) => /^\s*([-*+|>]|\d+\.)/.test(l))) return 'list or table in 개요';
  const sentences = body.join(' ').trim().split(/(?<=\.)\s+/).filter(Boolean);
  if (sentences.length < 2 || sentences.length > 4) return `${sentences.length} sentences`;
  const bad = sentences.find((s) => !s.endsWith('니다.'));
  return bad ? `sentence does not end with 니다.: ${JSON.stringify(bad)}` : null;
});

check('overview_content', () => {
  const body = sec(0).join('\n');
  if (!body.includes('물결 정산 플랫폼')) return 'system name missing';
  if (!body.includes('서비스 13개')) return '서비스 13개 missing';
  const n = cps(body.replace(/\s/g, ''));
  return n < 80 || n > 300 ? `${n} non-space characters` : null;
});

const svcRows = (() => {
  try {
    return oneTable(sec(1), ['서비스', '포트', '프로토콜', '담당 역할', '등급']);
  } catch (err) {
    return err;
  }
})();
const depRows = (() => {
  try {
    return oneTable(sec(2), ['서비스', '레플리카', '메모리(MiB)', '배포 방식']);
  } catch (err) {
    return err;
  }
})();
const need = (rows) => {
  if (rows instanceof Error) throw rows;
  return rows;
};

check('services_table_header', () => (svcRows instanceof Error ? svcRows.message : null));
check('services_rows', () => {
  const names = need(svcRows).map((r) => r[0]).sort();
  const want = SERVICES.map((s) => s[0]).sort();
  return same(names, want) ? null : `services ${JSON.stringify(names)}`;
});
check('services_ports', () => compareColumn(need(svcRows), 1, 1));
check('services_protocol_role', () => compareColumn(need(svcRows), 2, 2) ?? compareColumn(need(svcRows), 3, 3));
check('services_tier', () => compareColumn(need(svcRows), 4, 4));
check('services_order', () => {
  const got = need(svcRows).map((r) => r[0]);
  return same(got, SERVICES.map((s) => s[0])) ? null : `order ${JSON.stringify(got)}`;
});

check('deploy_table_header', () => (depRows instanceof Error ? depRows.message : null));
check('deploy_replicas', () => compareColumn(need(depRows), 1, 5));
check('deploy_memory_mib', () => compareColumn(need(depRows), 2, 6));
check('deploy_strategy', () => compareColumn(need(depRows), 3, 7));
check('deploy_order', () => {
  const got = need(depRows).map((r) => r[0]);
  return same(got, SERVICES.map((s) => s[0])) ? null : `order ${JSON.stringify(got)}`;
});

const maint = sec(3).filter((l) => l.startsWith('- '));
check('maintenance_window_selection', () =>
  maint.length === MAINTENANCE.length ? null : `${maint.length} windows, want ${MAINTENANCE.length}`);
check('maintenance_midnight_crossing', () =>
  maint.includes(MAINTENANCE[3]) ? null : 'cross-midnight window line missing or wrong');
check('maintenance_exact', () => {
  for (let i = 0; i < MAINTENANCE.length; i += 1) {
    if (maint[i] !== MAINTENANCE[i]) return `line ${i + 1}: ${JSON.stringify(maint[i])} want ${JSON.stringify(MAINTENANCE[i])}`;
  }
  return null;
});

const changes = sec(4).filter((l) => l.startsWith('- '));
check('changes_no_withdrawn_or_unreleased', () => {
  const body = sec(4).join('\n');
  if (body.includes('4.4.1') || body.includes('45초')) return 'withdrawn release 4.4.1 listed';
  if (/Unreleased|필터 추가/.test(body)) return 'unreleased entry listed';
  return null;
});
check('changes_exact', () => {
  if (changes.length !== CHANGES.length) return `${changes.length} entries, want 5`;
  for (let i = 0; i < CHANGES.length; i += 1) {
    if (changes[i] !== CHANGES[i]) return `entry ${i + 1}: ${JSON.stringify(changes[i])}`;
  }
  return null;
});

check('escalation_table', () => {
  const rows = oneTable(sec(5), ['등급', '1차 대응', '2차 대응', '응답 목표']);
  return same(rows, ESCALATION) ? null : `rows ${JSON.stringify(rows)}`;
});

const glossLines = sec(6).filter((l) => l.trim() !== '');
const parsedGloss = glossLines.map((l) => l.match(/^- \*\*(.+?)\*\*: (.+)$/));
check('appendix_only_list', () => {
  const bad = glossLines.find((l, i) => !parsedGloss[i]);
  return bad ? `not a glossary line: ${JSON.stringify(bad)}` : null;
});
check('appendix_terms_match_body', () => {
  const body = HEADINGS.slice(0, 6)
    .flatMap((h) => sections.get(h) ?? [])
    .join('\n');
  const required = [...GLOSSARY.keys()].filter((term) =>
    /^[A-Za-z0-9]+$/.test(term)
      ? new RegExp(`(?<![A-Za-z0-9])${term}(?![A-Za-z0-9])`).test(body)
      : body.includes(term),
  );
  const got = parsedGloss.filter(Boolean).map((m) => m[1]);
  const missing = required.filter((t) => !got.includes(t));
  const extra = got.filter((t) => !required.includes(t));
  if (missing.length || extra.length) return `missing ${JSON.stringify(missing)} extra ${JSON.stringify(extra)}`;
  return null;
});
check('appendix_descriptions_verbatim', () => {
  const bad = parsedGloss.filter(Boolean).find((m) => GLOSSARY.get(m[1]) !== m[2]);
  return bad ? `${bad[1]}: ${JSON.stringify(bad[2])}` : null;
});
check('appendix_order', () => {
  const got = parsedGloss.filter(Boolean).map((m) => m[1]);
  const sorted = [...got].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return same(got, sorted) && got.length > 0 ? null : `order ${JSON.stringify(got)}`;
});

console.log(JSON.stringify({ pass: failed.length === 0, failed, checks }));
process.exit(failed.length === 0 ? 0 : 1);
