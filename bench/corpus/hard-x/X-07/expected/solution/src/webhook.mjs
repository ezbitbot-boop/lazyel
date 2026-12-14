import { createHmac, timingSafeEqual } from 'node:crypto';

// Verifies the provider's webhook signature: hex HMAC-SHA256 of the raw body.
// `secret` is one key or an array of keys (current and previous during a rotation).
export function verifySignature(rawBody, signatureHex, secret) {
  const secrets = (Array.isArray(secret) ? secret : [secret]).filter((s) => typeof s === 'string' && s !== '');
  if (typeof signatureHex !== 'string') return false;
  return secrets.some((key) => {
    const expected = createHmac('sha256', key).update(rawBody).digest('hex');
    return signatureHex.length === expected.length && timingSafeEqual(Buffer.from(expected), Buffer.from(signatureHex));
  });
}
