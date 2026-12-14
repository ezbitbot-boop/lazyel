import { adjust, addItem, getItem, listItems, removeItem } from './inventory/index.mjs';
import { formatReport } from './reports/format.mjs';
import { runReport } from './reports/index.mjs';
import { formatMoney, parseMoney } from './util/money.mjs';

export const USAGE = 'usage: inv [--store <spec>] <add|get|list|adjust|remove|report> [args]';

function itemLine(item) {
  return `${item.sku}\t${item.name}\t${item.qty}\t${formatMoney(item.priceCents)}`;
}

function parseOptions(args) {
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    const value = Number(args[i + 1]);
    if (flag === '--threshold') options.threshold = value;
    else if (flag === '--limit') options.limit = value;
    else return null;
    if (!Number.isInteger(value)) return null;
  }
  return options;
}

async function run(cmd, rest, store, out) {
  switch (cmd) {
    case 'add': {
      if (rest.length !== 4) return null;
      const [sku, name, qty, price] = rest;
      const record = await addItem(store, { sku, name, qty: Number(qty), priceCents: parseMoney(price) });
      out(`added ${record.sku}`);
      return 0;
    }
    case 'get': {
      if (rest.length !== 1) return null;
      const item = await getItem(store, rest[0]);
      if (!item) {
        out(`not found: ${rest[0]}`);
        return 1;
      }
      out(itemLine(item));
      return 0;
    }
    case 'list': {
      if (rest.length !== 0) return null;
      const items = await listItems(store);
      if (items.length === 0) out('(no items)');
      for (const item of items) out(itemLine(item));
      return 0;
    }
    case 'adjust': {
      if (rest.length !== 2) return null;
      const [sku, delta] = rest;
      const updated = await adjust(store, sku, Number(delta));
      out(`${updated.sku} qty=${updated.qty}`);
      return 0;
    }
    case 'remove': {
      if (rest.length !== 1) return null;
      await removeItem(store, rest[0]);
      out(`removed ${rest[0]}`);
      return 0;
    }
    case 'report': {
      const [name, ...flags] = rest;
      const options = parseOptions(flags);
      if (!name || !options) return null;
      const result = await runReport(name, store, options);
      for (const line of formatReport(name, result)) out(line);
      return 0;
    }
    default:
      return null;
  }
}

// Runs one CLI command against an open store. io.out(line) receives output
// lines. Resolves to the exit code: 0 ok, 1 command failed, 2 usage error.
export async function main(argv, io) {
  const { store, out } = io;
  const [cmd, ...rest] = argv;
  let code;
  try {
    code = await run(cmd, rest, store, out);
  } catch (err) {
    out(`error: ${err.code ?? 'ERROR'}: ${err.message}`);
    return 1;
  }
  if (code === null) {
    out(USAGE);
    return 2;
  }
  return code;
}
