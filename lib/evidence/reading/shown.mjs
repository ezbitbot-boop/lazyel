// What a conversation was shown (docs/evidence-markers.md §4.5): what the user asked, and what its
// reads, commands and searches returned. What it only typed itself (an `echo`, a file it wrote, a
// figure written into its own script) was not shown to it.

import { decimal, sameDecimal, text, zonedInstant } from './values.mjs';

export const ZONED_TEXT = /\d{4}[-:]\d{2}[-:]\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s?(?:Z|[+-]\d{2}:?\d{2})(?!\d)/g;
const SHOWN = new WeakMap();
function shownState(store, before) {
  let shown = SHOWN.get(store);
  if (!shown || shown.before !== before) {
    shown = {
      before,
      numCache: new Map(),
      outputs: [{ text: String(store.request ?? ''), made: '' }, ...store.items.filter((item) => item.at < before && item.grade !== 'typed' && item.grade !== 'failed' && store.standing(item, before) === 'current' && typeof item.text === 'string')
        .map((item) => ({ text: item.text, made: item.grade === 'processed' ? `${item.line ?? ''}\n${item.made ?? ''}` : '' }))],
    };
    SHOWN.set(store, shown);
  }
  return shown;
}
function outputsOf(store, before) {
  return shownState(store, before).outputs;
}

// A figure as it may stand in an output: with or without thousands commas. After a comma another
// value of a CSV line may follow, unless the figure is short enough to be the head of a longer one.
function spelled(digits) {
  const [whole, fraction] = digits.replace(/^[+-]/, '').split('.');
  const after = whole.length <= 3 && !fraction ? '(?!\\d|\\.\\d|,\\d{3}(?!\\d))' : '(?!\\d|\\.\\d)';
  return new RegExp(`(?<![\\d.]|(?:^|[\\s,|\t])-${whole.length === 3 ? '|\\d,' : ''})${whole.replace(/\B(?=(\d{3})+$)/g, ',?')}${fraction ? `\\.${fraction}` : ''}${after}`);
}
const ASCII_ONLY = /^[\x00-\x7f]*$/;
const squeezed = (value) => {
  const s = String(value);
  return (ASCII_ONLY.test(s) ? s : s.normalize('NFC')).replace(/\*\*|`|\s/g, '');
};

// The questions a report line is checked with. `facts`: the figures verified so far in the report.
export function shownTo(store, before, facts) {
  const state = shownState(store, before);
  const outputs = state.outputs;
  const seenText = (...forms) => forms.some((form) => outputs.some((output) => form.test(output.text) && !form.test(output.made)));
  const figures = [...facts.values()].filter((f) => !f.open).map((f) => decimal(f.value ?? '')).filter((d) => d !== null && d.digits !== 0n);
  return {
    facts: figures,
    // Pages or pictures were looked at whose words are not in the record.
    pictures: store.items.some((item) => item.unseen && item.at < before),
    seenText,
    // A number as the line writes it, or the amount it stands for.
    seen: (n) => {
      const amount = decimal(String(n.scaled ?? n.text));
      if (amount && figures.some((d) => sameDecimal(d, amount))) return true;
      const raw = n.scaled !== null ? String(n.scaled) : n.text.replace(/,/g, '');
      if (!/^[+-]?\d+(?:\.\d+)?$/.test(raw)) return false;
      if (state.numCache.has(raw)) return state.numCache.get(raw);
      const [whole, fraction] = raw.replace(/^[+-]/, '').split('.');
      const plain = `${whole}${fraction ? `.${fraction}` : ''}`;
      const grouped = whole.length >= 4 ? `${whole.replace(/\B(?=(\d{3})+$)/g, ',')}${fraction ? `.${fraction}` : ''}` : null;
      const form = spelled(raw);
      const hit = outputs.some((output) => (output.text.includes(plain) || (grouped && output.text.includes(grouped))) && form.test(output.text) && !form.test(output.made));
      state.numCache.set(raw, hit);
      return hit;
    },
    seenQuote: (quote) => {
      const want = squeezed(quote);
      return outputs.some((output) => (output.squeezed ??= squeezed(output.text)).includes(want) && !squeezed(output.made).includes(want));
    },
    // A name or a code, anywhere.
    seenWord: (word) => outputs.some((output) => output.text.includes(word)),
    seenInstant: (test) => outputs.some((output) => (output.instants ??= output.made ? [] : [...new Set((output.text.match(ZONED_TEXT) ?? []).map(zonedInstant))].filter((ms) => ms !== null)).some(test)),
  };
}

// A cell as numbers: `12 kB`, `A-2210` and a date give the runs of digits they hold; a comma may
// group thousands or separate the values of a raw CSV line, so both readings hold.
const DIGEST = /^(?:[0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{56}|[0-9a-f]{64}|[0-9a-f]{96}|[0-9a-f]{128})$/;
export const isDigest = (value) => DIGEST.test(text(value).toLowerCase());
export function wholes(cell) {
  const t = isDigest(cell) ? '' : text(cell);
  const found = (u) => (u.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  return /\d,\d/.test(t) ? [...found(t.replace(/(?<=\d),(?=\d{3})/g, '')), ...(/\d,\d{1,2}(?!\d)|\d,\d{4}|\d{4},\d/.test(t) ? found(t) : [])] : found(t);
}
