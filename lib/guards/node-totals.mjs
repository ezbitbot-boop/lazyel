// Match adjacent reporter counters. Test titles and posttest chatter can contain
// "1 passed" even when every test was skipped. Keep any pass across suites.
export function nodePass(text, previous) {
  const totals = /^(?:([#\u2139]) tests \d+\r?\n\1 suites \d+\r?\n\1 pass (\d+)\r?\n\1 fail \d+|[ \t]*<!-- suites \d+ -->\r?\n[ \t]*<!-- pass (\d+) -->\r?\n[ \t]*<!-- fail \d+ -->)\r?$/gm;
  for (const [, , plain, xml] of text.matchAll(totals)) {
    if ((plain ?? xml) !== '0') return true;
    previous = false;
  }
  return previous;
}
