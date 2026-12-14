import assert from 'node:assert/strict';
import { test } from 'node:test';
import { main, USAGE } from '../src/cli.mjs';
import { collect, freshStore, SAMPLE } from './helpers.mjs';

test('cli list', (t, done) => {
  freshStore(SAMPLE, (err, store) => {
    assert.ifError(err);
    const io = collect();
    main(['list'], { store, out: io.out }, (err2, code) => {
      assert.ifError(err2);
      assert.equal(code, 0);
      assert.deepEqual(io.lines, ['BOLT-M4\tM4 bolt\t120\t0.15', 'GEAR-12\t12-tooth gear\t0\t4.50', 'NUT-M4\tM4 nut\t3\t0.05']);
      done();
    });
  });
});

test('cli low-stock report', (t, done) => {
  freshStore(SAMPLE, (err, store) => {
    assert.ifError(err);
    const io = collect();
    main(['report', 'low-stock'], { store, out: io.out }, (err2, code) => {
      assert.ifError(err2);
      assert.equal(code, 0);
      assert.deepEqual(io.lines, ['GEAR-12\t0', 'NUT-M4\t3']);
      done();
    });
  });
});

test('cli unknown command prints usage', (t, done) => {
  freshStore([], (err, store) => {
    assert.ifError(err);
    const io = collect();
    main(['frobnicate'], { store, out: io.out }, (err2, code) => {
      assert.ifError(err2);
      assert.equal(code, 2);
      assert.deepEqual(io.lines, [USAGE]);
      done();
    });
  });
});
