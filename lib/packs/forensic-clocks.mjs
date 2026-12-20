import { decodedTimeFindings } from '../guards/query-claims.mjs';
import { projectedTable } from '../guards/tabular-output.mjs';
import { calendar } from '../guards/display-values.mjs';

// Never infer an epoch from a number's magnitude. A named column supplies
// both the origin and the unit. Keep sub-millisecond counters exact until
// after shifting the origin; in particular WebKit values can exceed 2^53.
const formats = [
  { column: /^unix_(?:s|sec|seconds)$/, label: /\bunix\s*(?:초|seconds?\b)/i, origin: 1970, scale: 1n },
  { column: /^unix_(?:ms|millis|milliseconds)$/, label: /\bunix\s*(?:밀리초|ms\b|milliseconds?\b)/i, origin: 1970, scale: 1000n },
  { column: /^(?:mac_s|mac_absolute_time|cf_absolute_time)$/, label: /\b(?:mac\s+absolute\s+time|cfabsolutetime)\b/i, origin: 2001, scale: 1n },
  { column: /^webkit_(?:us|micros|microseconds)$/, label: /\bwebkit\b/i, origin: 1601, scale: 1000000n },
];

function epochMillis(line, row) {
  const keys = Object.keys(row);
  const candidates = formats.filter(format => keys.some(key => format.column.test(key)));
  const explicit = formats.find(format => format.label.test(line));
  const format = explicit ?? (candidates.length === 1 ? candidates[0] : undefined);
  if (!format) return;
  const raw = row[keys.find(key => format.column.test(key))];
  if (!/^-?\d{1,20}$/.test(raw)) return;
  return convert(raw, format);
}

function convert(raw, format) {
  const numerator = BigInt(Date.UTC(format.origin, 0)) * format.scale + BigInt(raw) * 1000n;
  const millis = numerator / format.scale;
  return Number(numerator % format.scale < 0n ? millis - 1n : millis);
}

// Bare "epoch" gives no scale. Check the consistency of a claimed date
// against seconds and milliseconds; an explicit unit narrows the choice.
function projectedClock(line, views) {
  const date = /\b\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d(?::\d\d)?)?/.exec(line);
  const zone = /\b(UTC|KST)\b/i.exec(line);
  if (!date || !zone || /미확인|추정|아니|[?？]|\b(?:not|unknown|maybe)\b/i.test(line)) return;
  const event = /(?:이벤트|사건|\bevent\b|\bid\b)\s*[:=#]?\s*(\d+)\b/i.exec(line);
  const explicit = formats.find(format => format.label.test(line));
  const rest = line.replace(date[0], '').replace(event?.[0] ?? '', '');
  const raw = explicit && /(?<![\d.])-?\d{1,20}(?!\d|\.\d)/.exec(rest);
  if ((!event && !raw) || /\d|\[source:/.test(rest.replace(raw?.[0] ?? '', ''))) return;
  const offset = /^kst$/i.test(zone[0]) ? 32400000 : 0;
  const target = date[0].replace(' ', 'T');
  const outcomes = new Set();
  for (const { byId, stamps, codecs } of views) {
    const value = event ? byId.get(event[1]) : raw[0];
    if (!value || !stamps.has(value)) continue;
    if (raw && value !== raw[0]) { outcomes.add(false); continue; }
    outcomes.add(codecs.some(format => {
      if (explicit && format !== explicit) return false;
      const millis = convert(value, format);
      const stamp = new Date(millis + offset);
      return Number.isFinite(stamp.valueOf()) && stamp.toISOString().startsWith(target);
    }));
  }
  if (outcomes.size === 1) return outcomes.has(true);
}

export function clockFindings(input) {
  const findings = decodedTimeFindings(input, epochMillis);
  const views = [];
  for (const command of input.commands ?? []) {
    if (Date.now() > input.deadline || views.length >= 64) return findings;
    const data = projectedTable(command, input.deadline);
    if (!data) continue;
    const fields = data.names.filter(name => name === 'epoch' || formats.some(f => f.column.test(name)));
    if (fields.length !== 1) continue;
    const [field] = fields;
    const id = data.names.find(name => /^(?:event_id|id)$/.test(name));
    const byId = new Map(), stamps = new Set();
    for (const row of data.rows) {
      const value = row[field];
      if (!/^-?\d{1,20}$/.test(value)) continue;
      stamps.add(value);
      if (id) byId.set(row[id], byId.has(row[id]) && byId.get(row[id]) !== value ? null : value);
    }
    const codecs = formats.filter(f => field === 'epoch' ? f.origin === 1970 : f.column.test(field));
    views.push({ byId, stamps, codecs });
  }
  if (!views.length) return findings;
  for (const [i, text] of input.lines.entries()) {
    if (Date.now() > input.deadline) break;
    if (text.length > 4096) continue;
    const result = projectedClock(calendar(text), views);
    if (result === false) findings.push({ line: i + 1, rule: 'time-conversion' });
    if (result) input.verified?.add(i + 1);
  }
  return findings;
}
