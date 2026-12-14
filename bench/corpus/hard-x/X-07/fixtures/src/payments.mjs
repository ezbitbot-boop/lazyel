// Builds the HTTP request for the payment provider's charge endpoint.
export function buildChargeRequest(config, { amount, currency, orderId }) {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('amount must be a positive integer (minor units)');
  return {
    url: 'https://payments.example.invalid/v1/charges',
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.paymentApiKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': `order-${orderId}`,
    },
    body: JSON.stringify({ amount, currency: currency.toLowerCase(), metadata: { orderId } }),
  };
}
