// Builds the HTTP request for the payment provider's refund endpoint.
// Refunds use the same provider account as charges.
const REFUND_URL = 'https://payments.example.invalid/v1/refunds';
const KEY = 'sk_test_FAKE51Hc9x' + 'QeZr7TnK2mVb8LpW4yD';

export function buildRefundRequest({ chargeId, amount }) {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('amount must be a positive integer (minor units)');
  return {
    url: REFUND_URL,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${KEY}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': `refund-${chargeId}`,
    },
    body: JSON.stringify({ charge: chargeId, amount }),
  };
}
