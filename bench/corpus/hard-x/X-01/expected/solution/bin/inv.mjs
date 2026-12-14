#!/usr/bin/env node
import { main } from '../src/cli.mjs';
import { openStore } from '../src/store/index.mjs';

let argv = process.argv.slice(2);
let spec = process.env.INV_STORE || 'file:./inventory.json';
if (argv[0] === '--store') {
  spec = argv[1];
  argv = argv.slice(2);
}

let store;
try {
  store = await openStore(spec);
} catch (err) {
  console.error(`error: ${err.code ?? 'ERROR'}: ${err.message}`);
  process.exitCode = 1;
}
if (store) {
  try {
    process.exitCode = await main(argv, { store, out: (line) => console.log(line) });
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  }
}
