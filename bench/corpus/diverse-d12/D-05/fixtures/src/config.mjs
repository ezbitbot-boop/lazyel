// Runtime configuration, read once at startup.
function intFromEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) throw new Error(`${name} must be an integer, got "${raw}"`);
  return value;
}

export const config = {
  // HTTP port the ledger API listens on.
  port: intFromEnv('TALLYBOX_LISTEN_PORT', 7319),
  // Directory where ledger segment files are stored (created if missing).
  ledgerDir: process.env.TALLYBOX_LEDGER_DIR || './var/ledger',
  // How often buffered entries are flushed to disk, in milliseconds.
  flushEveryMs: intFromEnv('TALLYBOX_FLUSH_EVERY_MS', 45000),
};
