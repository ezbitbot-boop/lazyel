// Audit trail: every change is written to "audit:<6-digit seq>".
const SEQ_KEY = 'meta:audit-seq';

function pad(n) {
  return String(n).padStart(6, '0');
}

function record(store, entry, cb) {
  store.get(SEQ_KEY, (err, seq) => {
    if (err) return cb(err);
    const next = (seq ?? 0) + 1;
    store.set(SEQ_KEY, next, (err2) => {
      if (err2) return cb(err2);
      store.set(`audit:${pad(next)}`, entry, cb);
    });
  });
}

export function onAdd(store, item, cb) {
  record(store, { event: 'add', sku: item.sku, qty: item.qty }, cb);
}

export function onRemove(store, { sku }, cb) {
  record(store, { event: 'remove', sku }, cb);
}

export function onAdjust(store, { sku, delta, qty }, cb) {
  record(store, { event: 'adjust', sku, delta, qty }, cb);
}
