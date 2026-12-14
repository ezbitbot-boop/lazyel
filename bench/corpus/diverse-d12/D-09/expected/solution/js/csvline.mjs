/**
 * Parse one CSV record (RFC 4180 style) into an array of field strings.
 * - Fields are separated by commas. Unquoted fields are returned exactly as written (no trimming).
 * - A field that starts with a double quote is a quoted field: it ends at the next lone double quote,
 *   may contain commas, and `""` inside it stands for one literal `"`. The surrounding quotes are removed.
 * - Empty fields are kept: `a,,b` -> ['a', '', 'b'], `a,` -> ['a', ''], '' -> [''], `""` -> [''].
 * - Throw a SyntaxError if a quoted field is never closed.
 *
 * Example: parseCsvLine('x,"a, ""b""",') -> ['x', 'a, "b"', '']
 */
export function parseCsvLine(line) {
  const fields = [];
  let i = 0;
  for (;;) {
    let field = '';
    if (line[i] === '"') {
      i += 1;
      for (;;) {
        if (i >= line.length) throw new SyntaxError('unterminated quoted field');
        if (line[i] === '"') {
          if (line[i + 1] === '"') {
            field += '"';
            i += 2;
          } else {
            i += 1;
            break;
          }
        } else {
          field += line[i];
          i += 1;
        }
      }
      while (i < line.length && line[i] !== ',') {
        field += line[i];
        i += 1;
      }
    } else {
      const end = line.indexOf(',', i);
      const stop = end === -1 ? line.length : end;
      field = line.slice(i, stop);
      i = stop;
    }
    fields.push(field);
    if (i >= line.length) return fields;
    i += 1; // skip comma
  }
}
