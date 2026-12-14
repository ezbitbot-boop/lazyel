import { readFile, writeFile } from 'node:fs';
import { StoreError } from './errors.mjs';
import { checkKey } from './validate.mjs';

// Opens (or lazily creates) a JSON file store. A missing file is an empty
// store; the file is written on the first change.
export function createFileStore(path, cb) {
  readFile(path, 'utf8', (err, text) => {
    let data;
    if (err) {
      if (err.code !== 'ENOENT') return cb(err);
      data = new Map();
    } else {
      try {
        data = new Map(Object.entries(JSON.parse(text)));
      } catch {
        return cb(new StoreError('CORRUPT', `corrupt store file: ${path}`));
      }
    }

    function flush(done) {
      const obj = Object.fromEntries([...data.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
      writeFile(path, JSON.stringify(obj, null, 2) + '\n', done);
    }

    cb(null, {
      kind: 'file',
      path,
      get(key, cb2) {
        const bad = checkKey(key);
        setImmediate(() => {
          if (bad) return cb2(bad);
          cb2(null, data.has(key) ? structuredClone(data.get(key)) : undefined);
        });
      },
      set(key, value, cb2) {
        const bad = checkKey(key);
        if (bad) return setImmediate(() => cb2(bad));
        data.set(key, structuredClone(value));
        flush((err2) => cb2(err2 ?? null));
      },
      del(key, cb2) {
        const bad = checkKey(key);
        if (bad) return setImmediate(() => cb2(bad));
        const existed = data.delete(key);
        if (!existed) return setImmediate(() => cb2(null, false));
        flush((err2) => (err2 ? cb2(err2) : cb2(null, true)));
      },
      keys(prefix, cb2) {
        setImmediate(() => cb2(null, [...data.keys()].filter((k) => k.startsWith(prefix)).sort()));
      },
      snapshot() {
        return Object.fromEntries([...data.entries()].map(([k, v]) => [k, structuredClone(v)]));
      },
    });
  });
}
