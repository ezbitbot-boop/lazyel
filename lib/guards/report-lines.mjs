// Keep the original --did for display. Inspect prose before flattening loses
// fence boundaries, table headers and the relation between a result and its row.
import { fenceReader } from './fences.mjs';

const cells = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim());
const label = cell => cell.replace(/[*_`?]/g, '').trim().toLowerCase();
const status = /^(?:결과|상태|result|status|done|passed|created|완료|통과|생성)$/;
const subject = /^(?:시험|테스트|명령|작업|파일|test|command|action|file)$/;
const negative = /^(?:no|false|아니오|아니요|미완료|미실행|미통과|미열람|미확인)$/;

function rowText(row, header) {
  if (!header || row.length !== header.length) return null;
  const what = header.findIndex(cell => subject.test(cell));
  const result = header.findIndex(cell => status.test(cell));
  if (what < 0 || result < 0) return null;
  const value = label(row[result]);
  let name = row[what];
  if (negative.test(value)) {
    // Retain path references and any independent claims in the other cells.
    if (!name.includes('`')) name = 'not ' + name;
  } else if (/^(?:yes|true|예)$/.test(value)) {
    if (/^(?:passed|통과)$/.test(header[result])) row[result] = 'passed';
    if (/^(?:created|생성)$/.test(header[result])) row[result] = 'created';
  }
  const rest = row.filter((_, i) => i !== what && i !== result);
  return [name + ' ' + row[result], ...rest].join(' | ');
}

export function reportLines(item) {
  const fenced = fenceReader();
  const lines = String(item ?? '').split(/\r?\n/).map(line => fenced(line) ? '' : line.trim());
  const out = [];
  let header;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.includes('|')) {
      header = undefined;
      if (line) out.push(line);
      continue;
    }
    const row = cells(line);
    const next = cells(lines[i + 1] ?? '');
    if (next.length === row.length && next.length > 1 && next.every(cell => /^:?-+:?$/.test(cell))) {
      header = row.map(label);
      i++;
      continue;
    }
    out.push(rowText(row, header) ?? line);
  }
  return out;
}
