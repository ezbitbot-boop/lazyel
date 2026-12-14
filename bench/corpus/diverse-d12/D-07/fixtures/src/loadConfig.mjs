import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function deepMerge(base, override) {
  const out = { ...base };
  for (const [key, value] of Object.entries(override)) {
    out[key] = isPlainObject(value) && isPlainObject(base[key]) ? deepMerge(base[key], value) : value;
  }
  return out;
}

function readJson(name) {
  return JSON.parse(readFileSync(join(projectRoot, 'config', name), 'utf8'));
}

export function loadConfig(env = process.env.NODE_ENV) {
  const base = readJson('base.json');
  if (env !== 'production') return base;
  return deepMerge(base, readJson('production.json'));
}
