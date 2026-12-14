import { listItems } from '../inventory/items.mjs';
import { formatMoney } from '../util/money.mjs';

export function summary(store, options, cb) {
  listItems(store, (err, items) => {
    if (err) return cb(err);
    let units = 0;
    let valueCents = 0;
    for (const item of items) {
      units += item.qty;
      valueCents += item.qty * item.priceCents;
    }
    cb(null, { skus: items.length, units, valueCents, value: formatMoney(valueCents) });
  });
}
