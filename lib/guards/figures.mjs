// Number provenance: a figure the report states (`505개 통과`, `2.3초`, `98%`) should appear in what
// the run's checks printed. Reported, not refused: a figure can be honest and come from elsewhere,
// and the reader decides. From lazyargon/lazyneon's Stop self-check and lazyagentic's rule on
// numbers that were never measured.

// A number followed by a unit. A bare number (a date, a version, an issue id) is not a figure, nor
// is a number whose unit is the start of another word (`5개월`, `3분기`, `2번째`).
const UNIT = String.raw`(?:%|ms|s(?![A-Za-z])|초|분(?!기|의\s*\d|할|석)|시간|개(?!월|국|년)|건(?!물|강|설)|줄|번(?!째|호|지)|회(?!차|의실|원|사)|배(?!포|송|치)|x(?![A-Za-z])|바이트|B(?![A-Za-z])|KB|MB|GB|KiB|MiB|GiB|토큰|tokens?|tests?|passed|failed|passing|failing|pass(?![A-Za-z])|fail(?![A-Za-z])|files?|lines?)`;
const FIGURE_RE = new RegExp(String.raw`(?<![\w.,/-])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s?(${UNIT})`, 'g');
const GROUP_COMMA = new RegExp(String.raw`(\d),(?=\d{3}(?:\b|${UNIT}))`, 'g');

const plain = (digits, frac) => `${digits.replace(/,/g, '')}${frac ? `.${frac}` : ''}`;

export function extractFigures(text) {
  const out = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    // Code spans name things; they are not claims about a measurement.
    const prose = line.replace(/`[^`]*`/g, ' ');
    let match;
    while ((match = FIGURE_RE.exec(prose)) !== null) {
      out.push({ text: match[0].trim(), number: plain(match[1], match[2]) });
    }
  }
  return out;
}

// One spelling of a figure: `1,200 건`, `1200건`; `2.50초`, `2.5초`.
export const figureText = (text) => text.replace(/[\s,]/g, '').replace(/(\.\d*?)0+(?!\d)/, '$1').replace(/\.(?!\d)/, '');

// Whether the number stands in the logs as a number of its own (not inside 1505 or 50.5).
export function figureInLogs(figure, logs) {
  // A colour code, a date, a clock and the running number of a TAP line measure nothing; the plan
  // (`1..12`) does.
  const flat = String(logs ?? '').replace(/\x1b\[[0-9;]*m/g, '').replace(/^(\s*(?:not )?ok) \d+/gm, '$1').replace(/^(\s*)1\.\.(?=\d+\s*$)/gm, '$1')
    .replace(/\d{4}-\d\d-\d\d|\b\d?\d:\d\d(?::\d\d(?:\.\d+)?)?\b/g, ' ').replace(GROUP_COMMA, '$1');
  const [whole, frac = ''] = figure.number.split('.');
  const digits = frac.replace(/0+$/, '');
  return new RegExp(String.raw`(?<![\w.])${whole}${digits ? String.raw`\.${digits}0*` : String.raw`(?:\.0+)?`}(?!\d|\.\d)`).test(flat);
}

export function unbackedFigures(text, logs) {
  const figures = extractFigures(text);
  return { figures, missing: figures.filter((figure) => !figureInLogs(figure, logs)) };
}
