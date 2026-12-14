import { existsSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'];

const SHAPE = {
  port: null,
  logLevel: null,
  tls: { enabled: null, cert: null, key: null },
  db: { host: null, poolSize: null },
};

function unknownKeys(value, shape, prefix, errors) {
  for (const key of Object.keys(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (!(key in shape)) {
      errors.push(`unknown key: ${path}`);
    } else if (shape[key] && value[key] && typeof value[key] === 'object') {
      unknownKeys(value[key], shape[key], path, errors);
    }
  }
}

function fileExists(root, p) {
  if (typeof p !== 'string' || p === '' || isAbsolute(p)) return false;
  const full = join(root, p);
  return existsSync(full) && statSync(full).isFile();
}

// Returns a list of error strings; empty list means the config is valid.
export function validateConfig(cfg, root) {
  const errors = [];
  if (cfg === null || typeof cfg !== 'object') return ['config must be an object'];
  unknownKeys(cfg, SHAPE, '', errors);
  if (!Number.isInteger(cfg.port) || cfg.port < 1 || cfg.port > 65535) {
    errors.push('port must be an integer between 1 and 65535');
  }
  if (!LOG_LEVELS.includes(cfg.logLevel)) {
    errors.push(`logLevel must be one of ${LOG_LEVELS.join(', ')}`);
  }
  const tls = cfg.tls;
  if (tls === null || typeof tls !== 'object') {
    errors.push('tls must be an object');
  } else {
    if (typeof tls.enabled !== 'boolean') errors.push('tls.enabled must be a boolean');
    if (tls.enabled === true) {
      if (!fileExists(root, tls.cert)) errors.push('tls.cert must be a relative path to an existing file');
      if (!fileExists(root, tls.key)) errors.push('tls.key must be a relative path to an existing file');
    }
  }
  const db = cfg.db;
  if (db === null || typeof db !== 'object') {
    errors.push('db must be an object');
  } else {
    if (typeof db.host !== 'string' || db.host === '') errors.push('db.host must be a non-empty string');
    if (!Number.isInteger(db.poolSize) || db.poolSize < 1) errors.push('db.poolSize must be a positive integer');
  }
  return errors;
}
