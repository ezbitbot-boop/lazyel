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

// Runs one CLI command against an open store. io.out(line) receives output
// lines. Calls cb(null, exitCode): 0 ok, 1 command failed, 2 usage error.
export function main(argv, io, cb) {
  const { store, out } = io;
  const [cmd, ...rest] = argv;
  const fail = (err) => {
    out(`error: ${err.code ?? 'ERROR'}: ${err.message}`);
    cb(null, 1);
  };
  const usage = () => {
    out(USAGE);
    cb(null, 2);
  };

  switch (cmd) {
    case 'add': {
      if (rest.length !== 4) return usage();
      const [sku, name, qty, price] = rest;
      const item = { sku, name, qty: Number(qty), priceCents: parseMoney(price) };
      addItem(store, item, (err, record) => {
        if (err) return fail(err);
        out(`added ${record.sku}`);
        cb(null, 0);
      });
      return;
    }
    case 'get': {
      if (rest.length !== 1) return usage();
      getItem(store, rest[0], (err, item) => {
        if (err) return fail(err);
        if (!item) {
          out(`not found: ${rest[0]}`);
          return cb(null, 1);
        }
        out(itemLine(item));
        cb(null, 0);
      });
      return;
    }
    case 'list': {
      if (rest.length !== 0) return usage();
      listItems(store, (err, items) => {
        if (err) return fail(err);
        if (items.length === 0) out('(no items)');
        for (const item of items) out(itemLine(item));
        cb(null, 0);
      });
      return;
    }
    case 'adjust': {
      if (rest.length !== 2) return usage();
      const [sku, delta] = rest;
      adjust(store, sku, Number(delta), (err, updated) => {
        if (err) return fail(err);
        out(`${updated.sku} qty=${updated.qty}`);
        cb(null, 0);
      });
      return;
    }
    case 'remove': {
      if (rest.length !== 1) return usage();
      removeItem(store, rest[0], (err) => {
        if (err) return fail(err);
        out(`removed ${rest[0]}`);
        cb(null, 0);
      });
      return;
    }
    case 'report': {
      const [name, ...flags] = rest;
      const options = parseOptions(flags);
      if (!name || !options) return usage();
      runReport(name, store, options, (err, result) => {
        if (err) return fail(err);
        for (const line of formatReport(name, result)) out(line);
        cb(null, 0);
      });
      return;
    }
    default:
      return usage();
  }
}
