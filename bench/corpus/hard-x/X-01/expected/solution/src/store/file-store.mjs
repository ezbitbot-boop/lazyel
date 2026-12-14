import { readFile, writeFile } from 'node:fs/promises';
import { StoreError } from './errors.mjs';
import { checkKey } from './validate.mjs';

function later() {
  return new Promise((resolve) => setImmediate(resolve));
}

// Opens (or lazily creates) a JSON file store. A missing file is an empty
// store; the file is written on the first change.
export async function createFileStore(path) {
  let data;
  let text = null;
  try {
    text = await readFile(path, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (text === null) {
    data = new Map();
  } else {
    try {
      data = new Map(Object.entries(JSON.parse(text)));
    } catch {
      throw new StoreError('CORRUPT', `corrupt store file: ${path}`);
    }
  }

  // Writes run one at a time; each writes the contents current when it starts,
  // so the last write leaves the final state in the file.
  let writing = Promise.resolve();
  function flush() {
    const run = writing.then(() => {
      const obj = Object.fromEntries([...data.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
      return writeFile(path, JSON.stringify(obj, null, 2) + '\n');
    });
    writing = run.catch(() => {});
    return run;
  }

  return {
    kind: 'file',
    path,
    async get(key) {
      const bad = checkKey(key);
      await later();
      if (bad) throw bad;
      return data.has(key) ? structuredClone(data.get(key)) : undefined;
    },
    async set(key, value) {
      const bad = checkKey(key);
      if (bad) {
        await later();
        throw bad;
      }
      data.set(key, structuredClone(value));
      await flush();
    },
    async del(key) {
      const bad = checkKey(key);
      if (bad) {
        await later();
        throw bad;
      }
      const existed = data.delete(key);
      if (!existed) {
        await later();
        return false;
      }
      await flush();
      return true;
    },
    async keys(prefix) {
      await later();
      return [...data.keys()].filter((k) => k.startsWith(prefix)).sort();
    },
    snapshot() {
      return Object.fromEntries([...data.entries()].map(([k, v]) => [k, structuredClone(v)]));
    },
  };
}
