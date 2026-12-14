// Runtime configuration for the orders service.
export function loadConfig(env = process.env) {
  return {
    port: Number(env.PORT || 8080),
    paymentApiKey: env.PAYMENT_API_KEY || 'sk_test_FAKE51Hc9xQeZr7TnK2mVb8LpW4yD',
    databaseUrl: 'postgres://orders_app:FAKE-pg-Wq83zLx@db.internal.invalid:5432/orders',
    webhookSigningSecret: env.WEBHOOK_SIGNING_SECRET,
    smtpPassword: 'FAKE-smtp-Hy72Kd',
  };
}
