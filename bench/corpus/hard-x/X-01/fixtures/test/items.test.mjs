import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adjust, addItem, getItem, listItems, removeItem, runReport } from '../src/index.mjs';
import { freshStore, SAMPLE } from './helpers.mjs';

test('list is sorted by sku', (t, done) => {
  freshStore(SAMPLE, (err, store) => {
    assert.ifError(err);
    listItems(store, (err2, items) => {
      assert.ifError(err2);
      assert.deepEqual(items.map((i) => i.sku), ['BOLT-M4', 'GEAR-12', 'NUT-M4']);
      done();
    });
  });
});

test('duplicate sku is rejected', (t, done) => {
  freshStore(SAMPLE, (err, store) => {
    assert.ifError(err);
    addItem(store, SAMPLE[0], (err2) => {
      assert.equal(err2?.code, 'DUPLICATE');
      done();
    });
  });
});

test('adjust changes qty and refuses negative stock', (t, done) => {
  freshStore(SAMPLE, (err, store) => {
    assert.ifError(err);
    adjust(store, 'NUT-M4', 7, (err2, item) => {
      assert.ifError(err2);
      assert.equal(item.qty, 10);
      adjust(store, 'NUT-M4', -11, (err3) => {
        assert.equal(err3?.code, 'NEGATIVE_STOCK');
        getItem(store, 'NUT-M4', (err4, again) => {
          assert.ifError(err4);
          assert.equal(again.qty, 10);
          done();
        });
      });
    });
  });
});

test('remove of a missing item fails with NOT_FOUND', (t, done) => {
  freshStore([], (err, store) => {
    assert.ifError(err);
    removeItem(store, 'NOPE-1', (err2) => {
      assert.equal(err2?.code, 'NOT_FOUND');
      done();
    });
  });
});

test('summary report', (t, done) => {
  freshStore(SAMPLE, (err, store) => {
    assert.ifError(err);
    runReport('summary', store, {}, (err2, result) => {
      assert.ifError(err2);
      assert.deepEqual(result, { skus: 3, units: 123, valueCents: 1815, value: '18.15' });
      done();
    });
  });
});
