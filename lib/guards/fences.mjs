// Code fences of a Markdown page, line by line. A fence may open on the line of its list item (`- ```js`) and stand
// in a quotation (`> ```js`), which takes it along where it ends; and
// backticks that close again on their line (```` ```npm test``` ````) are a code span, not a fence.

const LIST = String.raw`\s*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)`, FENCE = '(`{3,}(?!.*`)|~{3,})';
const OPENS = new RegExp(`^(?: {0,3}|${LIST}+)${FENCE}`), OPENS_DEEP = new RegExp(`^(?:\\s*|${LIST}+)${FENCE}`), QUOTED = /^(?: {0,3}>[ \t]?)+/;

// A function to be given every line in turn: whether the line is a fence or stands in one. `reader.open`: the
// number, from 1, of the line whose fence is still open, or 0. `deep`: also a fence set in by four spaces or more,
// which outside a list is text shown as it is.
export function fenceReader({ deep = false } = {}) {
  let mark = '', quoteDepth = 0, listIndent = 0;
  const reader = (given) => {
    reader.seen += 1;
    // Remove only the quotation levels that contain the opener. Further
    // '>' characters in the code are part of the example.
    const prefix = QUOTED.exec(given)?.[0] ?? '';
    const depth = prefix.split('>').length - 1;
    if (mark && depth < quoteDepth) {
      mark = '';
      reader.open = 0;
      listIndent = 0;
    }
    const line = given.slice(prefix.length);
    if (mark) {
      if (depth !== quoteDepth) return true;
      const closes = /^(\s*)(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (closes?.[2].startsWith(mark) && (deep || closes[1].replaceAll('\t', '    ').length <= listIndent + 3)) {
        mark = '';
        reader.open = 0;
      }
      return true;
    }
    const list = /^\s*(?:[-*+]|\d{1,9}[.)])[ \t]+/.exec(line);
    if (list) listIndent = Math.min(listIndent || Infinity, list[0].length);
    else if (listIndent && line.trim() && line.search(/\S/) < listIndent) listIndent = 0;
    mark = (deep ? OPENS_DEEP : OPENS).exec(line)?.[1] ?? '';
    quoteDepth = depth;
    if (mark) reader.open = reader.seen;
    return Boolean(mark);
  };
  return Object.assign(reader, { seen: 0, open: 0 });
}
