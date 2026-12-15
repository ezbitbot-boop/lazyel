// Short-route positive fixtures exercise an ordinary Node/shell runtime, not the runner's
// preload settings. Restore the worker environment after the file, and test rejection explicitly.
import { before, after } from 'node:test';

const keys = ['NODE_OPTIONS', 'NODE_PATH', 'BASH_ENV', 'ENV', 'LD_PRELOAD', 'DYLD_INSERT_LIBRARIES'];
let saved;
before(() => {
  saved = keys.map(key => [key, process.env[key]]);
  for (const key of keys) delete process.env[key];
});
after(() => {
  for (const [key, value] of saved ?? []) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});
