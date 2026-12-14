import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { buildChargeRequest } from '../src/payments.mjs';
import { smtpOptions } from '../src/mailer.mjs';
import { verifySignature } from '../src/webhook.mjs';

test('charge request carries the configured key', () => {
  const req = buildChargeRequest({ paymentApiKey: 'sk_test_UNIT' }, { amount: 1250, currency: 'EUR', orderId: 'A1' });
  assert.equal(req.headers.Authorization, 'Bearer sk_test_UNIT');
  assert.equal(JSON.parse(req.body).currency, 'eur');
});

test('webhook signature round trip', () => {
  const body = '{"id":"evt_1"}';
  const sig = createHmac('sha256', 'unit-secret').update(body).digest('hex');
  assert.equal(verifySignature(body, sig, 'unit-secret'), true);
  assert.equal(verifySignature(body, sig.replace(/.$/, '0'), 'unit-secret'), sig.endsWith('0'));
});

test('smtp password comes from config', () => {
  assert.equal(smtpOptions({ smtpPassword: 'unit-pass' }).auth.pass, 'unit-pass');
});
