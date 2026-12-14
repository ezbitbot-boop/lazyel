const fmt = (cents) =>
  '$' +
  Math.abs(cents / 100)
    .toFixed(2)
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/**
 * refund: { customer, cents }  (cents may be negative for a reversed refund)
 * Returns e.g. "Refund to Ana: $12.34".
 */
export function refundNotice(refund) {
  return `Refund to ${refund.customer}: ${fmt(refund.cents)}`;
}
