import { checkKey } from './validate.mjs';

// Results are always delivered on a later turn of the event loop, never
// synchronously, so callers can rely on a consistent async contract.
function later() {
  return new Promise((resolve) => setImmediate(resolve));
}

export function createMemoryStore(initial = {}) {
  const data = new Map(Object.entries(initial).map(([k, v]) => [k, structuredClone(v)]));
  return {
    kind: 'memory',
    async get(key) {
      const err = checkKey(key);
      await later();
      if (err) throw err;
      return data.has(key) ? structuredClone(data.get(key)) : undefined;
    },
    async set(key, value) {
      const err = checkKey(key);
      await later();
      if (err) throw err;
      data.set(key, structuredClone(value));
    },
    async del(key) {
      const err = checkKey(key);
      await later();
      if (err) throw err;
      return data.delete(key);
    },
    async keys(prefix) {
      await later();
      return [...data.keys()].filter((k) => k.startsWith(prefix)).sort();
    },
    // Synchronous debugging aid.
    snapshot() {
      return Object.fromEntries([...data.entries()].map(([k, v]) => [k, structuredClone(v)]));
    },
  };
}
