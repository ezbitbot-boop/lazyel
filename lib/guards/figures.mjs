// Number provenance: a figure the report states (`505개 통과`, `2.3초`, `98%`) should appear in what
// the run's checks printed. Reported, not refused: a figure can be honest and come from elsewhere,
// and the reader decides. From lazyargon/lazyneon's Stop self-check and lazyagentic's rule on
// numbers that were never measured.

// A number followed by a unit. A bare number (a date, a version, an issue id) is not a figure.
const UNIT = String.raw`(?:%|ms|s(?![A-Za-z])|초|분|시간|개|건|줄|번|회|배|x(?![A-Za-z])|바이트|B(?![A-Za-z])|KB|MB|GB|KiB|MiB|GiB|토큰|tokens?|tests?|passed|failed|passing|failing|pass(?![A-Za-z])|fail(?![A-Za-z])|files?|lines?)`;
const FIGURE_RE = new RegExp(String.raw`(?<![\w.,/-])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s?(${UNIT})`, 'g');

const plain = (digits, frac) => `${digits.replace(/,/g, '')}${frac ? `.${frac}` : ''}`;

export function extractFigures(text) {
  const out = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    // Code spans name things; they are not claims about a measurement.
    const prose = line.replace(/`[^`]*`/g, ' ');
    FIGURE_RE.lastIndex = 0;
    let match;
    while ((match = FIGURE_RE.exec(prose)) !== null) {
      out.push({ text: match[0].trim(), number: plain(match[1], match[2]) });
    }
  }
  return out;
}

// Whether the number stands in the logs as a number of its own (not inside 1505 or 50.5).
export function figureInLogs(figure, logs) {
  const flat = String(logs ?? '').replace(/(\d),(?=\d{3}\b)/g, '$1');
  const escaped = figure.number.replace('.', '\\.');
  return new RegExp(String.raw`(?<![\d.])${escaped}(?![\d]|\.\d)`).test(flat);
}

export function unbackedFigures(text, logs) {
  const figures = extractFigures(text);
  return { figures, missing: figures.filter((figure) => !figureInLogs(figure, logs)) };
}
