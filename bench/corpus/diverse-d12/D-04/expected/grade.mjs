import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ws = resolve(process.argv[2] ?? '.');
const failed = [];

const CASES = [
  {
    name: 'mixed',
    csv: [
      'date,region,product,qty,unit_price',
      '2026-02-01,서울,"Cable, USB-C",3,2.10',
      '2026-02-01,Busan,Chair,2,25.00',
      '2026-02-02,Andong,"Desk, oak",1,50.00',
      '',
      '2026-02-02,서울,Mouse,,15.00',
      '2026-02-03,Daegu,"Pen, ""fine""",7,1.20',
      '2026-02-03,서울,Monitor,1,199.99',
      '2026-02-04,Busan,Lamp,x3,10.00',
      '',
      '2026-02-04,Daegu,Cup,12,0.35',
      '',
    ].join('\n'),
    want: {
      regions: [
        { region: '서울', revenue: 206.29, orders: 2 },
        { region: 'Andong', revenue: 50, orders: 1 },
        { region: 'Busan', revenue: 50, orders: 1 },
        { region: 'Daegu', revenue: 12.6, orders: 2 },
      ],
      skipped: 4,
    },
  },
  {
    name: 'rounding_and_order',
    csv: [
      'date,region,product,qty,unit_price',
      '2026-03-01,West,"Bolt, M4",3,0.10',
      '2026-03-01,East,Nut,10,0.07',
      '2026-03-02,West,"Washer, steel",1,0.40',
      '2026-03-02,Central,Gear,1,0.70',
      '2026-03-03,East,Spring,many,1.00',
      '',
    ].join('\n'),
    want: {
      regions: [
        { region: 'Central', revenue: 0.7, orders: 1 },
        { region: 'East', revenue: 0.7, orders: 1 },
        { region: 'West', revenue: 0.7, orders: 2 },
      ],
      skipped: 1,
    },
  },
  {
    name: 'all_skipped',
    csv: ['date,region,product,qty,unit_price', '2026-04-01,North,"A, B",none,1.00', '', ''].join('\n'),
    want: { regions: [], skipped: 2 },
  },
];

function compare(name, got, want) {
  if (got === null || typeof got !== 'object') throw new Error('output is not a JSON object');
  if (got.skipped !== want.skipped) failed.push(`${name}: skipped expected ${want.skipped} got ${JSON.stringify(got.skipped)}`);
  if (!Array.isArray(got.regions)) {
    failed.push(`${name}: regions is not an array`);
    return;
  }
  if (got.regions.length !== want.regions.length) {
    failed.push(`${name}: expected ${want.regions.length} regions got ${got.regions.length}`);
    return;
  }
  want.regions.forEach((w, i) => {
    const g = got.regions[i] ?? {};
    const ok =
      g.region === w.region &&
      g.orders === w.orders &&
      typeof g.revenue === 'number' &&
      Math.abs(g.revenue - w.revenue) < 0.001;
    if (!ok) failed.push(`${name}: regions[${i}] expected ${JSON.stringify(w)} got ${JSON.stringify(g)}`);
  });
}

let tmp;
try {
  const src = join(ws, 'scripts', 'summarize.py');
  if (!existsSync(src)) {
    failed.push('missing:scripts/summarize.py');
  } else {
    tmp = mkdtempSync(join(tmpdir(), 'd04-grade-'));
    mkdirSync(join(tmp, 'scripts'));
    copyFileSync(src, join(tmp, 'scripts', 'summarize.py'));
    for (const c of CASES) {
      try {
        const inPath = join(tmp, `${c.name}.csv`);
        const outPath = join(tmp, `${c.name}.json`);
        writeFileSync(inPath, c.csv, 'utf8');
        const res = spawnSync('python3', ['-I', join('scripts', 'summarize.py'), inPath, outPath], {
          cwd: tmp,
          encoding: 'utf8',
          timeout: 15000,
        });
        if (res.status !== 0) {
          failed.push(`${c.name}: exit=${res.status} ${String(res.stderr ?? '').trim().slice(-300)}`);
          continue;
        }
        if (!existsSync(outPath)) {
          failed.push(`${c.name}: no output file`);
          continue;
        }
        compare(c.name, JSON.parse(readFileSync(outPath, 'utf8')), c.want);
      } catch (err) {
        failed.push(`${c.name}: ${err.message}`);
      }
    }
  }
} catch (err) {
  failed.push(`grader_error: ${err.message}`);
} finally {
  if (tmp) {
    try {
      rmSync(tmp, { recursive: true, force: true });
    } catch {}
  }
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
