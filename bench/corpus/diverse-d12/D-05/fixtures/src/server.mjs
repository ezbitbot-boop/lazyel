import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { config } from './config.mjs';

mkdirSync(config.ledgerDir, { recursive: true });

const pending = [];
setInterval(() => {
  pending.length = 0;
}, config.flushEveryMs).unref();

const server = createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/entries') {
    pending.push(Date.now());
    res.writeHead(202).end();
    return;
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ ok: true, pending: pending.length }));
});

server.listen(config.port, () => {
  console.log(`tallybox listening on :${config.port}`);
});
