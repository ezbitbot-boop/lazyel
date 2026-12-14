import { checkKey } from './validate.mjs';

// Results are always delivered on a later turn of the event loop, never
// synchronously, so callers can rely on a consistent async contract.
function later(fn) {
  setImmediate(fn);
}

export function createMemoryStore(initial = {}) {
  const data = new Map(Object.entries(initial).map(([k, v]) => [k, structuredClone(v)]));
  return {
    kind: 'memory',
    get(key, cb) {
      const err = checkKey(key);
      later(() => {
        if (err) return cb(err);
        cb(null, data.has(key) ? structuredClone(data.get(key)) : undefined);
      });
    },
    set(key, value, cb) {
      const err = checkKey(key);
      later(() => {
        if (err) return cb(err);
        data.set(key, structuredClone(value));
        cb(null);
      });
    },
    del(key, cb) {
      const err = checkKey(key);
      later(() => {
        if (err) return cb(err);
        cb(null, data.delete(key));
      });
    },
    keys(prefix, cb) {
      later(() => {
        cb(null, [...data.keys()].filter((k) => k.startsWith(prefix)).sort());
      });
    },
    // Synchronous debugging aid.
    snapshot() {
      return Object.fromEntries([...data.entries()].map(([k, v]) => [k, structuredClone(v)]));
    },
  };
}
