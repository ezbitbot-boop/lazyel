#!/usr/bin/env node
import { main } from '../src/cli.mjs';
import { openStore } from '../src/store/index.mjs';

let argv = process.argv.slice(2);
let spec = process.env.INV_STORE || 'file:./inventory.json';
if (argv[0] === '--store') {
  spec = argv[1];
  argv = argv.slice(2);
}

openStore(spec, (err, store) => {
  if (err) {
    console.error(`error: ${err.code ?? 'ERROR'}: ${err.message}`);
    process.exitCode = 1;
    return;
  }
  main(argv, { store, out: (line) => console.log(line) }, (err2, code) => {
    if (err2) {
      console.error(err2);
      process.exitCode = 1;
      return;
    }
    process.exitCode = code;
  });
});
