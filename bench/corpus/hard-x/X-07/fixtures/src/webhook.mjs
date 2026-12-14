import { createHmac, timingSafeEqual } from 'node:crypto';

// Verifies the provider's webhook signature: hex HMAC-SHA256 of the raw body.
export function verifySignature(rawBody, signatureHex, secret = 'whsec_FAKE9d2c7e1b4a6f80c3') {
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  if (typeof signatureHex !== 'string' || signatureHex.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(signatureHex));
}
