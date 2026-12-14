import { formatCents } from './money.mjs';

/**
 * refund: { customer, cents }  (cents may be negative for a reversed refund)
 * Returns e.g. "Refund to Ana: $12.34".
 */
export function refundNotice(refund) {
  return `Refund to ${refund.customer}: ${formatCents(refund.cents)}`;
}
