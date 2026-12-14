import { chunk } from '../util/flow.mjs';

// Turns a report result into output lines. Synchronous.
export function formatReport(name, result) {
  if (name === 'summary') {
    return [`skus=${result.skus} units=${result.units} value=${result.value}`];
  }
  if (name === 'low-stock') {
    return result.length === 0 ? ['(none)'] : result.map((r) => `${r.sku}\t${r.qty}`);
  }
  if (name === 'audit') {
    if (result.length === 0) return ['(empty)'];
    const lines = result.map((e) => {
      const extra = e.event === 'adjust' ? ` ${e.delta > 0 ? '+' : ''}${e.delta} -> ${e.qty}` : '';
      return `#${e.seq} ${e.event} ${e.sku}${extra}`;
    });
    // Blank line between groups of five entries.
    return chunk(lines, 5)
      .map((group) => group.join('\n'))
      .join('\n\n')
      .split('\n');
  }
  return [JSON.stringify(result)];
}
