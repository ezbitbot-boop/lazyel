// Code fences of a Markdown page, line by line. A fence may open on the line of its list item (`- ```js`) and stand
// in a quotation (`> ```js`), which takes it along where it ends; and
// backticks that close again on their line (```` ```npm test``` ````) are a code span, not a fence.

const LIST = /^(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)+/, FENCE = /^(`{3,}(?!.*`)|~{3,})/;
const QUOTED = /^(?: {0,3}>[ \t]?)+/;
function columns(prefix) {
  let width = 0;
  for (const ch of prefix) width += ch === '\t' ? 4 - width % 4 : 1;
  return width;
}

// A function to be given every line in turn: whether the line is a fence or stands in one. `reader.open`: the
// number, from 1, of the line whose fence is still open, or 0. `deep`: also a fence set in by four spaces or more,
// which outside a list is text shown as it is.
export function fenceReader({ deep = false } = {}) {
  let mark = '', quoteDepth = 0, listIndent = 0;
  const indents = [];
  const reader = (given) => {
    reader.seen += 1;
    // Remove only the quotation levels that contain the opener. Further
    // '>' characters in the code are part of the example.
    const prefix = QUOTED.exec(given)?.[0] ?? '';
    const depth = prefix.split('>').length - 1;
    if (mark && depth < quoteDepth) {
      mark = '';
      reader.open = 0;
      indents.length = 0;
    }
    const line = given.slice(prefix.length);
    if (mark) {
      if (depth !== quoteDepth) return true;
      const closes = /^(\s*)(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (closes?.[2].startsWith(mark) && (deep || columns(closes[1]) <= listIndent + 3)) {
        mark = '';
        reader.open = 0;
      }
      return true;
    }
    // Keep the enclosing items so an outdent returns to the parent's content column.
    if (depth !== quoteDepth) indents.length = 0;
    const space = /^\s*/.exec(line)[0], indent = columns(space);
    const content = line.slice(space.length), list = LIST.exec(content)?.[0] ?? '';
    if (content) while (indents.at(-1) > indent) indents.pop();
    if (list) indents.push(columns(space + list));
    listIndent = indents.at(-1) ?? 0;
    if (deep || indent <= listIndent + 3) mark = FENCE.exec(content.slice(list.length))?.[1] ?? '';
    quoteDepth = depth;
    if (mark) reader.open = reader.seen;
    return Boolean(mark);
  };
  return Object.assign(reader, { seen: 0, open: 0 });
}

// Comments and fences hide each other, whichever opens first. Each line stays where it was.
export function readable(text, { hideUnclosed = false, deep = false } = {}) {
  const source = String(text ?? '').split(/\r?\n/), fenced = fenceReader({ deep });
  const lastClose = source.findLastIndex(line => line.includes('-->'));
  let hidden = false;
  return source.map((raw, index) => {
    let line = raw;
    if (hidden) {
      const end = line.indexOf('-->');
      if (end < 0) return '';
      hidden = false;
      line = line.slice(end + 3);
    }
    if (fenced(line)) return '';
    line = line.replace(/<!--.*?-->/g, '');
    const open = line.indexOf('<!--');
    if (open < 0 || (!hideUnclosed && lastClose <= index)) return line;
    hidden = true;
    return line.slice(0, open);
  }).join('\n');
}
