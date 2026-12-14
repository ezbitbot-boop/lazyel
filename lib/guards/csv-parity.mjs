import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

const MAX_BYTES = 200 * 1024;
const MAX_DECIMAL_DIGITS = 128;
const sensitive = /(?:^|[._-])(?:secrets?|credentials?|passwords?|passwd|tokens?|api[-_]?keys?|private[-_]?keys?|id_(?:rsa|dsa|ecdsa|ed25519))(?:$|[._-])|\.(?:pem|p12|pfx|key|keystore|jks)(?:$|\.)/i;
const fail = reason => ({ ok: false, reason });

// Rows are consumed one at a time. Newlines inside quotes are data, not record separators.
function* records(text) {
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (at < text.length) {
    const row = [];
    for (;;) {
      const start = at;
      if (text[at] === '"') {
        at++;
        for (;;) {
          const end = text.indexOf('"', at);
          if (end < 0) throw new Error('Unclosed quoted CSV field.');
          at = end + 1;
          if (text[at] !== '"') break;
          at++;
        }
        row.push(text.slice(start + 1, at - 1).replaceAll('""', '"'));
      } else {
        while (at < text.length && !',\r\n"'.includes(text[at])) at++;
        row.push(text.slice(start, at));
      }
      if (at === text.length) break;
      const ch = text[at++];
      if (ch === ',') continue;
      if (ch === '\r' && text[at] === '\n') at++;
      if (ch === '\r' || ch === '\n') break;
      throw new Error('Invalid quoting in CSV field.');
    }
    yield row;
  }
}

function summarize(text, id, amount) {
  if (typeof text !== 'string') throw new Error('Expected complete UTF-8 CSV text.');
  if (text.length > MAX_BYTES || Buffer.byteLength(text) > MAX_BYTES) throw new Error('CSV exceeds the evidence byte limit.');
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) throw new Error('Unsupported control characters in CSV.');
  const rows = records(text), header = rows.next().value;
  if (!header) throw new Error('Missing CSV header.');
  if (header.some(name => !name.trim()) || new Set(header).size !== header.length) throw new Error('Blank or duplicate CSV column header.');
  const key = header.indexOf(id), value = header.indexOf(amount);
  if (key < 0 || value < 0) throw new Error('Required ID or amount column is missing.');
  const values = new Map();
  let total = 0n, scale = 0;
  for (const row of rows) {
    if (row.length !== header.length) throw new Error('CSV row width differs from header.');
    const k = row[key];
    if (!k.trim()) throw new Error('Missing or blank CSV ID.');
    if (values.has(k)) throw new Error('Duplicate CSV ID.');
    const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(row[value]);
    if (!m) throw new Error('Amount must be a signed or unsigned plain decimal.');
    if (m[2].length + (m[3]?.length ?? 0) > MAX_DECIMAL_DIGITS) throw new Error('Decimal exceeds the 128-digit limit.');
    const fraction = (m[3] ?? '').replace(/0+$/, '');
    const coefficient = BigInt(m[1] + m[2] + fraction);
    const places = fraction.length;
    values.set(k, `${coefficient}:${places}`);
    if (places > scale) { total *= 10n ** BigInt(places - scale); scale = places; }
    total += coefficient * 10n ** BigInt(scale - places);
  }
  return { values, total, scale };
}

export function csvParity(sourceText, targetText, columns) {
  const id = columns?.id, amount = columns?.amount;
  if (![id, amount].every(c => typeof c === 'string' && c.trim()) || id === amount) return fail('Specify two distinct ID and amount column names.');
  let source, target;
  try { source = summarize(sourceText, id, amount); } catch (err) { return fail(`Source: ${err.message}`); }
  try { target = summarize(targetText, id, amount); } catch (err) { return fail(`Target: ${err.message}`); }
  if (source.values.size !== target.values.size) return fail('CSV row counts differ.');
  const scale = Math.max(source.scale, target.scale);
  if (source.total * 10n ** BigInt(scale - source.scale) !== target.total * 10n ** BigInt(scale - target.scale)) return fail('Exact decimal totals differ.');
  for (const [k, v] of source.values) {
    if (!target.values.has(k)) return fail('CSV ID sets differ.');
    if (target.values.get(k) !== v) return fail('Amounts differ for matching IDs.');
  }
  return { ok: true, reason: 'ID-to-amount mapping and exact decimal totals match.', rows: source.values.size };
}

// readBytes counts usable UTF-8 evidence bytes, not bytes consumed by a system call.
// Unknown bounds stay null. A clipped prefix is useful for inspection, never for parity.
export function readEvidenceFile(workspace, path) {
  const unavailable = (reason, totalBytes = null) => ({ ...fail(reason), text: '', readBytes: 0, omittedBytes: totalBytes, totalBytes });
  if (typeof workspace !== 'string' || !workspace || typeof path !== 'string' || !path || /[\\\x00-\x1f\x7f]/.test(path) || path.split('/').includes('..')) return unavailable('Unsupported evidence path.');
  let fd;
  try {
    const base = resolve(workspace);
    if (!lstatSync(base).isDirectory()) return unavailable('Workspace must be a directory, not a link.');
    const root = realpathSync.native(base), rel = relative(base, resolve(base, path));
    if (!rel || isAbsolute(rel) || rel.split(sep).some(part => part.startsWith('.') || sensitive.test(part))) return unavailable('Protected or out-of-workspace evidence path.');
    const full = resolve(root, rel);
    if (realpathSync.native(full) !== full) return unavailable('Linked evidence path.');
    const before = lstatSync(full);
    if (!before.isFile() || before.nlink !== 1) return unavailable('Evidence must be a regular, unlinked file.');
    fd = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.dev !== before.dev || st.ino !== before.ino || realpathSync.native(full) !== full) return unavailable('Evidence path changed.');
    if (!Number.isSafeInteger(st.size) || st.size < 0) return unavailable('Unknown evidence size.');
    // Some virtual files report zero size but produce bytes. Do not certify them as empty.
    if (st.size === 0 && readSync(fd, Buffer.allocUnsafe(1), 0, 1, 0)) return unavailable('Unknown evidence size.');
    const data = Buffer.allocUnsafe(Math.min(st.size, MAX_BYTES));
    let n = 0;
    while (n < data.length) {
      const got = readSync(fd, data, n, data.length - n, n);
      if (!got) return unavailable('Evidence changed during read.');
      n += got;
    }
    const end = fstatSync(fd);
    if (end.size !== st.size || end.ctimeMs !== st.ctimeMs || end.nlink !== 1) return unavailable('Evidence changed during read.');
    const clipped = n < st.size;
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data, { stream: clipped }); }
    catch { return unavailable('Evidence is not valid UTF-8 text.', st.size); }
    if (text.includes('\0')) return unavailable('Binary evidence is unsupported.', st.size);
    const readBytes = clipped ? Buffer.byteLength(text) : n;
    return { ok: !clipped, reason: clipped ? 'Evidence exceeds the byte limit; prefix only.' : 'Full UTF-8 evidence.', text, readBytes, omittedBytes: st.size - readBytes, totalBytes: st.size };
  } catch { return unavailable('Evidence path is unavailable.'); }
  finally { if (fd !== undefined) closeSync(fd); }
}
