/**
 * Format a label and item count, e.g. "box: 1 item" or "box: 3 items".
 */
export function formatStatus(name, count) {
  const unit = count === 1 ? 'item' : 'items';
  return `${name}: ${count} ${unit}`;
}
