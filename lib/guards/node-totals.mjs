// Only adjacent reporter counters count. A test title may itself say "1 passed".
// Yields the pass count of each suite in the order it ran.
export function* nodeTotals(output) {
  const text = output.replace(/\x1b\[[\d;]*m/g, '').replaceAll('\r', '');
  const totals = /^(?:([#\u2139]) tests \d+\n\1 suites \d+\n\1 pass (\d+)\n\1 fail \d+|[ \t]*<!-- suites \d+ -->\n[ \t]*<!-- pass (\d+) -->\n[ \t]*<!-- fail \d+ -->)$/gm;
  for (const [, , plain, xml] of text.matchAll(totals)) yield Number(plain ?? xml);
}

export function nodePass(text, previous) {
  for (const pass of nodeTotals(text)) {
    if (pass) return true;
    previous = false;
  }
  return previous;
}
