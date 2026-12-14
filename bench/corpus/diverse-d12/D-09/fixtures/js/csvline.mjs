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
  throw new Error('not implemented');
}
