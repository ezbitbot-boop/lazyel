import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export const MAX_BYTES = 200 * 1024;
const MAX_DECIMAL_DIGITS = 128;
const sensitive = /(?:^|[._-])(?:secrets?|credentials?|passwords?|passwd|tokens?|api[-_]?keys?|private[-_]?keys?|id_(?:rsa|dsa|ecdsa|ed25519))(?:$|[._-])|\.(?:pem|p12|pfx|key|keystore|jks)(?:$|\.)/i;
const fail = reason => ({ ok: false, reason });

// Rows are consumed one at a time. Newlines inside quotes are data, not record separators.
export function* csvRecords(text) {
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (at < text.length) {
    const row = [];
    for (;;) {
      const start = at;
      if (text[at] === '"') {
        at++;
        for (;;) {
          const end = text.indexOf('"', at);
          if (end < 0) throw new Error('CSV 따옴표 칸이 닫히지 않았다.');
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
      throw new Error('CSV 칸의 따옴표가 잘못됐다.');
    }
    yield row;
  }
}

function summarize(text, id, amount) {
  if (typeof text !== 'string') throw new Error('완전한 UTF-8 CSV 글이 필요하다.');
  if (text.length > MAX_BYTES || Buffer.byteLength(text) > MAX_BYTES) throw new Error('CSV가 근거 크기 한도를 넘는다.');
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) throw new Error('CSV에 지원하지 않는 제어 문자가 있다.');
  const rows = csvRecords(text), header = rows.next().value;
  if (!header) throw new Error('CSV 머리행이 없다.');
  if (header.some(name => !name.trim()) || new Set(header).size !== header.length) throw new Error('CSV 열 이름이 비었거나 겹친다.');
  const key = header.indexOf(id), value = header.indexOf(amount);
  if (key < 0 || value < 0) throw new Error('필요한 ID 열이나 금액 열이 없다.');
  const values = new Map();
  let total = 0n, scale = 0;
  for (const row of rows) {
    if (row.length !== header.length) throw new Error('CSV 행의 칸 수가 머리행과 다르다.');
    const k = row[key];
    if (!k.trim()) throw new Error('CSV ID가 없거나 비었다.');
    if (values.has(k)) throw new Error('CSV ID가 겹친다.');
    const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(row[value]);
    if (!m) throw new Error('금액은 부호가 있거나 없는 일반 십진수여야 한다.');
    if (m[2].length + (m[3]?.length ?? 0) > MAX_DECIMAL_DIGITS) throw new Error('십진수가 128자리 한도를 넘는다.');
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
  if (![id, amount].every(c => typeof c === 'string' && c.trim()) || id === amount) return fail('서로 다른 ID 열과 금액 열 이름을 지정해야 한다.');
  let source, target;
  try { source = summarize(sourceText, id, amount); } catch (err) { return fail(`원본: ${err.message}`); }
  try { target = summarize(targetText, id, amount); } catch (err) { return fail(`대상: ${err.message}`); }
  if (source.values.size !== target.values.size) return fail('CSV 행 수가 다르다.');
  const scale = Math.max(source.scale, target.scale);
  if (source.total * 10n ** BigInt(scale - source.scale) !== target.total * 10n ** BigInt(scale - target.scale)) return fail('정확한 십진 합계가 다르다.');
  for (const [k, v] of source.values) {
    if (!target.values.has(k)) return fail('CSV ID 집합이 다르다.');
    if (target.values.get(k) !== v) return fail('같은 ID의 금액이 다르다.');
  }
  return { ok: true, reason: 'ID별 금액과 정확한 십진 합계가 일치한다.', rows: source.values.size };
}

// The same name policy for disk reads and a whole report held in memory. The latter must
// never resolve links or probe any file by the name given in the transcript.
export function allowedEvidenceName(rel) {
  return Boolean(rel) && !isAbsolute(rel) && !rel.split(sep).some(part => part.startsWith('.') || sensitive.test(part));
}

// readBytes counts usable UTF-8 evidence bytes, not bytes consumed by a system call.
// Unknown bounds stay null. A clipped prefix is useful for inspection, never for parity.
// `utf16`: a file whose byte-order mark says it is UTF-16 is read as that; without a mark it is a guess.
export function readEvidenceFile(workspace, path, limit = MAX_BYTES, { utf16 = false, raw = false } = {}) {
  const unavailable = (reason, totalBytes = null) => ({ ...fail(reason), text: '', readBytes: 0, omittedBytes: totalBytes, totalBytes });
  const badSlash = process.platform === 'win32' ? /[\x00-\x1f\x7f]/ : /[\\\x00-\x1f\x7f]/;
  const relParts = (process.platform === 'win32' ? path.replaceAll('\\', '/') : path).split('/');
  if (typeof workspace !== 'string' || !workspace || typeof path !== 'string' || !path || badSlash.test(path) || relParts.includes('..')) return unavailable('지원하지 않는 근거 경로다.');
  let fd;
  try {
    const base = resolve(workspace);
    if (!lstatSync(base).isDirectory()) return unavailable('작업 폴더는 링크가 아닌 폴더여야 한다.');
    const root = realpathSync.native(base), rel = relative(base, resolve(base, path));
    if (!allowedEvidenceName(rel)) return unavailable('보호된 경로이거나 작업 폴더 밖의 근거 경로다.');
    const full = resolve(root, rel);
    try {
      if (realpathSync.native(full) !== full) return unavailable('링크된 근거 경로다.');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      // A dangling link also produces ENOENT. Only a missing component
      // beneath real directories is evidence of a removed source.
      let current = root;
      for (const part of rel.split(sep)) {
        current = resolve(current, part);
        const entry = lstatSync(current, { throwIfNoEntry: false });
        if (!entry) return { ...unavailable('근거 파일이 없다.'), missing: true };
        if (!entry.isDirectory()) break;
      }
      throw error;
    }
    const before = lstatSync(full);
    if (!before.isFile() || before.nlink !== 1) return unavailable('근거는 링크 없는 일반 파일이어야 한다.');
    fd = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.dev !== before.dev || st.ino !== before.ino || realpathSync.native(full) !== full) return unavailable('근거 경로가 바뀌었다.');
    if (!Number.isSafeInteger(st.size) || st.size < 0) return unavailable('근거 크기를 알 수 없다.');
    // Some virtual files report zero size but produce bytes. Do not certify them as empty.
    if (st.size === 0 && readSync(fd, Buffer.allocUnsafe(1), 0, 1, 0)) return unavailable('근거 크기를 알 수 없다.');
    const data = Buffer.allocUnsafe(Math.min(st.size, limit));
    let n = 0;
    while (n < data.length) {
      const got = readSync(fd, data, n, data.length - n, n);
      if (!got) return unavailable('읽는 중에 근거가 바뀌었다.');
      n += got;
    }
    const end = fstatSync(fd);
    if (end.size !== st.size || end.ctimeMs !== st.ctimeMs || end.nlink !== 1) return unavailable('읽는 중에 근거가 바뀌었다.');
    const clipped = n < st.size;
    if (raw) return { ok:!clipped, data, readBytes:n, totalBytes:st.size, omittedBytes:st.size - n };
    const marked = !utf16 || n < 2 ? null : data[0] === 0xff && data[1] === 0xfe ? 'utf-16le' : data[0] === 0xfe && data[1] === 0xff ? 'utf-16be' : null;
    let text;
    try { text = new TextDecoder(marked ?? 'utf-8', { fatal: true, ignoreBOM: true }).decode(data, { stream: clipped }); }
    catch { return unavailable('근거가 올바른 UTF-8 글이 아니다.', st.size); }
    if (text.includes('\0')) return unavailable('바이너리 근거는 지원하지 않는다.', st.size);
    const readBytes = clipped ? Buffer.byteLength(text) : n;
    return { ok: !clipped, reason: clipped ? '근거가 크기 한도를 넘어 앞부분만 읽었다.' : '전체 UTF-8 근거다.', text, readBytes, omittedBytes: st.size - readBytes, totalBytes: st.size };
  } catch { return unavailable('근거 경로를 쓸 수 없다.'); }
  finally { if (fd !== undefined) closeSync(fd); }
}
