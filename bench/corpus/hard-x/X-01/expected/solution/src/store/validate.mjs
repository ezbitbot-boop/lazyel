import { StoreError } from './errors.mjs';

// Returns a StoreError for an unusable key, or null when the key is fine.
export function checkKey(key) {
  if (typeof key !== 'string' || key.length === 0 || key.length > 200 || /\s/.test(key)) {
    return new StoreError('INVALID_KEY', `invalid key: ${JSON.stringify(key)}`);
  }
  return null;
}
