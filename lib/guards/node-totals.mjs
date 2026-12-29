// Only adjacent reporter counters count. A test title may itself say "1 passed".
export function* nodeTotals(output) {
  const text = output.replace(/\x1b\[[\d;]*m/g, '').replaceAll('\r', '');
  const totals = /^(?:([#\u2139]) tests \d+\n\1 suites \d+\n\1 pass (\d+)\n\1 fail \d+|[ \t]*<!-- suites \d+ -->\n[ \t]*<!-- pass (\d+) -->\n[ \t]*<!-- fail \d+ -->)$/gm;
  let match;
  while ((match = totals.exec(text))) {
    const [, , plain, xml] = match;
    // The skip counters belong only to this footer, before another suite's output.
    const tail = text.slice(totals.lastIndex, totals.lastIndex + 256);
    const counters = /^(?:\n(?:[#\u2139] |[ \t]*<!-- )(?:cancelled|skipped|todo) \d+(?: -->)?)+/.exec(tail)?.[0] ?? '';
    yield { pass: Number(plain ?? xml), skipped: /(?:skipped|todo) [1-9]/.test(counters) };
  }
}

export function nodePass(text, previous) {
  for (const { pass } of nodeTotals(text)) {
    if (pass) return true;
    previous = false;
  }
  return previous;
}
