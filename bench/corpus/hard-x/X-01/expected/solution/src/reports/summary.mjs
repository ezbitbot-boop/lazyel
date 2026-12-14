import { listItems } from '../inventory/items.mjs';
import { formatMoney } from '../util/money.mjs';

export async function summary(store, options) {
  const items = await listItems(store);
  let units = 0;
  let valueCents = 0;
  for (const item of items) {
    units += item.qty;
    valueCents += item.qty * item.priceCents;
  }
  return { skus: items.length, units, valueCents, value: formatMoney(valueCents) };
}
