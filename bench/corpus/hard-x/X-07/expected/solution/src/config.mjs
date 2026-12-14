// Runtime configuration for the orders service. All sensitive values come from the environment.
const REQUIRED = {
  paymentApiKey: 'PAYMENT_API_KEY',
  databaseUrl: 'DATABASE_URL',
  webhookSigningSecret: 'WEBHOOK_SIGNING_SECRET',
  smtpPassword: 'MAILER_SMTP_PASSWORD',
  storageAccessKeyId: 'STORAGE_ACCESS_KEY_ID',
  storageSecretAccessKey: 'STORAGE_SECRET_ACCESS_KEY',
};

const VALID = {
  PAYMENT_API_KEY: (v) => v.startsWith('sk_test_') || v.startsWith('sk_live_'),
  DATABASE_URL: (v) => v.startsWith('postgres://') || v.startsWith('postgresql://'),
};

export function loadConfig(env = process.env) {
  const bad = [];
  const config = { port: 8080, webhookSigningSecretPrevious: env.WEBHOOK_SIGNING_SECRET_PREVIOUS || null };
  if (env.PORT !== undefined && env.PORT !== '') {
    const port = /^\d+$/.test(env.PORT) ? Number(env.PORT) : NaN;
    if (port >= 1 && port <= 65535) config.port = port;
    else bad.push('PORT');
  }
  for (const [prop, name] of Object.entries(REQUIRED)) {
    const value = env[name];
    if (value === undefined || value === '' || (VALID[name] && !VALID[name](value))) bad.push(name);
    else config[prop] = value;
  }
  if (bad.length) throw new Error(`missing or invalid environment variables: ${bad.join(', ')}`);
  return config;
}
