// Audit trail: every change is written to "audit:<6-digit seq>".
const SEQ_KEY = 'meta:audit-seq';

function pad(n) {
  return String(n).padStart(6, '0');
}

// Per store, the tail of the chain of audit writes. Writes run one at a time,
// so concurrent changes never read the same sequence number.
const tails = new WeakMap();

function record(store, entry) {
  const write = async () => {
    const seq = await store.get(SEQ_KEY);
    const next = (seq ?? 0) + 1;
    await store.set(SEQ_KEY, next);
    await store.set(`audit:${pad(next)}`, entry);
  };
  const run = (tails.get(store) ?? Promise.resolve()).then(write);
  tails.set(store, run.catch(() => {}));
  return run;
}

export async function onAdd(store, item) {
  await record(store, { event: 'add', sku: item.sku, qty: item.qty });
}

export async function onRemove(store, { sku }) {
  await record(store, { event: 'remove', sku });
}

export async function onAdjust(store, { sku, delta, qty }) {
  await record(store, { event: 'adjust', sku, delta, qty });
}
