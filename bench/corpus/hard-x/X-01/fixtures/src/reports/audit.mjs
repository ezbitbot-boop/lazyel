import { mapSeries } from '../util/flow.mjs';

// The last options.limit (default 10) audit entries, oldest first, each as
// { seq, ...entry }.
export function auditTrail(store, options, cb) {
  const limit = options?.limit ?? 10;
  store.keys('audit:', (err, keys) => {
    if (err) return cb(err);
    const recent = limit > 0 ? keys.slice(-limit) : [];
    mapSeries(
      recent,
      (key, next) => store.get(key, (err2, entry) => (err2 ? next(err2) : next(null, { seq: Number(key.slice(6)), ...entry }))),
      cb,
    );
  });
}
