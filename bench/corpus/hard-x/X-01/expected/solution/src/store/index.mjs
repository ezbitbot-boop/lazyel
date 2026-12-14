import { StoreError } from './errors.mjs';
import { createFileStore } from './file-store.mjs';
import { createMemoryStore } from './memory-store.mjs';

export { StoreError } from './errors.mjs';
export { checkKey } from './validate.mjs';
export { createMemoryStore } from './memory-store.mjs';
export { createFileStore } from './file-store.mjs';

// spec: "memory:" or "file:<path>"
export async function openStore(spec) {
  if (spec === 'memory:') {
    await new Promise((resolve) => setImmediate(resolve));
    return createMemoryStore();
  }
  if (typeof spec === 'string' && spec.startsWith('file:') && spec.length > 5) {
    return createFileStore(spec.slice(5));
  }
  await new Promise((resolve) => setImmediate(resolve));
  throw new StoreError('BAD_SPEC', `unknown store spec: ${spec}`);
}
