import { formatCents } from './money.mjs';

/**
 * order: { id, items: [{ priceCents, qty }] }
 * Returns e.g. "Order 7: $12.34" (total = sum of priceCents * qty).
 */
export function orderTotalLabel(order) {
  const cents = order.items.reduce((sum, item) => sum + item.priceCents * item.qty, 0);
  return `Order ${order.id}: ${formatCents(cents)}`;
}
