import { StoreError } from './errors.mjs';
import { createFileStore } from './file-store.mjs';
import { createMemoryStore } from './memory-store.mjs';

export { StoreError } from './errors.mjs';
export { checkKey } from './validate.mjs';
export { createMemoryStore } from './memory-store.mjs';
export { createFileStore } from './file-store.mjs';

// spec: "memory:" or "file:<path>"
export function openStore(spec, cb) {
  if (spec === 'memory:') {
    return setImmediate(() => cb(null, createMemoryStore()));
  }
  if (typeof spec === 'string' && spec.startsWith('file:') && spec.length > 5) {
    return createFileStore(spec.slice(5), cb);
  }
  setImmediate(() => cb(new StoreError('BAD_SPEC', `unknown store spec: ${spec}`)));
}
