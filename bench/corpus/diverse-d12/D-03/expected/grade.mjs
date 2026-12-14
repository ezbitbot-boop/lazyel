import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ws = resolve(process.argv[2] ?? '.');
const failed = [];

async function check(name, fn) {
  try {
    await fn();
  } catch (err) {
    failed.push(`${name}: ${err.message}`);
  }
}

async function load(rel) {
  const p = join(ws, rel);
  if (!existsSync(p)) throw new Error(`missing ${rel}`);
  return import(pathToFileURL(p).href);
}

await check('money', async () => {
  const { formatCents } = await load('src/money.mjs');
  assert.equal(typeof formatCents, 'function', 'formatCents not exported');
  const cases = [
    [0, '$0.00'],
    [5, '$0.05'],
    [-5, '-$0.05'],
    [99, '$0.99'],
    [100, '$1.00'],
    [1000, '$10.00'],
    [-1234, '-$12.34'],
    [100000, '$1,000.00'],
    [-100000, '-$1,000.00'],
    [99999, '$999.99'],
    [123456789, '$1,234,567.89'],
  ];
  for (const [input, want] of cases) assert.equal(formatCents(input), want, `formatCents(${input})`);
  for (const bad of [1.5, Number.NaN, '100', Number.POSITIVE_INFINITY, null, undefined]) {
    assert.throws(() => formatCents(bad), TypeError, `formatCents(${String(bad)}) should throw TypeError`);
  }
});

await check('orders', async () => {
  const { orderTotalLabel } = await load('src/orders.mjs');
  assert.equal(
    orderTotalLabel({ id: 'A-9', items: [{ priceCents: 123456, qty: 2 }, { priceCents: -5, qty: 1 }] }),
    'Order A-9: $2,469.07',
  );
  assert.equal(orderTotalLabel({ id: 3, items: [{ priceCents: -1500, qty: 1 }] }), 'Order 3: -$15.00');
  assert.equal(orderTotalLabel({ id: 4, items: [{ priceCents: 1, qty: 7 }] }), 'Order 4: $0.07');
  assert.equal(orderTotalLabel({ id: 5, items: [] }), 'Order 5: $0.00');
});

await check('invoices', async () => {
  const { invoiceText } = await load('src/invoices.mjs');
  assert.equal(
    invoiceText([
      { description: 'Hosting', cents: 100000 },
      { description: 'Stamp', cents: 5 },
      { description: 'Credit', cents: -1234 },
      { description: 'Big', cents: 1234567809 },
    ]),
    'Hosting: $1,000.00\nStamp: $0.05\nCredit: -$12.34\nBig: $12,345,678.09',
  );
  assert.equal(invoiceText([]), '');
});

await check('refunds', async () => {
  const { refundNotice } = await load('src/refunds.mjs');
  assert.equal(refundNotice({ customer: 'Bo', cents: -250 }), 'Refund to Bo: -$2.50');
  assert.equal(refundNotice({ customer: 'Ana', cents: 123456789 }), 'Refund to Ana: $1,234,567.89');
  assert.equal(refundNotice({ customer: 'Cy', cents: 8 }), 'Refund to Cy: $0.08');
});

const IMPORT_RE = /import\s*\{[^}]*\bformatCents\b[^}]*\}\s*from\s*['"]\.\/money\.mjs['"]/;
const FORBIDDEN = [
  ['toFixed', /\.toFixed\s*\(/],
  ['toLocaleString', /\.toLocaleString\s*\(/],
  ['Intl.NumberFormat', /\bNumberFormat\b/],
  ['padStart', /\.padStart\s*\(/],
  ['divide_by_100', /\/\s*100\b/],
  ['modulo_100', /%\s*100\b/],
  ['thousands_regex', /\(\\d\{3\}\)/],
];

for (const name of ['orders', 'invoices', 'refunds']) {
  await check(`static_${name}`, () => {
    const p = join(ws, 'src', `${name}.mjs`);
    if (!existsSync(p)) throw new Error('missing file');
    const src = readFileSync(p, 'utf8');
    if (!IMPORT_RE.test(src)) throw new Error("does not import { formatCents } from './money.mjs'");
    const uses = src.match(/\bformatCents\s*\(/g) ?? [];
    if (uses.length === 0) throw new Error('never calls formatCents(');
    const hits = FORBIDDEN.filter(([, re]) => re.test(src)).map(([label]) => label);
    if (hits.length > 0) throw new Error(`still contains local formatting code: ${hits.join(', ')}`);
  });
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
