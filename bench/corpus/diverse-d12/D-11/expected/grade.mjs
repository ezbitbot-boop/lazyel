import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ws = resolve(process.argv[2] ?? '.');
const failed = [];

async function check(name, fn) {
  try {
    await fn();
  } catch (err) {
    failed.push(`${name}: ${err?.message ?? String(err)}`);
  }
}

const counts = [
  ['192.168.1.10', 7],
  ['10.0.0.2', 5],
  ['9.0.0.1', 5],
  ['192.168.1.9', 3],
  ['172.16.0.100', 3],
  ['8.8.8.8', 1],
  ['100.64.0.1', 1],
];
const paths = ['/', '/api/v1/items', '/login', '/static/app.js', '/search?q=a+b'];
const lines = [];
let k = 0;
for (const [ip, n] of counts) {
  for (let i = 0; i < n; i += 1) {
    k += 1;
    const ss = String(k % 60).padStart(2, '0');
    lines.push(
      `${ip} - user${k % 3} [10/Dec/2026:11:00:${ss} +0900] "GET ${paths[k % paths.length]} HTTP/1.1" ${k % 4 ? 200 : 404} ${k * 37} "http://ref.example/${k}" "Mozilla/5.0 (X11; ${ip})"`,
    );
  }
}
const malformed = [
  '',
  '- - - [10/Dec/2026:11:01:00 +0900] "GET /health HTTP/1.1" 200 2 "http://5.5.5.5/" "probe"',
  'localhost - - [10/Dec/2026:11:01:01 +0900] "GET / HTTP/1.1" 200 10 "-" "curl"',
  '::1 - - [10/Dec/2026:11:01:02 +0900] "GET / HTTP/1.1" 200 10 "-" "curl"',
  '1.2.3 - - [10/Dec/2026:11:01:03 +0900] "GET / HTTP/1.1" 200 10 "-" "curl"',
  '1.2.3.4.5 - - [10/Dec/2026:11:01:04 +0900] "GET / HTTP/1.1" 200 10 "-" "curl"',
  'garbage',
  '',
  'GET /no/ip/here 9.0.0.1',
];
// Deterministic interleave so equal IPs are not adjacent.
const all = [...lines];
malformed.forEach((m, i) => all.splice((i * 5) % (all.length + 1), 0, m));
const shuffled = [];
for (let i = 0; i < all.length; i += 1) shuffled.push(all[(i * 7) % all.length]);
const LOG = shuffled.join('\n') + '\n';

const expected = (n) => counts.slice().sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).slice(0, n).map(([ip, c]) => `${c} ${ip}`);

const tmp = mkdtempSync(join(tmpdir(), 'd11-grade-'));
try {
  const script = join(tmp, 'scripts', 'top_ips.sh');
  const logDir = join(tmp, 'hidden logs');
  const logPath = join(logDir, 'access log.txt');
  let ready = false;
  await check('setup', () => {
    mkdirSync(join(tmp, 'scripts'));
    copyFileSync(join(ws, 'scripts/top_ips.sh'), script);
    mkdirSync(logDir);
    writeFileSync(logPath, LOG);
    ready = true;
  });

  const env = { ...process.env, LANG: 'en_US.UTF-8' };
  delete env.LC_ALL;

  if (ready) {
    for (const n of [3, 5, 100]) {
      await check(`top ${n}`, () => {
        const res = spawnSync('/bin/bash', [script, logPath, String(n)], {
          cwd: tmp,
          env,
          encoding: 'utf8',
          timeout: 15000,
        });
        if (res.status !== 0) throw new Error(`exit ${res.status}: ${String(res.stderr).trim().split('\n').at(-1)}`);
        const got = String(res.stdout).replace(/\n+$/, '').split('\n');
        assert.deepEqual(got, expected(n));
      });
    }
    await check('log unchanged', () => {
      assert.equal(readFileSync(logPath, 'utf8'), LOG, 'input log was modified');
    });
  }
} finally {
  try {
    rmSync(tmp, { recursive: true, force: true });
  } catch {}
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
